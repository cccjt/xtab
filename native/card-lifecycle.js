// 休眠卡片只保留轻量状态；所有到期任务共享一个计时器与一个维护通道。
export function createCardWakeScheduler({ now = Date.now, visible = () => !globalThis.document?.hidden, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  const entries = new Map(); let timer, active = false, closed = false;
  function schedule() {
    clearTimer(timer); timer = undefined;
    if (closed || !entries.size || active) return;
    const deadline = Math.min(...[...entries.values()].map(entry => entry.at));
    timer = setTimer(wake, visible() ? Math.max(100, Math.min(60000, deadline - now())) : 60000);
  }
  function wake() {
    if (closed || active || !visible()) { schedule(); return; }
    const due = [...entries].filter(([, entry]) => entry.at <= now()).sort((a, b) => a[1].at - b[1].at)[0];
    if (!due) { schedule(); return; }
    entries.delete(due[0]); active = true;
    let result; try { result = due[1].run(); } catch { /* 单卡失败不阻塞其他卡片。 */ }
    Promise.resolve(result).catch(() => {}).finally(() => { active = false; wake(); });
  }
  return { set(key, at, run) { entries.set(key, { at, run }); schedule(); }, remove(key) { entries.delete(key); schedule(); }, wake,
    dispose() { closed = true; entries.clear(); clearTimer(timer); } };
}
export const cardWakeScheduler = createCardWakeScheduler();
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => cardWakeScheduler.wake());
  document.addEventListener('visibilitychange', () => cardWakeScheduler.wake());
}
// 生命周期代次独立于 iframe；配置变化会让已经在途的采集失效。
export function createCardLifecycle({ key, queue, adapter }) {
  let state = 'cold', generation = 0, closed = false, waking, capturing;
  let controller = new AbortController();
  const change = value => { state = value; adapter.changed?.(value); };
  function wake(reason = 'startup') {
    if (closed) return Promise.resolve();
    if (waking) return waking;
    const current = generation; change('queued');
    const task = queue.enqueue({ key: key + ':boot:' + current, kind: reason === 'refresh' ? 'maintenance' : 'startup', priority: reason === 'click' ? 100 : 0, signal: controller.signal, run: async signal => {
      if (closed || current !== generation) return;
      change(reason === 'refresh' ? 'refreshing' : 'booting'); await adapter.startCard(signal);
      if (!closed && current === generation) change('live');
    } }).finally(() => { if (waking === task) waking = undefined; });
    waking = task; return task;
  }
  function requestStatic(descriptor) {
    if (closed) return Promise.resolve(false);
    if (capturing) return capturing;
    const current = generation;
    capturing = (async () => {
      await waking;
      await adapter.waitForIdle();
      if (closed || current !== generation || !adapter.canSleep()) return false;
      return await queue.enqueue({ key: key + ':capture:' + current, kind: 'maintenance', signal: controller.signal, run: async signal => {
        change('capturing'); const card = await adapter.capture(descriptor, signal);
        if (closed || current !== generation) return false;
        await adapter.waitForIdle();
        if (closed || current !== generation || !adapter.canSleep()) return false;
        if (!await adapter.commit(card, descriptor)) return false;
        await adapter.stopCard();
        if (!closed && current === generation) { change('static'); return true; }
        return false;
      } });
    })().catch(() => false).finally(() => { capturing = undefined; if (state === 'capturing') change('live'); });
    return capturing;
  }
  return { get state() { return state; }, wake, requestStatic,
    invalidate() { generation++; controller.abort(); controller = new AbortController(); waking = undefined; },
    async dispose() { closed = true; generation++; controller.abort(); await adapter.stopCard(); change('disposed'); } };
}
