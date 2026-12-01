import type { WorkspaceTablePreview } from '@aic/protocol';
import { HandoffRedactor } from './handoff/redact';
import { hidePaths } from './long-memory';
import type { SecretService } from './secrets';

const MAX_ROWS = 100;
const MAX_COLUMNS = 32;
const MAX_CELL = 256;
const secretColumn = /^(?:api[_ -]?key|(?:access[_ -]?|refresh[_ -]?)?token|password|passwd|secret|authorization|credential|密钥|令牌|密码|凭据)$/i;
const localPath = /(?:\bfile:\/\/\/|\b[a-z]:[\\/]|\\\\|~[\\/]|(?:^|[\s"'(])\/(?!\/))/i;

/** 格式校验扫描完整文件，只保留显示范围内的单元格。调用者负责限制输入字节。 */
export async function parseTablePreview(path: string, bytes: Buffer, secrets: SecretService, sessionSecrets: readonly string[]): Promise<WorkspaceTablePreview> {
  const unavailable = (reason: string) => ({ status: 'unavailable' as const, path, reason });
  let source: string;
  try {
    source = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return unavailable('配表需要使用 UTF-8 编码，可切换到文本差异查看。');
  }
  if (source.includes('\0')) return unavailable('二进制文件无法预览为配表。');
  // 同时检查 CSV 转义前后的文字。跨列或跨行的凭据先整体打码，单元格裁剪前再检查解码后的内容。
  const candidates = source.includes('""') ? source + '\n' + source.replaceAll('""', '"') : source;
  const redact = new HandoffRedactor([...await secrets.forRedaction(candidates), ...sessionSecrets]);
  const delimiter = /\.tsv$/i.test(path) ? '\t' : ',';
  const maskedSource = redact.text(source);
  if (source !== maskedSource) {
    // 打码只能删除原字符。若引号、分隔符或换行被删除，列可能左移，不能把敏感列显示在别的标题下。
    const punctuation = delimiter === ',' ? /[^",\r\n]+/g : /[^"\t\r\n]+/g;
    if (source.replace(punctuation, '') !== maskedSource.replace(punctuation, '')) {
      return unavailable('配表含有跨字段的受保护内容，无法安全地按列显示。');
    }
    source = maskedSource;
  }
  const invalid = () => unavailable('配表的引号格式无法识别，可切换到文本差异查看。');
  const rows: string[][] = [];
  const hiddenColumns = new Set<number>();
  let row: string[] = [];
  let rowIndex = 0, column = 0, start = 0;
  let truncated = false, trailingField = false;

  while (start < source.length || trailingField) {
    let end = start;
    const quoted = source[start] === '"';
    if (quoted) {
      end++;
      while (true) {
        const quote = source.indexOf('"', end);
        if (quote === -1) return invalid();
        end = quote + 1;
        if (source[end] !== '"') break;
        end++;
      }
    } else {
      while (end < source.length && source[end] !== delimiter && source[end] !== '\r' && source[end] !== '\n') {
        if (source[end] === '"') return invalid();
        end++;
      }
    }
    const boundary = source[end];
    if (boundary !== undefined && boundary !== delimiter && boundary !== '\r' && boundary !== '\n') return invalid();

    if (rowIndex < MAX_ROWS && column < MAX_COLUMNS) {
      const value = quoted ? source.slice(start + 1, end - 1).replaceAll('""', '"') : source.slice(start, end);
      if (rowIndex === 0 && secretColumn.test(value.trim())) hiddenColumns.add(column);
      let display = rowIndex > 0 && hiddenColumns.has(column) && value ? '***' : redact.text(value);
      if (localPath.test(display)) display = hidePaths(display);
      if (display.length > MAX_CELL) {
        // 按码点计数，保留完整的中文和表情符号。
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
    } else truncated = true;

    trailingField = boundary === delimiter;
    if (trailingField) column++;
    else {
      if (rowIndex < MAX_ROWS) rows.push(row);
      row = [];
      rowIndex++;
      column = 0;
    }
    start = end + (boundary === '\r' && source[end + 1] === '\n' ? 2 : 1);
  }
  return { status: 'ready', path, rows, truncated };
}
