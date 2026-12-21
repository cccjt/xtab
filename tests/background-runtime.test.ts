import { afterEach, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import vm from 'node:vm'
import { createBackgroundRuntime, type BackgroundRuntimeChrome, type RuntimePortLike } from '../src/background-runtime'
import { BACKGROUND_HOST_PORT, BACKGROUND_RUNTIME_MESSAGE } from '../src/background-runtime-shared'

const { drafts } = vi.hoisted(() => ({ drafts: new Map<string, any>() }))
vi.mock('../src/script-draft-store', () => ({ readScriptDraft: vi.fn(async (id: string) => drafts.get(id) || null) }))

const SENDER = { id: 'ext-id', url: 'chrome-extension://ext-id/newtab.html' }
const SOURCE = `// ==UserScript==
// @name 听歌
// @description 后台测试组件
// @background
// @backgroundAutoStart true
// ==/UserScript==
root.textContent='ok';`

function port(name: string, onPost?: (message: any) => void) {
  const messageListeners: Array<(message: any) => void> = []
  const disconnectListeners: Array<() => void> = []
  const sent: any[] = []
  const instance = {
    name,
    sent,
    connected: true,
    postMessage(message: any) {
      sent.push(message)
      if (onPost) queueMicrotask(() => onPost(message))
    },
    disconnect() {
      if (!instance.connected) return
      instance.connected = false
      for (const listener of disconnectListeners) listener()
    },
    onMessage: { addListener: (listener: (message: any) => void) => messageListeners.push(listener) },
    onDisconnect: { addListener: (listener: () => void) => disconnectListeners.push(listener) },
    emit(message: any) {
      for (const listener of [...messageListeners]) listener(message)
    },
    closeFromOtherSide() {
      instance.connected = false
      for (const listener of [...disconnectListeners]) listener()
    },
  }
  return instance
}

function fakeDesktop(items: Array<{ id: string; source: string; autoStart?: boolean; enabled?: boolean }>) {
  drafts.clear()
  for (const item of items) drafts.set(item.id, { id: item.id, source: item.source, version: '1.0.0' })
  return {
    navConfig: [
      {
        id: 'group',
        children: items.map((item) => ({
          id: item.id,
          component: 'xtabScript',
          name: item.id,
          config: { scriptUid: item.id, localDraft: true, scriptEnabled: item.enabled !== false },
        })),
      },
    ],
  } as never
}

function setup(initialItems = [{ id: 'music', source: SOURCE }]) {
  let items = initialItems
  const storage = new Map<string, unknown>()
  const created: any[] = []
  let offscreenOpen = false
  let host: ReturnType<typeof port> | null = null
  const contexts = new Map<string, { state: string; startedAt: number; digest: string }>()
  const requests: any[] = []
  const chromeApi: BackgroundRuntimeChrome = {
    runtime: {
      id: 'ext-id',
      getURL: (path: string) => 'chrome-extension://ext-id/' + path,
      sendMessage: vi.fn(),
      getContexts: async () => (offscreenOpen ? [{ contextType: 'OFFSCREEN_DOCUMENT' }] : []),
    },
    offscreen: {
      createDocument: async (params) => {
        created.push(params)
        offscreenOpen = true
        // offscreen 文档加载后立即连接宿主端口并响应协调者请求。
        queueMicrotask(() => connectHost())
      },
      closeDocument: async () => {
        offscreenOpen = false
        const current = host
        host = null
        current?.closeFromOtherSide()
      },
    },
    storage: { onChanged: { addListener: vi.fn() } },
  }
  function respond(message: any) {
    if (message.kind !== 'request') return
    requests.push(message)
    const reply = (data?: unknown) => host?.emit({ kind: 'response', requestId: message.requestId, ok: true, data })
    queueMicrotask(() => {
      if (message.action === 'start') {
        const descriptor = message.descriptor
        contexts.set(descriptor.itemId, {
          state: 'starting',
          startedAt: 1000,
          digest: descriptor.digest,
        })
        reply({ itemId: descriptor.itemId, state: 'starting', startedAt: 1000, error: '', digest: descriptor.digest })
        return
      }
      if (message.action === 'stop') {
        contexts.delete(message.itemId)
        reply({ itemId: message.itemId, state: 'stopped', startedAt: 0, error: '', digest: '' })
        return
      }
      if (message.action === 'inspect') {
        reply(
          [...contexts.entries()].map(([itemId, state]) => ({
            itemId,
            state: state.state,
            startedAt: state.startedAt,
            error: '',
            digest: state.digest,
          })),
        )
        return
      }
      reply(true)
    })
  }
  function connectHost() {
    if (host) return host
    host = port(BACKGROUND_HOST_PORT, respond)
    runtime.handleHostPort(host as unknown as RuntimePortLike)
    host.emit({
      kind: 'hello',
      items: [...contexts.entries()].map(([itemId, state]) => ({
        itemId,
        state: state.state,
        startedAt: state.startedAt,
        error: '',
        digest: state.digest,
      })),
    })
    return host
  }
  const runtime = createBackgroundRuntime({
    chromeApi,
    loadDesktop: async () => fakeDesktop(items),
    storage: {
      read: async <T,>(key: string) => storage.get(key) as T | undefined,
      write: async (key: string, value: unknown) => {
        storage.set(key, value)
      },
    },
  })
  const message = (payload: Record<string, unknown>) =>
    runtime.handleMessage({ type: BACKGROUND_RUNTIME_MESSAGE, ...payload } as never, SENDER)
  return {
    runtime,
    storage,
    created,
    contexts,
    requests,
    message,
    connectHost,
    setItems: (next: Array<{ id: string; source: string; autoStart?: boolean; enabled?: boolean }>) => {
      items = next
    },
    getHost: () => host,
    isOffscreenOpen: () => offscreenOpen,
  }
}

afterEach(() => {
  vi.useRealTimers()
})

it('元数据支持 @background 与 @backgroundAutoStart 声明并校验非法写法', () => {
  const ctx: any = {}
  vm.runInNewContext(fs.readFileSync('native/script-model.js', 'utf8').replace(/export /g, ''), ctx)
  const meta = ctx.scriptMetadata(SOURCE)
  expect(meta.background).toBe(true)
  expect(meta.backgroundAutoStart).toBe(true)
  expect(ctx.scriptMetadata(SOURCE.replace('// @backgroundAutoStart true\n', '')).backgroundAutoStart).toBeUndefined()
  expect(() => ctx.scriptMetadata(SOURCE.replace('// @background', '// @background background.js'))).toThrow('@background')
  expect(() => ctx.scriptMetadata(SOURCE.replace('// @background\n', ''))).toThrow('@backgroundAutoStart')
  expect(() => ctx.scriptMetadata(SOURCE.replace('@backgroundAutoStart true', '@backgroundAutoStart yes'))).toThrow(
    '@backgroundAutoStart',
  )
})

it('未声明后台的组件拒绝连接，声明组件可启动、收发消息并在停止后清理', async () => {
  const plain = SOURCE.replace('// @background\n', '').replace('// @backgroundAutoStart true\n', '')
  const s = setup([{ id: 'plain', source: plain }])
  await expect(s.message({ action: 'ensure', itemId: 'plain', start: true })).rejects.toThrow('未声明 @background')

  const s2 = setup()
  const list = (await s2.message({ action: 'list' })) as any
  expect(list.supported).toBe(true)
  expect(list.limit).toBe(4)
  expect(list.items).toEqual([
    expect.objectContaining({
      itemId: 'music',
      name: '听歌',
      state: 'stopped',
      declaredAutoStart: true,
      autoStartEnabled: false,
    }),
  ])

  const started = (await s2.message({ action: 'ensure', itemId: 'music', start: true })) as any
  expect(started.state).toBe('starting')
  expect(s2.created[0]).toMatchObject({ url: 'offscreen.html', reasons: ['IFRAME_SCRIPTING'] })
  expect(s2.requests.some((request) => request.action === 'start')).toBe(true)

  const client = port('xtab-background-client:music')
  s2.runtime.handleClientPort(client as unknown as RuntimePortLike)
  expect(client.sent.some((msg) => msg.kind === 'state' && msg.state === 'starting')).toBe(true)

  // 宿主推送运行状态后广播给所有已连接界面端口。
  s2.getHost()?.emit({
    kind: 'state',
    itemId: 'music',
    state: 'running',
    startedAt: 1000,
    error: '',
    digest: (started as any).digest,
  })
  expect(client.sent.some((msg) => msg.kind === 'state' && msg.state === 'running')).toBe(true)

  // 界面端口发送消息经宿主转交后台，并把后台回复回传。
  client.emit({ kind: 'post', requestId: 'p1', data: { type: 'play' } })
  await new Promise((resolve) => setTimeout(resolve, 0))
  const deliver = s2.requests.find((request) => request.action === 'deliver')
  expect(deliver).toMatchObject({ itemId: 'music', uiRequestId: 'p1', data: { type: 'play' } })
  s2.getHost()?.emit({
    kind: 'reply',
    clientId: deliver.clientId,
    requestId: 'p1',
    value: { ok: true },
  })
  expect(client.sent.at(-1)).toEqual({ kind: 'reply', requestId: 'p1', value: { ok: true } })

  // 广播只投递给同一组件的界面端口。
  const other = port('xtab-background-client:other')
  s2.runtime.handleClientPort(other as unknown as RuntimePortLike)
  const before = other.sent.length
  s2.getHost()?.emit({ kind: 'broadcast', itemId: 'music', data: { title: 'song' } })
  expect(client.sent.at(-1)).toEqual({ kind: 'broadcast', data: { title: 'song' } })
  expect(other.sent.length).toBe(before)

  // 超限消息在协调者层直接拒绝。
  client.emit({ kind: 'post', requestId: 'p2', data: 'x'.repeat(300 * 1024) })
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(client.sent.at(-1)).toMatchObject({ kind: 'reply', requestId: 'p2' })
  expect(client.sent.at(-1).error).toContain('256 KB')

  const stopped = (await s2.message({ action: 'stop', itemId: 'music' })) as any
  expect(stopped.state).toBe('stopped')
  expect(s2.contexts.has('music')).toBe(false)
  expect(client.sent.at(-1)).toMatchObject({ kind: 'state', state: 'stopped' })
})

it('自动启动需要组件声明且用户显式开启，启动时按开关恢复', async () => {
  const s = setup()
  await expect(s.message({ action: 'setAutoStart', itemId: 'music', enabled: true })).resolves.toEqual({
    itemId: 'music',
    autoStartEnabled: true,
  })
  expect(await s.storage.get('backgroundRuntimeSettings')).toEqual({ music: { autoStart: true } })

  // 新 SW 会话按同一存储恢复自动启动项。
  const restored = setup()
  restored.storage.set('backgroundRuntimeSettings', { music: { autoStart: true } })
  await restored.runtime.reconcile({ autoStart: true })
  expect(restored.contexts.get('music')?.state).toBe('starting')
  expect(restored.created).toHaveLength(1)

  // 用户未开启时不会自动恢复。
  const off = setup()
  await off.runtime.reconcile({ autoStart: true })
  expect(off.created).toHaveLength(0)

  // 声明了 @background 但未声明自动启动时不能开启。
  const noAuto = SOURCE.replace('// @backgroundAutoStart true\n', '')
  const s3 = setup([{ id: 'music', source: noAuto }])
  await expect(s3.message({ action: 'setAutoStart', itemId: 'music', enabled: true })).rejects.toThrow(
    '@backgroundAutoStart',
  )
})

it('并发上限为 4 个，移除桌面组件与源码变化会停止或重启后台', async () => {
  const items = Array.from({ length: 5 }, (_, index) => ({
    id: 'c' + index,
    source: SOURCE.replace('听歌', '组件' + index),
  }))
  const s = setup(items)
  for (let index = 0; index < 4; index += 1) {
    const result = (await s.message({ action: 'ensure', itemId: 'c' + index, start: true })) as any
    expect(result.state).toBe('starting')
  }
  await expect(s.message({ action: 'ensure', itemId: 'c4', start: true })).rejects.toThrow('上限')

  // 移除桌面组件后对账停止仍在运行的后台。
  const removal = setup()
  await removal.message({ action: 'ensure', itemId: 'music', start: true })
  removal.setItems([])
  await removal.runtime.reconcile({ autoStart: false })
  expect(removal.contexts.has('music')).toBe(false)
  expect(removal.requests.filter((request) => request.action === 'stop')).toHaveLength(1)
  expect(removal.isOffscreenOpen()).toBe(false)
  expect((await removal.message({ action: 'state', itemId: 'music' }))).toMatchObject({ state: 'stopped' })

  // 源码变化后对账先停止旧后台，再按新摘要重新启动。
  const updated = setup()
  await updated.message({ action: 'ensure', itemId: 'music', start: true })
  updated.setItems([{ id: 'music', source: SOURCE + '\nroot.textContent="v2";' }])
  await updated.runtime.reconcile({ autoStart: false })
  const startRequests = updated.requests.filter((request) => request.action === 'start')
  expect(startRequests).toHaveLength(2)
  expect(startRequests[0].descriptor.digest).not.toBe(startRequests[1].descriptor.digest)
  expect(updated.contexts.get('music')?.state).toBe('starting')
})

it('SW 重建后宿主重连上报运行中组件并恢复状态', async () => {
  const s = setup()
  await s.message({ action: 'ensure', itemId: 'music', start: true })
  const client = port('xtab-background-client:music')
  s.runtime.handleClientPort(client as unknown as RuntimePortLike)
  // 宿主断开时运行中状态回落为已停止，并通知界面端口。
  s.getHost()?.closeFromOtherSide()
  expect(client.sent.at(-1)).toMatchObject({ kind: 'state', state: 'stopped' })
  // 新宿主端口连接并上报在跑组件后恢复运行中状态。
  const reconnected = port(BACKGROUND_HOST_PORT)
  s.runtime.handleHostPort(reconnected as unknown as RuntimePortLike)
  reconnected.emit({
    kind: 'hello',
    items: [{ itemId: 'music', state: 'running', startedAt: 2000, error: '', digest: 'd' }],
  })
  const state = (await s.message({ action: 'state', itemId: 'music' })) as any
  expect(state).toMatchObject({ itemId: 'music', state: 'running', startedAt: 2000 })
  expect(client.sent.at(-1)).toMatchObject({ kind: 'state', state: 'running', startedAt: 2000 })
})
