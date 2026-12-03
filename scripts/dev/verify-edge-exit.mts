import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { closeTestBrowser, countTestBrowserProcesses } from './edge-test-exit.mts';
import { until } from './edge-test-page.mts';

const browser=process.env.AIC_TEST_BROWSER??path.join(process.env['ProgramFiles(x86)']??'','Microsoft/Edge/Application/msedge.exe');
if (process.platform!=='win32') throw Error('请在 Windows 上验证验收浏览器进程是否归零');
const [mode,profile]=process.argv.slice(2);
if (mode==='normal'||mode==='failure') {
  const edge=spawn(browser,['--headless=new','--no-first-run','--disable-background-networking','--disable-sync','--disable-gpu',
    '--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{windowsHide:true,stdio:'ignore'});
  try {
    const active=path.join(profile,'DevToolsActivePort');
    await until(()=>existsSync(active)&&readFileSync(active,'utf8').includes('/devtools/browser/'),'独立浏览器就绪');
    const running=await countTestBrowserProcesses(profile,browser);
    assert.ok(running>0,'应先看到本次配置实际运行的浏览器进程');
    if (mode==='failure') throw Error('演示断言失败');
  } finally {await closeTestBrowser(edge,profile);}
} else {
  for (const scenario of ['normal','failure']) {
    const dir=path.join(mkdtempSync(path.join(tmpdir(),'aic-edge-exit-')),'edge');
    const child=promisify(execFile)(process.execPath,[...process.execArgv,process.argv[1],scenario,dir],{windowsHide:true,timeout:45000});
    if (scenario==='failure') await assert.rejects(child,(e:unknown)=>String(e).includes('演示断言失败'));
    else await child;
    const remaining=await countTestBrowserProcesses(dir,browser);
    assert.equal(remaining,0,'验收脚本退出后仍有临时浏览器进程');
    console.log(scenario==='normal'?'正常结束':'断言失败','子脚本已退出，临时浏览器进程',remaining);
  }
}
