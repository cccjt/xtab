// 所有运行中的脚本共用一次唤醒；系统校时检查也复用该计时器。
const CLOCK_CHECK_INTERVAL = 60_000;

// JSON 校验不截断内容，避免 undefined、循环引用或类实例悄悄改变缓存。
function copyJson(value, ancestors = new Set()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (!value || typeof value !== 'object' || ancestors.has(value)) throw new TypeError('轮询数据必须是普通 JSON');
  const proto = Object.getPrototypeOf(value);
  if (!Array.isArray(value) && proto !== null && proto.constructor?.name !== 'Object') throw new TypeError('轮询数据必须是普通 JSON');
  ancestors.add(value);
  const result = Array.isArray(value) ? [] : Object.create(null);
  for (const key of Object.keys(value)) result[key] = copyJson(value[key], ancestors);
  ancestors.delete(value);
  return result;
}

// 浏览器同源标签与 offscreen 使用同一业务锁，锁内回读后再决定是否联网。
function businessLock(id, signal, work) {
  const locks = globalThis.navigator?.locks;
  return locks ? locks.request('xtab:poll:' + id, { signal }, () => work(true)) : work(false);
}

// 宿主提供稳定的组件与缓存命名空间，read/write 必须分别读取与原子保存整条记录。
export function createScriptScheduler({ read, write, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, onError = console.error, withLock = businessLock }) {
  if (typeof read !== 'function' || typeof write !== 'function') throw new TypeError('缺少轮询持久化方法');
  const tasks = new Map();
  const writes = new Map();
  let timer = null;
  let disposed = false;

  // 隔离错误展示本身的异常，防止错误回调递归调用或产生无人处理的拒绝。
  function report(error, id) {
    try { Promise.resolve(onError(error, id)).catch(() => {}); } catch { /* 错误展示失败不影响调度。 */ }
  }

  // 回调不参与取数成功与否；异步回调拒绝也交给宿主错误提示。
  function invoke(task, callback, ...args) {
    if (!task.active) return;
    try { Promise.resolve(callback(...args)).catch(error => { if (task.active) report(error, task.id); }); }
    catch (error) { report(error, task.id); }
  }

  function fail(task, error) {
    if (!task.active) return;
    if (task.options.onError) invoke(task, task.options.onError, error);
    else report(error, task.id);
  }

  function abortError() { return new DOMException('轮询任务已停止', 'AbortError'); }
  function assertActive(task) { if (!task.active) throw abortError(); }
  function hasData(record) { return !!record && Object.hasOwn(record, 'data'); }

  // 给业务界面独立副本，禁止回调意外修改后续读取的缓存。
  function publish(task, fromCache) {
    if (!hasData(task.record)) return;
    invoke(task, task.options.onData, copyJson(task.record.data), {
      updatedAt: task.record.updatedAt,
      fromCache,
      stale: now() >= task.record.updatedAt + task.options.interval,
    });
  }

  // 一个 id 的保存串行化，新实例读取等待旧保存完成，防止旧保存覆盖新结果。
  function persist(task, record) {
    const previous = writes.get(task.cacheId) || Promise.resolve();
    const pending = previous.catch(() => {}).then(() => {
      assertActive(task);
      return write(task.cacheId, copyJson(record));
    });
    writes.set(task.cacheId, pending);
    pending.then(() => { if (writes.get(task.cacheId) === pending) writes.delete(task.cacheId); },
      () => { if (writes.get(task.cacheId) === pending) writes.delete(task.cacheId); });
    return pending;
  }

  // 验证记录同时允许“首次取数失败、尚无数据”的重试记录。
  function restore(value) {
    if (!value || typeof value !== 'object' || !Number.isFinite(value.nextRunAt)
      || !(value.interval > 0 && Number.isFinite(value.interval))
      || !(value.retryInterval > 0 && Number.isFinite(value.retryInterval))) return undefined;
    if (hasData(value) && !Number.isFinite(value.updatedAt)) return undefined;
    if (!hasData(value) && !Number.isFinite(value.failedAt)) return undefined;
    if (Object.hasOwn(value, 'failedAt') && !Number.isFinite(value.failedAt)) return undefined;
    try { return copyJson(value); } catch { return undefined; }
  }

  // 最近到期任务与周期性时钟校准共用全局计时器，不累计 tick。
  function schedule() {
    if (timer !== null) clearTimer(timer);
    timer = null;
    if (disposed || !tasks.size) return;
    let delay = CLOCK_CHECK_INTERVAL;
    for (const task of tasks.values()) {
      if (!task.ready || task.inFlight) continue;
      delay = Math.min(delay, Math.max(0, (task.record?.nextRunAt ?? now()) - now()));
    }
    timer = setTimer(() => { timer = null; wake(); }, delay);
  }

  // 合并同任务请求；任何保存失败都保留上一份数据并按内存失败时间继续调度。
  function run(task, force = false) {
    if (task.inFlight) return task.inFlight;
    task.controller = new AbortController();
    const observed = JSON.stringify(task.record);
    task.inFlight = Promise.resolve().then(() => withLock(task.cacheId, task.controller.signal, async protectedRead => {
      assertActive(task);
      if (protectedRead) {
        let latest;
        try { latest = restore(await read(task.cacheId)); }
        catch (error) {
          assertActive(task);
          // 回读失败不等于缺失，保留磁盘记录并仅在内存安排下一次尝试。
          const failedAt = now();
          task.record = { ...task.record, failedAt, nextRunAt: failedAt + task.options.retryInterval,
            interval: task.options.interval, retryInterval: task.options.retryInterval };
          fail(task, error); throw error;
        }
        assertActive(task);
        if (latest) {
          task.record = latest;
          const deadline = Object.hasOwn(latest, 'failedAt') ? latest.failedAt + task.options.retryInterval : latest.updatedAt + task.options.interval;
          latest.nextRunAt = deadline;
          if (now() < deadline && (!force || JSON.stringify(latest) !== observed)) { publish(task, true); return; }
        }
      }
      try {
        const data = copyJson(await task.options.load({ signal: task.controller.signal }));
        assertActive(task);
        const updatedAt = now();
        const record = { data, updatedAt, nextRunAt: updatedAt + task.options.interval,
          interval: task.options.interval, retryInterval: task.options.retryInterval };
        await persist(task, record);
        assertActive(task);
        task.record = record;
        publish(task, false);
      } catch (error) {
        assertActive(task);
        const failedAt = now();
        task.record = { ...task.record, failedAt, nextRunAt: failedAt + task.options.retryInterval,
          interval: task.options.interval, retryInterval: task.options.retryInterval };
        // 重试状态持久化失败不再递归保存；下次请求仍遵守内存中的 nextRunAt。
        try { await persist(task, task.record); } catch (saveError) { if (task.active && saveError !== error) fail(task, saveError); }
        assertActive(task);
        fail(task, error);
        throw error;
      }
    })).finally(() => { task.inFlight = null; task.controller = null; schedule(); });
    schedule();
    return task.inFlight;
  }

  // 到期只派发一次；唤醒入口供页面可见、系统恢复等宿主事件调用。
  function wake() {
    if (disposed) return;
    for (const task of tasks.values()) {
      if (task.ready && !task.inFlight && (!task.record || now() >= task.record.nextRunAt)) run(task).catch(() => {});
    }
    schedule();
  }

  // 注册同步验证参数与返回句柄，初始化读取和刷新共享同一条异步链。
  function register(id, options) {
    if (disposed) throw abortError();
    if (typeof id !== 'string' || !id.trim() || !options || typeof options !== 'object'
      || typeof options.key !== 'string' || !options.key.trim()
      || typeof options.interval !== 'number' || !Number.isFinite(options.interval) || options.interval <= 0
      || (options.retryInterval !== undefined && (typeof options.retryInterval !== 'number' || !Number.isFinite(options.retryInterval) || options.retryInterval <= 0))
      || typeof options.load !== 'function' || typeof options.onData !== 'function'
      || (options.onError !== undefined && typeof options.onError !== 'function')) throw new TypeError('GM_poll 参数无效');
    if (tasks.has(id)) return tasks.get(id).handle;
    const task = { id, cacheId: options.cacheId || id, options: { ...options, retryInterval: options.retryInterval ?? options.interval },
      active: true, ready: false, record: undefined, inFlight: null, controller: new AbortController() };
    let rejectStopped;
    const stopped = new Promise((_, reject) => { rejectStopped = reject; });
    stopped.catch(() => {});

    task.handle = {
      // 停止信号竞速保证不遵守 AbortSignal 的 load 也不会阻塞刷新调用方。
      refresh(refreshOptions = {}) {
        if (!task.active) return Promise.reject(abortError());
        const operation = task.initialized.then(() => {
          assertActive(task);
          if (task.inFlight) return task.inFlight;
          if (!refreshOptions.force && task.record && now() < task.record.nextRunAt) {
            if (hasData(task.record)) { publish(task, true); return; }
            const error = new Error('轮询正在等待重试：' + task.record.nextRunAt);
            error.name = 'RetryPendingError';
            error.nextRunAt = task.record.nextRunAt;
            fail(task, error);
            throw error;
          }
          return run(task, !!refreshOptions.force);
        });
        return Promise.race([operation, stopped]);
      },
      // 旧句柄仅注销自己的实例，重复调用不会停止新注册的同名任务。
      stop() {
        if (!task.active) return;
        task.active = false;
        if (tasks.get(id) === task) tasks.delete(id);
        task.controller?.abort();
        rejectStopped(abortError());
        schedule();
      },
    };
    tasks.set(id, task);
    task.initialized = Promise.resolve().then(() => withLock(task.cacheId, task.controller.signal, async () => {
      // 已开始的原子保存不能撤回；先等待它，避免新实例与旧保存发生倒序。
      await writes.get(task.cacheId)?.catch(() => {});
      assertActive(task);
      let record;
      try { record = restore(await read(task.cacheId)); } catch (error) { fail(task, error); }
      assertActive(task);
      task.record = record;
      if (record && (record.interval !== task.options.interval || record.retryInterval !== task.options.retryInterval)) {
        record.nextRunAt = Object.hasOwn(record, 'failedAt') ? record.failedAt + task.options.retryInterval : record.updatedAt + task.options.interval;
        record.interval = task.options.interval;
        record.retryInterval = task.options.retryInterval;
        try { await persist(task, record); } catch (error) { fail(task, error); }
        assertActive(task);
      }
      publish(task, true);
      task.ready = true;
    }));
    task.initialized.then(() => { if (task.active) wake(); }, () => {});
    schedule();
    return task.handle;
  }

  // 关闭运行环境只释放任务与计时器，持久化缓存继续保留。
  function dispose() {
    disposed = true;
    for (const task of tasks.values()) task.handle.stop();
    if (timer !== null) clearTimer(timer);
    timer = null;
  }
  // 只导出期限和忙碌状态，不暴露响应正文或沙箱 load 回调。
  function describe(id) {
    const task = tasks.get(id); if (!task) return null;
    return { nextRunAt: task.record?.nextRunAt ?? null, interval: task.options.interval, retryInterval: task.options.retryInterval, busy: !task.ready || !!task.inFlight };
  }
  return { register, wake, dispose, describe };
}
