// 在独立 Gateway 进程中停在指定边界，父测试确认状态后硬退出本进程。
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { startGw } from '../helpers';
import { MemorySecretStore } from '../../src/secrets';

async function run(){
  const [dir='',taskId='',stage='']=process.argv.slice(2);
  if(!dir || !taskId || !['queued','delivered'].includes(stage))throw Error('缺少续办重启测试参数');
  const {gw,port}=await startGw({secretStore:new MemorySecretStore()},dir);
  const s=gw.services;
  function hold():Promise<never>{
    writeFileSync(path.join(dir,'crash-stage.json'),JSON.stringify({pid:process.pid,seq:s.events.lastSeq()}));
    return new Promise(()=>{});
  }
  if(stage==='queued'){
    const acquire=s.agentSvc.acquire.bind(s.agentSvc);
    s.agentSvc.acquire=(...args)=>args[3]?.taskId===taskId?hold():acquire(...args);
  }else{
    const adapter=s.agents.get('fake')!,spawn=adapter.spawn.bind(adapter);
    adapter.spawn=async opts=>{
      const conn=await spawn(opts);
      conn.prompt=hold;
      return conn;
    };
  }
  writeFileSync(path.join(dir,'crash-port'),String(port));
}
void run().catch(error=>{console.error(error);process.exitCode=1;});
