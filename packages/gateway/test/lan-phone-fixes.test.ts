// 手机真机验收发现的两类回归：工作副本准备错误码中文分类，以及远程确认被拒/超时/不可用主文案准确表达（ISSUE-0189、ISSUE-0190）。
import { describe, expect, it } from 'vitest';
import { ErrorCode } from '@aic/protocol';
import { describeWorkspacePrepError } from '../src/tasks';
import { WorkspaceError } from '../src/workspaces';
import { GitError } from '../src/git';
import { Errors } from '../src/util';

describe('手机真机验收修复回归（ISSUE-0189、ISSUE-0190）', () => {
  it('工作副本准备错误码映射为不泄路径的可理解中文提示', () => {
    const mk = (code: string, msg = 'C:\\secret\\path') => Object.assign(new Error(msg), { code });
    expect(describeWorkspacePrepError(mk('EBUSY'))).toMatchObject({
      code: 'EBUSY',
      message: expect.stringContaining('被其他程序占用'),
    });
    expect(describeWorkspacePrepError(mk('EPERM')).message).not.toContain('secret');
    expect(describeWorkspacePrepError(mk('ENAMETOOLONG')).message).toContain('路径过长');
    expect(describeWorkspacePrepError(mk('ENOSPC')).message).toContain('磁盘空间不足');
    expect(describeWorkspacePrepError(mk('ENOENT')).message).toContain('网盘占位文件');
    expect(describeWorkspacePrepError(new WorkspaceError('workspace.link', '工作区包含符号链接'))).toEqual({
      code: 'workspace.link',
      message: '工作区包含符号链接',
    });
    expect(describeWorkspacePrepError(new GitError('failed', 'init', 128)).code).toBe('git.failed');
    expect(describeWorkspacePrepError(Errors.badRequest('自定义校验错误'))).toEqual({
      code: ErrorCode.BadRequest,
      message: '自定义校验错误',
    });
    expect(describeWorkspacePrepError(new Error('raw unknown'))).toEqual({
      code: null,
      message: '工作副本准备失败，请检查项目文件夹和磁盘空间。',
    });
  });
});
