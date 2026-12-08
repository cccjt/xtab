import { createUpdateStore, indexedTransactions } from '../../src/component-updates/store'
import { createUpdateManager } from '../../src/component-updates/manager'
import type { SignedIndex } from '../../src/component-updates/types'

const run = new URL(location.href).searchParams.get('run') ?? 'manual'
if (!/^[a-zA-Z0-9-]{1,64}$/.test(run)) throw new Error('无效测试编号')
const owner = crypto.randomUUID()
let now = 1000000
const store = createUpdateStore(indexedTransactions('xtab-update-browser-test-' + run), () => now)
const channel = new BroadcastChannel('xtab-update-browser-test-' + run)
const output = document.querySelector('#output')!
const results = new Map<string, boolean>()
/** 验收结果只写入页面，便于通过真实浏览器 UI 核对。 */
function show(value: unknown) {
  output.textContent = JSON.stringify(value, null, 2)
}
/** 两个独立标签页同时进入真实 readwrite 事务，赢家保留租约用于恢复验证。 */
async function compete() {
  const acquired = await store.acquireUpdateLease(owner, now)
  if (acquired) {
    const state = await store.readUpdateState()
    await store.commitUpdateResult(owner, state.revision, { nextCheckAt: 22600000, etag: 'browser-verified' })
  }
  report(owner, acquired)
  channel.postMessage({ type: 'result', owner, acquired })
}
/** 从跨页面通知汇总结果，不把两个内存实例伪装成浏览器并发。 */
function report(id: string, acquired: boolean) {
  results.set(id, acquired)
  const winners = [...results.values()].filter(Boolean).length
  show({ test: 'native IndexedDB cross-tab race', participants: results.size, winners, pass: results.size === 2 && winners === 1 })
}
channel.onmessage = (event) => {
  if (event.data.type === 'start') void compete().catch((error) => show(String(error)))
  if (event.data.type === 'result') report(event.data.owner, event.data.acquired)
}
/** 捕获失败显示到可读状态，不隐藏未处理的异步异常。 */
function button(id: string, operation: () => Promise<void>) {
  document.querySelector('#' + id)!.addEventListener('click', () => {
    void operation().catch((error) => show({ error: String(error) }))
  })
}
button('race', async () => {
  channel.postMessage({ type: 'start' })
  await compete()
})
button('read', async () => {
  const state = await store.readUpdateState()
  show({ test: 'reload persistence', pass: state.etag === 'browser-verified' && state.nextCheckAt === 22600000, state })
})
button('recover', async () => {
  const before = await store.readUpdateState()
  now += 60000
  const acquired = await store.acquireUpdateLease('recovered', now)
  const stale = await store.commitUpdateResult(before.lease?.owner ?? '', before.revision, { etag: 'stale' })
  const after = await store.readUpdateState()
  show({
    test: 'terminated owner recovery',
    pass: acquired && !stale && after.etag === 'browser-verified',
    acquired,
    staleCommitAccepted: stale,
  })
})
button('signed', async () => {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const key = { keyId: 'browser-ephemeral', jwk: await crypto.subtle.exportKey('jwk', pair.publicKey) }
  const hash = 'a'.repeat(64)
  const index = {
    schema: 1,
    channel: 'stable',
    revision: 1,
    publishedAt: '2026-12-08T00:00:00Z',
    components: [
      {
        id: 'weather',
        version: '2.0.0',
        sha256: hash,
        descriptorUrl: `https://xtab.ycwlsoft.com/component-assets/v1/${hash}/descriptor.json`,
        minSdk: 1,
        maxSdk: 1,
        dependencies: {},
      },
    ],
  }
  const payload = new TextEncoder().encode(JSON.stringify(index))
  const encode = (bytes: Uint8Array) =>
    btoa(String.fromCharCode(...bytes))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '')
  const envelope: SignedIndex = {
    keyId: key.keyId,
    algorithm: 'ECDSA-P256-SHA256',
    payload: encode(payload),
    signature: encode(new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, payload))),
  }
  const testStore = createUpdateStore(indexedTransactions('xtab-update-browser-signature-' + run + '-' + owner), () => now)
  let requests = 0
  let online = true
  const manager = createUpdateManager({
    store: testStore,
    keys: [key],
    url: 'https://xtab.ycwlsoft.com/component-updates/v1/stable/index.json',
    hostSdk: 1,
    now: () => now,
    random: () => 0.5,
    online: () => online,
    fetch: async () => {
      requests++
      return requests === 1 ? new Response(JSON.stringify(envelope), { headers: { ETag: 'browser' } }) : new Response(null, { status: 304 })
    },
  })
  const installed = [{ id: 'weather', version: '1.0.0' }]
  const first = await manager.checkUpdates('manual', installed)
  online = false
  const offline = await manager.checkUpdates('manual', installed)
  const offlineRequests = requests
  online = true
  now += 60000
  const cached = await manager.checkUpdates('manual', installed)
  show({
    test: 'native WebCrypto + IndexedDB; fixture transport',
    pass:
      first.status === 'available' &&
      offline.status === 'offline' &&
      offline.candidates.length === 1 &&
      offlineRequests === 1 &&
      cached.status === 'available' &&
      requests === 2,
    first,
    offline,
    cached,
    requests,
  })
})
show({ ready: true, run, owner })
