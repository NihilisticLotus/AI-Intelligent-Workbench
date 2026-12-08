import { createHash } from 'node:crypto';
import { HandoffRedactor } from './handoff/redact';
import type { Db } from './db';

/** 外部 ID 可能误填凭据。去重使用摘要，可见名称只在收件或迁移时计算。 */
export function deliveryKey(id:string) {
  return ':' + createHash('sha256').update(id).digest('hex');
}

export function deliveryLabel(db:Db,id:string) {
  // 越限回执也必须能写入，无需为显示 ID 解密其他凭据。
  const sensitive=db.get("SELECT 1 FROM secrets WHERE hint='' OR instr(?,hint)>0 LIMIT 1",id);
  return sensitive ? '***' : new HandoffRedactor([]).text(id);
}
