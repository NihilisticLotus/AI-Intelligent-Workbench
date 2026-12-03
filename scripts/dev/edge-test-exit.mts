import { execFile, type ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';

const exec = promisify(execFile);

function verifyProfile(profile:string) {
  const root=path.dirname(profile);
  if (path.dirname(root)!==path.resolve(tmpdir()) || !/^aic-[a-z0-9-]+-[A-Za-z0-9]{6}$/.test(path.basename(root))
    || !['edge','browser'].includes(path.basename(profile))) throw Error('只能收尾本次验收创建的临时浏览器配置');
}
/** 仅匹配本次完整目录参数。脚本使用 ASCII 以兼容 Windows PowerShell 5 的默认编码。 */
async function windowsProcesses(profile:string, executable:string, countOnly:boolean) {
  verifyProfile(profile);
  const script=path.join(import.meta.dirname,'edge-test-exit.ps1');
  const {stdout}=await exec('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',script,
    '-TestProfile',profile,'-BrowserName',path.basename(executable),...(countOnly?['-CountOnly']:[])],{
    windowsHide:true,timeout:18000,
  });
  const value=stdout.trim();
  if(!/^\d+$/.test(value)) throw Error('无法读取本次临时浏览器的进程数');
  return Number(value);
}

export function countTestBrowserProcesses(profile:string,executable:string) {
  return windowsProcesses(profile,executable,true);
}

async function browserSocket(profile:string):Promise<string|null> {
  try {
    const [port,browserPath]=readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').trim().split(/\r?\n/);
    if (!/^\d{1,5}$/.test(port??'') || !/^\/devtools\/browser\/[a-zA-Z0-9-]+$/.test(browserPath??'')) return null;
    const origin='127.0.0.1:'+port;
    const response=await fetch('http://'+origin+'/json/version',{signal:AbortSignal.timeout(600),redirect:'error'});
    const info=await response.json();
    // 对照本次配置里的随机浏览器标识。端口若已被其他配置重用，不连接该浏览器。
    const expected='ws://'+origin+browserPath;
    return info.webSocketDebuggerUrl===expected?expected:null;
  } catch {return null;}
}
async function closeBrowserSocket(url:string) {
  await new Promise<void>(resolve=>{
    const socket=new WebSocket(url);
    let timer:ReturnType<typeof setTimeout>;
    const finish=()=>{clearTimeout(timer);resolve();};
    timer=setTimeout(()=>{socket.close();finish();},2500);
    socket.onerror=finish;socket.onclose=finish;
    socket.onopen=()=>socket.send(JSON.stringify({id:1,method:'Browser.close'}));
  });
}

/** 无论页面断言是否成功，均关闭本次临时配置的浏览器；Windows 启动器可能早已退出。 */
export async function closeTestBrowser(edge:ChildProcess,profile:string) {
  verifyProfile(profile);
  if (!edge.spawnargs.includes('--user-data-dir='+profile)) throw Error('浏览器和临时验收目录不匹配');
  let url=await browserSocket(profile);
  // 若断言在 Edge 启动时即失败，仍需等实际浏览器写入调试端口。
  const deadline=Date.now()+2500;
  while (!url && Date.now()<deadline) {await delay(125);url=await browserSocket(profile);}
  if (url) await closeBrowserSocket(url);
  if (process.platform==='win32') {
    const remaining=await windowsProcesses(profile,edge.spawnfile,false);
    if (remaining) throw Error('本次验收仍有 '+remaining+' 个临时浏览器进程');
  } else {
    if (edge.exitCode===null && edge.signalCode===null) edge.kill();
    const end=Date.now()+3000;
    while ((await browserSocket(profile)) && Date.now()<end) await delay(100);
    if(await browserSocket(profile)) throw Error('本次临时浏览器调试入口仍在运行');
  }
}
