import type { WorkspaceTablePreview } from '@aic/protocol';
import { HandoffRedactor } from './handoff/redact';
import type { SecretService } from './secrets';

const MAX_ROWS = 100;
const MAX_COLUMNS = 32;
const MAX_CELL = 256;
// 识别完整字段名或有明确含义的凭据后缀；TokenCost 等游戏数值列可以照常查看。
const secretColumn = /(?:^|[_ -])(?:api[_ -]?key|(?:api|access|refresh|auth)[_ -]?token|client[_ -]?secret|secret[_ -]?access[_ -]?key|private[_ -]?key|password|passwd)$|^(?:token|secret|authorization|credential|密钥|令牌|密码|凭据)$/i;
const pathDelimiters: Record<string, string> = {
  '"': '"', "'": "'", '`': '`', '“': '”', '‘': '’', '「': '」', '『': '』',
  '(': ')', '（': '）', '[': ']', '【': '】', '<': '>',
};

/** 配表与评审摘录使用同一规则，保留普通网址、相对资源名和除法。 */
export function hideWorkspacePaths(text: string): string {
  const start = /\bfile:\/\/|\b[a-z]:[\\/]|\\\\|~[\\/]|(?<![^\s"'`“‘「『(（\[【<=:：])\/(?![\s/]|$)/gi;
  let result = '', copied = 0;
  for (let match = start.exec(text); match; match = start.exec(text)) {
    const close = pathDelimiters[text[match.index - 1] ?? ''];
    let end = start.lastIndex;
    // 有引号时，文件名自身可以含空格和中文标点。留下闭引号以及其后的制作人意见。
    while (end < text.length) {
      const char = text[end]!;
      if (char === '\r' || char === '\n' || (close ? char === close : '，。；<>'.includes(char))) break;
      end++;
    }
    result += text.slice(copied, match.index) + '（已隐藏路径）';
    copied = end;
    start.lastIndex = end;
  }
  return copied ? result + text.slice(copied) : text;
}

/** 返回字段末尾（分隔符、换行或 EOF），格式错误返回 -1。 */
function fieldEnd(source: string, start: number, delimiter: string): number {
  let end = start;
  if (source[start] === '"') {
    end++;
    while (true) {
      const quote = source.indexOf('"', end);
      if (quote < 0) return -1;
      end = quote + 1;
      if (source[end] !== '"') break;
      end++;
    }
  } else {
    while (end < source.length && source[end] !== delimiter && source[end] !== '\r' && source[end] !== '\n') {
      if (source[end] === '"') return -1;
      end++;
    }
  }
  return end === source.length || source[end] === delimiter || source[end] === '\r' || source[end] === '\n' ? end : -1;
}

function fieldValue(source: string, start: number, end: number): string {
  return source[start] === '"' ? source.slice(start + 1, end - 1).replaceAll('""', '"') : source.slice(start, end);
}

async function inspectTable(path: string, bytes: Buffer, secrets: SecretService, sessionSecrets: readonly string[], textOnly: boolean) {
  const unavailable = (reason: string) => ({ status: 'unavailable' as const, path, reason });
  let source: string;
  try {
    source = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return unavailable('配表需要使用 UTF-8 编码才能安全预览。');
  }
  if (source.includes('\0')) return unavailable('二进制文件无法预览为配表。');
  const candidates = source.includes('""') ? source + '\n' + source.replaceAll('""', '"') : source;
  const redact = new HandoffRedactor([...await secrets.forRedaction(candidates), ...sessionSecrets]);
  const delimiter = /\.tsv$/i.test(path) ? '\t' : ',';
  const masked = redact.text(source);
  const maskChanged = masked !== source;
  const protectedText = () => unavailable('配表含有受保护内容，请使用配表预览。');
  if (maskChanged) {
    if (textOnly) return protectedText();
    // 先按整份文本打码。列分隔、引号或换行一旦改变，不能可靠地对齐原表头。
    const punctuation = delimiter === ',' ? /[^",\r\n]+/g : /[^"\t\r\n]+/g;
    if (source.replace(punctuation, '') !== masked.replace(punctuation, '')) {
      return unavailable('配表含有跨字段的受保护内容，无法安全地按列显示。');
    }
  }
  const invalid = () => unavailable('配表的引号格式无法识别，请核对源文件。');
  const rows: string[][] = [];
  const hiddenColumns = new Set<number>();
  let row: string[] = [];
  let rowIndex = 0, column = 0, start = 0, maskedStart = 0;
  let truncated = false, trailingField = false, seekingHeader = true, rowHasContent = false;

  while (start < source.length || trailingField) {
    const end = fieldEnd(source, start, delimiter);
    const maskedEnd = maskChanged ? fieldEnd(masked, maskedStart, delimiter) : end;
    if (end < 0 || maskedEnd < 0 || source[end] !== masked[maskedEnd]) return invalid();
    const visible = rowIndex < MAX_ROWS && column < MAX_COLUMNS;
    if (textOnly || visible || seekingHeader) {
      const value = fieldValue(source, start, end);
      if (seekingHeader && value.trim()) rowHasContent = true;
      if (seekingHeader && secretColumn.test(value.trim())) {
        if (textOnly) return protectedText();
        if (visible) hiddenColumns.add(column);
      }
      if (textOnly || visible) {
        const field = maskChanged ? fieldValue(masked, maskedStart, maskedEnd) : value;
        let display = !seekingHeader && hiddenColumns.has(column) && value ? '***' : hideWorkspacePaths(redact.text(field));
        if (textOnly && display !== value) return protectedText();
        if (!textOnly) {
          if (display.length > MAX_CELL) {
            const prefix: string[] = [];
            for (const point of display) {
              if (prefix.length === MAX_CELL) {
                prefix[MAX_CELL - 1] = '…';
                truncated = true;
                break;
              }
              prefix.push(point);
            }
            display = prefix.join('');
          }
          row.push(display);
        }
      }
    }
    if (!visible) truncated = true;
    const boundary = source[end];
    trailingField = boundary === delimiter;
    if (trailingField) column++;
    else {
      if (!textOnly && rowIndex < MAX_ROWS) rows.push(row);
      if (rowHasContent) seekingHeader = false;
      row = [];
      rowHasContent = false;
      rowIndex++;
      column = 0;
    }
    const advance = boundary === '\r' && source[end + 1] === '\n' ? 2 : 1;
    start = end + advance;
    maskedStart = maskedEnd + advance;
  }
  return { status: 'ready' as const, path, rows, truncated };
}

export function parseTablePreview(path: string, bytes: Buffer, secrets: SecretService, sessionSecrets: readonly string[]): Promise<WorkspaceTablePreview> {
  return inspectTable(path, bytes, secrets, sessionSecrets, false);
}

/** 文本差异可以包含任一行列，发布前检查完整原文，即使该部分超出表格展示上限。 */
export async function canPublishTableText(path: string, bytes: Buffer, secrets: SecretService, sessionSecrets: readonly string[]): Promise<boolean> {
  return (await inspectTable(path, bytes, secrets, sessionSecrets, true)).status === 'ready';
}
