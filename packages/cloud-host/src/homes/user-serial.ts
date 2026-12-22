/**
 * @file 按用户名串行异步操作
 * @desc 同一 home 的开通、拉起、停用、意外退出重拉起不得并发，避免双写进程。
 * @author felix-he
 */

/** 按 key 串行执行异步任务 */
export class UserSerialQueue {
  private readonly tails = new Map<string, Promise<unknown>>();

  /**
   * 在 username 串行队列上执行 fn
   */
  async run<T>(username: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.tails.get(username) ?? Promise.resolve();
    const task = prev.catch(() => undefined).then(fn);
    this.tails.set(username, task);
    try {
      return await task;
    } finally {
      if (this.tails.get(username) === task) this.tails.delete(username);
    }
  }
}
