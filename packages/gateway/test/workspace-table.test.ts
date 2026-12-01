import { linkSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceTablePreview } from '@aic/protocol';
import { openDb } from '../src/db';
import { MemorySecretStore, SecretService } from '../src/secrets';
import { parseTablePreview } from '../src/workspace-table';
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
});
