import { linkSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceTablePreview } from '@aic/protocol';
import { openDb } from '../src/db';
import { MemorySecretStore, SecretService } from '../src/secrets';
import { canPublishTableText, parseTablePreview } from '../src/workspace-table';
import { makeProject, startGw, type TestGw } from './helpers';

let gateway: TestGw | undefined;
afterEach(async () => { await gateway?.stop(); gateway = undefined; });

describe('只读配表解析', () => {
  async function parse(name: string, data: string | Buffer) {
    const db = openDb(':memory:');
    try {
      const secrets = new SecretService(db, new MemorySecretStore());
      return await parseTablePreview(name, Buffer.from(data), secrets, []);
    } finally { db.close(); }
  }
  it('识别 BOM、双引号、跨行字段、空字段与结尾；公式与网址保留文字', async () => {
    const result = await parse('技能.CSV', '\uFEFF技能,说明,参考,数值\r\n冰墙,"范围,三格\r\n冷却""加倍""",https://game.invalid/a,=1+2\r\n风暴,,,');
    expect(result).toEqual({ status: 'ready', path: '技能.CSV', rows: [
      ['技能','说明','参考','数值'], ['冰墙','范围,三格\r\n冷却"加倍"','https://game.invalid/a','=1+2'], ['风暴','','',''],
    ], truncated: false });
    expect(await parse('关卡.tsv', '关卡\t备注\n1\t"先按\t再放"\n')).toMatchObject({ rows: [['关卡','备注'],['1','先按\t再放']] });
    expect(await parse('空.tsv', '')).toMatchObject({ rows: [], truncated: false });
  });
  it('拒绝不完整的引号、非 UTF-8 和二进制文本', async () => {
    for (const data of ['"半截', '标题,"有效"多余', '标"题,值', Buffer.from([0xf5]), Buffer.from([0x61,0,0x62])]) {
      expect(await parse('关卡.csv', data)).toMatchObject({ status: 'unavailable' });
    }
  });
  it('表头的显示文字已被打码时仍按原列名掩盖后续值', async () => {
    const db = openDb(':memory:');
    try {
      const service = new SecretService(db, new MemorySecretStore());
      const preview = await parseTablePreview('设置.csv', Buffer.from('名称,password\n区域,合成样例'), service, ['pass']);
      expect(preview).toMatchObject({ rows: [['名称', '***word'], ['区域', '***']] });
    } finally { db.close(); }
  });
  it('前置空行后的凭据列使用原表头识别，保留普通策划字段', async () => {
    const preview = await parse('配置.tsv', '\r\n区域\tclient_secret\tOPENAI_API_KEY\taccessToken\tTokenCost\r\n东部\t样本一\t样本二\t样本三\t12');
    expect(preview).toMatchObject({ rows: [[''], ['区域','client_secret','OPENAI_API_KEY','accessToken','TokenCost'], ['东部','***','***','***','12']] });
  });
  it('隐藏说明中的本机路径，保留普通网址、相对资源名和除法', async () => {
    const preview = await parse('配方.csv', '说明\n"参考 https://game.invalid/a\n位置：/Users/demo/asset"\n根=/home/demo/game\nAssets/技能.asset\n=6 / 2');
    expect(preview).toMatchObject({ rows: [['说明'], ['参考 https://game.invalid/a\n位置：（已隐藏路径）'], ['根=（已隐藏路径）'], ['Assets/技能.asset'], ['=6 / 2']] });
  });
  it('配表中反引号与中文引号内的绝对路径只保留引号和说明', async () => {
    const rows = ['说明', '核对 `/样例/声音 样本.wav` 的音量。', '核对 “/样例/关卡，初版.asset” 的范围。',
      '核对 ‘/样例/数值.tsv’ 与「/样例/关卡.csv」的说明。', '保留 `Assets/声效.wav`、“https://game.invalid/art” 和 `6 / 2`。'];
    const preview = await parse('审阅.csv', rows.join('\n'));
    expect(preview).toMatchObject({rows: [['说明'], ['核对 `（已隐藏路径）` 的音量。'], ['核对 “（已隐藏路径）” 的范围。'],
      ['核对 ‘（已隐藏路径）’ 与「（已隐藏路径）」的说明。'], [rows[4]]]});
  });
  it('跨列打码不能把后面的敏感单元格错放到其他列', async () => {
    const db = openDb(':memory:');
    try {
      const service = new SecretService(db, new MemorySecretStore());
      const text = '关卡,备注,password\n秘密,组合,样例密码';
      const result = await parseTablePreview('关卡.csv', Buffer.from(text), service, ['秘密,组合']);
      expect(result).toMatchObject({ status: 'unavailable', reason: expect.stringContaining('受保护') });
      expect(JSON.stringify(result)).not.toContain('样例密码');
    } finally { db.close(); }
  });
  it('精确限制行、列和字符，裁剪不破坏 Unicode 码点', async () => {
    const points = '🧭'.repeat(256);
    const line = [points, ...Array<string>(31).fill('数值')].join(',');
    const rows = Array<string>(100).fill(line).join('\n');
    expect(await parse('边界.csv', rows)).toMatchObject({ status: 'ready', truncated: false });
    const limited = await parse('边界.csv', [points + '外,第二格,' + Array<string>(32).fill('远列').join(','), rows].join('\n'));
    expect(limited.status).toBe('ready');
    if (limited.status !== 'ready') throw new Error('预览没有生成');
    expect(limited.truncated).toBe(true);
    expect(limited.rows).toHaveLength(100);
    expect(limited.rows[0]).toHaveLength(32);
    expect(limited.rows[0]?.[0]).toBe('🧭'.repeat(255)+'…');
  });
  it('文本发布检查包含预览外的行列与整格内容，正常宽表仍可逐行审阅', async () => {
    const db = openDb(':memory:');
    try {
      const service = new SecretService(db, new MemorySecretStore());
      const canPublish = (content: string | Buffer) => canPublishTableText('数值.csv', Buffer.from(content), service, ['合成"引用']);
      const wide = Array.from({ length: 40 }, (_, i) => '数值' + i).join(',');
      const tall = Array<string>(105).fill(wide).join('\n');
      expect(await canPublish(tall + '\n=6 / 2,https://game.invalid/a,' + '甲'.repeat(350))).toBe(true);
      expect(await canPublish(tall + '\n备注,位置=/home/demo/test')).toBe(false);
      expect(await canPublish(tall + '\n备注,请核对 `/样例/声音 样本.wav` 的音量。')).toBe(false);
      expect(await canPublish(wide + ',password\n')).toBe(false);
      expect(await canPublish('名称\n"' + '甲'.repeat(350) + '合成""引用"')).toBe(false);
      expect(await canPublish(tall + '\n"不完整')).toBe(false);
      expect(await canPublish(Buffer.from([0xff]))).toBe(false);
    } finally { db.close(); }
  });
});

