import { expect, it } from 'vitest'
import { createTaskRuntime } from '../native/script-tasks.js'

function setup() {
  const data = new Map<string, unknown>(), receivers = new Set<(m: any) => void>()
  let handler: (msg: any) => unknown
  const storage = { getItem: async (key: string) => structuredClone(data.get(key) ?? null), setItem: async (key: string, value: unknown) => { data.set(key, structuredClone(value)) } }
  const background = createTaskRuntime({ view: 'background', storage, onMessage: (fn: any) => { handler = fn }, broadcast: (msg: any) => { for (const fn of receivers) fn(structuredClone(msg)) }, output: async () => {} })
  const client = () => createTaskRuntime({ view: 'detail', storage, connect: async () => {
    const callbacks = new Set<(m: any) => void>()
    return { state: 'running', postMessage: async (msg: any) => { expect(new TextEncoder().encode(JSON.stringify(msg)).length).toBeLessThan(256 * 1024); return structuredClone(await handler(structuredClone(msg))) }, onMessage: (fn: any) => { receivers.add(fn); callbacks.add(fn) }, close: () => { for (const fn of callbacks) receivers.delete(fn) } }
  } })
  return { background, client, data, message: (msg: any) => handler(msg) }
}

it('通用任务接收文件，在发起界面销毁后继续，重新连接恢复进度及结果', async () => {
  const s = setup(), ui = s.client()
  let finish!: () => void
  const gate = new Promise<void>((resolve) => { finish = resolve })
  s.background.register('convert', async ({ data, files, report }: any) => {
    expect(await files[0].text()).toBe('文'.repeat(100000))
    report({ phase: '转换中', loaded: 1, total: 2 })
    await gate
    return { text: data.prefix + '完成' }
  })
  const id = await ui.submit('convert', { prefix: '转换' }, { label: '测试转换', files: [new File(['文'.repeat(100000)], '输入.txt')] })
  await new Promise((r) => setTimeout(r, 10))
  ui.dispose()
  const reopened = s.client()
  expect((await reopened.list()).find((t: any) => t.id === id)).toMatchObject({ status: 'running', progress: { loaded: 1, total: 2 } })
  finish()
  await new Promise((r) => setTimeout(r, 20))
  expect((await reopened.list()).find((t: any) => t.id === id)).toMatchObject({ status: 'success', result: { text: '转换完成' } })
  s.background.dispose(); reopened.dispose()
})

it('处理器失败和合作取消不会显示成功；未交接完整的文件不能执行', async () => {
  const s = setup(), ui = s.client()
  let executed = false
  s.background.register('incomplete', async () => { executed = true })
  const incomplete = await s.message({ type: 'xtab:task', action: 'begin', taskType: 'incomplete', data: {}, label: '未交接文件', files: [{ name: 'x', size: 10, mime: '' }] })
  await expect(s.message({ type: 'xtab:task', action: 'commit', id: incomplete })).rejects.toThrow('尚未交接完整')
  expect(executed).toBe(false)
  await ui.cancel(incomplete as string)
  s.background.register('fail', async () => { throw Error('转换失败') })
  const failed = await ui.submit('fail', {})
  await new Promise((r) => setTimeout(r, 10))
  expect((await ui.list()).find((t: any) => t.id === failed)).toMatchObject({ status: 'error', error: '转换失败' })
  s.background.register('wait', async ({ signal }: any) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(Error('取消')))))
  const waiting = await ui.submit('wait', {})
  await ui.cancel(waiting)
  await new Promise((r) => setTimeout(r, 10))
  expect((await ui.list()).find((t: any) => t.id === waiting)).toMatchObject({ status: 'cancelled' })
  s.background.dispose(); ui.dispose()
})

it('后台重启保留历史并标记未完成任务，输入文件和业务载荷不进入持久化快照', async () => {
  const s = setup(), ui = s.client()
  s.background.register('hold', async ({ signal }: any) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(Error('停止')))))
  const id = await ui.submit('hold', { privateData: '输入正文' }, { files: [new File(['input'], 'x.txt')] })
  await new Promise((r) => setTimeout(r, 180))
  const saved = s.data.get('__xtab_tasks_v1')
  expect(JSON.stringify(saved)).not.toContain('输入正文')
  expect(JSON.stringify(saved)).not.toContain('x.txt')
  s.background.dispose(); ui.dispose()
  const resumed = createTaskRuntime({ view: 'background', storage: { getItem: async () => saved, setItem: async () => {} }, onMessage: () => {} })
  expect((await resumed.list()).find(t => t.id === id)).toMatchObject({ status: 'error', error: '后台已停止，请重新提交任务' })
  resumed.dispose()
})

it('合法大字段历史按整体字节预算裁剪，列表和后续提交仍可用', async () => {
  const s = setup(), ui = s.client(), type = 'x'.repeat(64)
  s.background.register(type, ({ report }) => { report({ text: 'x'.repeat(501) }); return { text: 'x'.repeat(1013) } })
  for (let n = 0; n < 105; n++) {
    const id = await ui.submit(type, {}, { label: '\ud800'.repeat(80), metadata: { text: 'x'.repeat(501) } })
    for (let attempt = 0; attempt < 20; attempt++) {
      if ((await ui.list()).find(t => t.id === id)?.status === 'success') break
      await new Promise(r => setImmediate(r))
    }
  }
  const list = await ui.list()
  expect(list.length).toBeGreaterThan(1)
  expect(list.length).toBeLessThan(100)
  expect(new TextEncoder().encode(JSON.stringify(list)).length).toBeLessThanOrEqual(240 * 1024)
  expect(list.at(-1)?.status).toBe('success')
  s.background.dispose(); ui.dispose()
})
