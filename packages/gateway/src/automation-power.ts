// 运行中的长扫描可请求 Windows 暂缓插电空闲睡眠。线程退出由系统自动释放请求。
import { spawn } from 'node:child_process';
import { join } from 'node:path';

const POWER_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  "Add-Type -TypeDefinition @'",
  'using System;',
  'using System.Threading;',
  'using System.Runtime.InteropServices;',
  'public static class AutomationPower {',
  '  [StructLayout(LayoutKind.Sequential)] struct Power { public byte AC, Flag, Percent, Reserved; public int Remaining, Full; }',
  '  [DllImport("kernel32.dll")] static extern bool GetSystemPowerStatus(out Power state);',
  '  [DllImport("kernel32.dll")] static extern uint SetThreadExecutionState(uint flags);',
  '  public static void Hold() {',
  '    using (var stop = new ManualResetEvent(false)) {',
  '      var reader = new Thread(() => { try { Console.In.ReadLine(); } finally { stop.Set(); } });',
  '      reader.IsBackground = true; reader.Start();',
  '      try { do {',
  '        Power state; bool ac = GetSystemPowerStatus(out state) && state.AC == 1;',
  '        uint result = SetThreadExecutionState(ac ? 0x80000001u : 0x80000000u);',
  '        if (result == 0) throw new InvalidOperationException();',
  '        Console.Out.WriteLine(ac ? "ac" : "battery"); Console.Out.Flush();',
  '      } while (!stop.WaitOne(5000)); } finally { SetThreadExecutionState(0x80000000u); }',
  '    }',
  '  }',
  '}',
  "'@",
  '[AutomationPower]::Hold()',
].join('\n');

export function holdAutomationPower() {
  const exe = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const child = spawn(exe, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(POWER_SCRIPT, 'utf16le').toString('base64')],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  // 无管理员权限或系统策略禁用时仍继续只读巡检；不得变更全局电源配置。
  const ready = new Promise<'ac' | 'battery' | null>(resolve => {
    child.once('error', () => resolve(null));
    child.once('exit', () => resolve(null));
    child.stdout.once('data', (chunk: Buffer) => resolve(chunk.toString().includes('battery') ? 'battery' : 'ac'));
    child.stdout.resume();
  });
  child.stdin.on('error', () => {});
  const release = () => {
    child.stdin.end();
    child.kill();
  };
  return { ready, release };
}

export async function withAutomationPower<T>(enabled: boolean, work: () => Promise<T>): Promise<T> {
  if (!enabled || process.platform !== 'win32') return work();
  let hold: ReturnType<typeof holdAutomationPower> | undefined;
  // 毫秒级账本写入和短扫描无需启动系统助手。
  const timer = setTimeout(() => { hold = holdAutomationPower(); }, 2000);
  timer.unref();
  try { return await work(); }
  finally { clearTimeout(timer); hold?.release(); }
}
