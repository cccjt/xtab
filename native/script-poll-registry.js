const localPollClaims = new Map();

// 同源标签页、详情和后台可接入同一逻辑任务，但不能为同一组件占用第二个 key。
// 共享锁随页面销毁自动释放；注册互斥锁只保护检查与占位，不承载业务请求。
export async function claimScriptPoll(owner, key, locks = globalThis.navigator?.locks) {
  if (!locks) {
    const previous = localPollClaims.get(owner);
    if (previous && previous.key !== key) throw Error('每个组件只能注册一个 GM_poll 任务，请先 stop 旧任务');
    const claim = previous || { key, count: 0 };
    claim.count++; localPollClaims.set(owner, claim);
    let active = true;
    return async () => { if (active) { active = false; if (!--claim.count) localPollClaims.delete(owner); } };
  }
  const prefix = 'xtab:poll-owner:' + JSON.stringify(owner) + ':', name = prefix + JSON.stringify(key);
  return locks.request('xtab:poll-register:' + owner, async () => {
    const snapshot = await locks.query();
    if (snapshot.held.some(lock => lock.name.startsWith(prefix) && lock.name !== name))
      throw Error('每个组件只能注册一个 GM_poll 任务，请先 stop 旧任务');
    let accept, reject, release;
    const ready = new Promise((yes, no) => { accept = yes; reject = no; });
    const held = locks.request(name, { mode: 'shared' }, () => new Promise(resolve => {
      release = resolve;
      accept(async () => { release(); await held; });
    }));
    held.catch(reject);
    return ready;
  });
}
