import { afterEach, expect, it, vi } from 'vitest';
import { platform } from '../platform';
import { projectReturnTarget, rememberProjectTask } from './project-return';

const a = { projectId: '甲', id: 'a', lastActivityAt: 1 };
const later = { projectId: '甲', id: 'z', lastActivityAt: 10 };
const b = { projectId: '乙', id: 'b', lastActivityAt: 20 };

afterEach(() => vi.restoreAllMocks());

it('两个项目各自回到人工打开的任务，另一设备回到自己的最近现场', () => {
  const values = new Map<string, string>();
  vi.spyOn(platform.prefs, 'get').mockImplementation(k => values.get(k) ?? null);
  vi.spyOn(platform.prefs, 'set').mockImplementation((k, v) => { values.set(k, v); });
  rememberProjectTask('桌面', a);
  rememberProjectTask('桌面', b);
  expect(projectReturnTarget('桌面', '甲', [later, b, a])).toEqual({ task: a, remembered: true });
  expect(projectReturnTarget('手机', '甲', [b, a, later])).toEqual({ task: later, remembered: false });
});

it('已移除或属于其他项目的书签不会带入错误任务，空项目仍能新建', () => {
  vi.spyOn(platform.prefs, 'get').mockReturnValue(b.id);
  expect(projectReturnTarget('设备', '甲', [b, later])).toEqual({ task: later, remembered: false });
  expect(projectReturnTarget('设备', '甲', [b])).toEqual({ task: null, remembered: false });
});
