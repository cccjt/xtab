// 同一页面共用重任务队列；维护任务占用总额度，不额外增加并发。
export function createCardActivationQueue({ startupLimit = 2, maintenanceLimit = 1 } = {}) {
  const jobs = new Map(), pending = [];
  let active = 0, maintenance = 0, closed = false;
  const aborted = () => new DOMException('组件启动已取消', 'AbortError');
  function drain() {
    pending.sort((a, b) => b.priority - a.priority);
    while (!closed && active < startupLimit) {
      const index = pending.findIndex(job => job.kind !== 'maintenance' || maintenance < maintenanceLimit);
      if (index < 0) return;
      const job = pending.splice(index, 1)[0];
      job.started = true; active++; if (job.kind === 'maintenance') maintenance++;
      // 先登记名额再调用任务，iframe 创建本身也在限额内。
      let result;
      try { result = job.run(job.controller.signal); } catch (error) { result = Promise.reject(error); }
      Promise.resolve(result).then(job.resolve, job.reject).finally(() => {
        active--; if (job.kind === 'maintenance') maintenance--;
        job.cleanup(); if (jobs.get(job.key) === job) jobs.delete(job.key); drain();
      });
    }
  }
  function enqueue({ key, kind = 'startup', priority = 0, signal, run }) {
    if (closed || signal?.aborted) return Promise.reject(aborted());
    if (jobs.has(key)) return jobs.get(key).promise;
    const job = { key, kind, priority, run, controller: new AbortController(), started: false };
    job.promise = new Promise((resolve, reject) => { job.resolve = resolve; job.reject = reject; });
    const cancel = () => {
      job.controller.abort();
      if (!job.started) { const index = pending.indexOf(job); if (index >= 0) pending.splice(index, 1); jobs.delete(key); job.cleanup(); job.reject(aborted()); }
    };
    job.cleanup = () => signal?.removeEventListener('abort', cancel);
    signal?.addEventListener('abort', cancel, { once: true });
    jobs.set(key, job); pending.push(job); drain(); return job.promise;
  }
  function dispose() {
    closed = true;
    for (const job of jobs.values()) { job.controller.abort(); job.cleanup(); if (!job.started) job.reject(aborted()); }
    pending.length = 0; jobs.clear();
  }
  return { enqueue, dispose };
}
// 新标签页优先首屏：无缓存的可见卡片允许四项启动，后台维护仍只占一项。
export const cardActivationQueue = createCardActivationQueue({ startupLimit: 4, maintenanceLimit: 1 });
