import { Hono } from 'hono';
import { CreateRoom, RoomTurn, SideQuestion } from '@aic/protocol';
import type { Services } from '../services';
import { Rooms } from '../rooms';
import { SideChat } from '../side-chat';
import { readBody, type Env } from './app';
import { requireLocal } from './access-guard';

export function roomRoutes(s:Services) {
  const routes=new Hono<Env>(), rooms=new Rooms(s), side=new SideChat(s);
  s.tasks.roomLifecycle=rooms;
  routes.post('/rooms',async c=>{
    requireLocal(c,'请在这台电脑上按岗位创建讨论室');
    return c.json(await rooms.create(await readBody(c,CreateRoom)),201);
  });
  routes.get('/tasks/:id/room',c=>c.json(rooms.get(c.req.param('id'))));
  routes.post('/tasks/:id/room',async c=>{
    requireLocal(c,'请在这台电脑上发起岗位讨论');
    return c.json(rooms.start(c.req.param('id'),await readBody(c,RoomTurn)),202);
  });
  routes.post('/tasks/:id/room/stop',async c=>{
    requireLocal(c,'请在这台电脑上停止讨论');
    await s.tasks.cancel(c.req.param('id'));return c.json({ok:true});
  });
  routes.get('/tasks/:id/side-chat',c=>c.json(side.list(c.req.param('id'))));
  routes.post('/tasks/:id/side-chat',async c=>c.json(await side.ask(c.req.param('id'),await readBody(c,SideQuestion),c.req.raw.signal),201));
  return routes;
}