async function fixture(gitProject: boolean, largeBase = false) {
  gateway = await startGw({ secretStore: new MemorySecretStore() });
  const t = gateway, token = await t.pair(), project = await makeProject(t, token);
  writeFileSync(path.join(project.path, '技能.csv'), '名称,冷却\n瞬移,3\n');
  writeFileSync(path.join(project.path, '停用.tsv'), '标记\n');
  writeFileSync(path.join(project.path, 'credentials.csv'), '仅离线数据\n改名后仍受保护\n');
  if (largeBase) writeFileSync(path.join(project.path, '旧稿.csv'), 'x'.repeat(600 * 1024));
  const manager = t.gw.services.workspaces;
  if (gitProject) {
    for (const args of [['init','-b','main'],['add','--all'],['commit','-m','基准']]) {
      await manager.git.checked(args, { cwd: project.path });
    }
  }
  const result = await t.api('POST','/tasks',{ token, body: { projectId: project.id, prompt: '审核配表', agent: 'fake', deferPrompt: true } });
  expect(result.status).toBe(201);
  const id = result.json.id as string, root = result.json.workspace.path as string;
  const url = '/tasks/' + id + '/changes/table?path=';
  const get = (name: string) => t.api('GET', url + encodeURIComponent(name), { token });
  return { t, manager, id, root, get, project };
}

