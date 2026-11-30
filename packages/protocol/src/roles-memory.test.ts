import { expect,it } from 'vitest';
import { CreateTaskBody,MemoryInput,Role,RoleInput,RolePatch,TeamPackage } from './index';
it('岗位默认需审批，局部更新不会重置绑定',()=>{
  const r=RoleInput.parse({name:'主策'});expect(r).toMatchObject({permission:'ask',enabled:true,serverIds:[],skillIds:[]});
  expect(RolePatch.parse({enabled:false})).toEqual({enabled:false});
  expect(Role.safeParse({...r,id:'r',token:'禁止'}).success).toBe(false);
});
it('旧任务和只指定岗位的任务均可派发，未指定执行方时拒绝',()=>{
  const b={projectId:'p',prompt:'验收'};
  expect(CreateTaskBody.safeParse({...b,agent:'fake'}).success).toBe(true);
  expect(CreateTaskBody.parse({...b,roleId:'r'}).roleId).toBe('r');
  expect(CreateTaskBody.safeParse(b).success).toBe(false);
});
it('记忆类别及团队模板字段使用白名单',()=>{
  expect(MemoryInput.safeParse({category:'system',title:'约定',content:'检查'}).success).toBe(false);
  expect(TeamPackage.safeParse({version:1,roles:[],skills:[],events:[]}).success).toBe(false);
});
