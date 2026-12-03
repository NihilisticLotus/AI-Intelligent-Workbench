import { Errors } from '../util';

/** 关服时等待已接收的 REST 请求和审计收尾，再释放数据库。 */
export class HttpRequests {
  private readonly controller = new AbortController();
  private readonly active = new Set<Promise<void>>();
  get signal() { return this.controller.signal; }

  async track(next: () => Promise<void>) {
    if (this.signal.aborted) throw Errors.conflict('工作台正在关闭，请重新打开后查看结果');
    const request = next();
    this.active.add(request);
    try { await request; } finally { this.active.delete(request); }
  }

  async close() {
    this.controller.abort();
    await Promise.allSettled([...this.active]);
  }
}