describe('配表只能读取同一改动对象', () => {
  it.each([true,false])('Git 工作树=%s，只显示对应版本、脱敏后再裁剪，源项目不受影响', async gitProject => {
    const f = await fixture(gitProject);
    const secret = '仅离线演示-"标"识', sessionOnly = '离线会话-A17';
    await f.t.gw.services.secrets.save(secret);
    vi.spyOn(f.t.gw.services.tasks, 'sessionSecrets').mockReturnValue([sessionOnly]);
    const source = ['名称,说明,token,备注', '瞬移,"离线：' + secret.replaceAll('"','""') + '",只读样例,' + '甲'.repeat(250) + sessionOnly,
      '风暴,=1+3,其它值,https://game.invalid/preview', '地点,磁盘 C:/sample/scene,另一个,'].join('\n');
    writeFileSync(path.join(f.root, '技能.csv'), source);
    unlinkSync(path.join(f.root, '停用.tsv'));
    renameSync(path.join(f.root, 'credentials.csv'), path.join(f.root, '新名称.csv'));
    if (!gitProject) {
      expect((await f.get('技能.csv')).json.status).toBe('unavailable');
      await f.manager.snapshot(f.id, '完成配表');
      writeFileSync(path.join(f.root, '技能.csv'), '尚未完成的编辑');
    }
    const res = await f.get('技能.csv');
    expect(res.status).toBe(200);
    const preview = WorkspaceTablePreview.parse(res.json);
    expect(preview).toMatchObject({ status: 'ready', rows: [
      ['名称', '说明', 'token', '备注'], ['瞬移', '离线：***', '***', '甲'.repeat(250) + '***'],
      ['风暴', '=1+3', '***', 'https://game.invalid/preview'], ['地点','磁盘 （已隐藏路径）','***',''],
    ], truncated: false });
    expect((await f.get('停用.tsv')).json).toMatchObject({ status: 'unavailable', reason: expect.stringContaining('已删除') });
    expect((await f.get('未收录.csv')).json.status).toBe('unavailable');
    const renamed = await f.get('新名称.csv');
    expect(renamed.status).toBe(403);
    expect(renamed.text).not.toContain('改名后仍受保护');
    expect(readFileSync(path.join(f.project.path,'技能.csv'),'utf8')).toBe('名称,冷却\n瞬移,3\n');
    expect((await f.get(sessionOnly + '.csv')).text).not.toContain(sessionOnly);
  });
  it('文件、补丁超限与凭据文件均不交付单元格，链接不读取', async () => {
    const f = await fixture(true, true);
    // 两侧都在单文件限额内，但补丁合计超限。
    writeFileSync(path.join(f.root, '旧稿.csv'), 'a'.repeat(600 * 1024));
    expect((await f.get('旧稿.csv')).json).toMatchObject({ status: 'unavailable', reason: expect.stringContaining('差异超过') });
    writeFileSync(path.join(f.root, '大文件.csv'), '大'.repeat(350000));
    expect((await f.get('大文件.csv')).json).toMatchObject({ status: 'unavailable', reason: expect.stringContaining('文件超过') });
    for (const name of ['../技能.csv', '/场景.csv', 'C:/场景.csv', '.env.csv', 'Credentials.csv', '.ssh/目录.csv', '.aic/目录.csv']) {
      expect([400,403]).toContain((await f.get(name)).status);
    }
    mkdirSync(path.join(f.root,'外部'));
    linkSync(path.join(f.project.path,'技能.csv'), path.join(f.root,'外部','配表.csv'));
    const linked = await f.get('外部/配表.csv');
    expect([400,409]).toContain(linked.status);
    expect(linked.text).not.toContain('瞬移');
  });
  it('排队读取期间若会话凭据发生轮换，错误结果也不回显受保护文件名', async () => {
    const f = await fixture(true);
    const label = '合成会话名';
    const rotated: string[] = [];
    vi.spyOn(f.t.gw.services.tasks, 'sessionSecrets').mockImplementation(() => [...rotated]);
    const checked = f.manager.git.checked.bind(f.manager.git);
    vi.spyOn(f.manager.git, 'checked').mockImplementation((args, options) => {
      if (args.includes('--git-path') && args.includes('objects')) rotated.push(label);
      return checked(args, options);
    });
    const reply = await f.get(label + '.csv');
    expect(reply.status).toBe(403);
    expect(reply.text).not.toContain(label);
  });
  it('改名后的表若旧文件名含已保存凭据，响应隐藏旧名称和表格内容', async () => {
    const f = await fixture(true);
    await f.t.gw.services.secrets.save('停用.tsv');
    renameSync(path.join(f.root, '停用.tsv'), path.join(f.root, '规则.tsv'));
    const reply = await f.get('规则.tsv');
    expect(reply.status).toBe(403);
    expect(reply.text).not.toContain('停用');
    expect(reply.text).not.toContain('标记');
  });
});
