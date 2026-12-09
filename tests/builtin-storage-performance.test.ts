import { expect, it } from 'vitest'
import fs from 'node:fs'
import vm from 'node:vm'

/** 执行真实存储适配器，统计序列化成本与发给宿主的实际快照。 */
function createStorage() {
  const messages: { type: string; value: Record<string, string> }[] = []
  const scope = vm.createContext({
    TextEncoder,
    DOMException,
    window: { fetch: () => {} },
    document: { getElementById: () => ({}) },
    location: { origin: 'https://local.invalid' },
    parent: { postMessage: (value: { type: string; value: Record<string, string> }) => messages.push(value) },
  })
  vm.runInContext(
    'let serializations=0;const stringify=JSON.stringify;JSON.stringify=(...args)=>{serializations++;return stringify(...args);};',
    scope,
  )
  vm.runInContext(fs.readFileSync('native/builtin-runtime.js', 'utf8').split('/** 限定资源')[0], scope)
  return {
    messages,
    run: (source: string) => vm.runInContext(source, scope),
    cost: () => ({ messages: messages.length, serializations: vm.runInContext('serializations', scope) }),
  }
}

it('同值连续写入100次只序列化并通知宿主一次', () => {
  const storage = createStorage()
  storage.run("for(let i=0;i<100;i++)local.setItem('apps','[]')")
  expect(storage.cost()).toEqual({ messages: 1, serializations: 1 })
  expect(storage.messages[0]).toMatchObject({ type: 'xtab-builtin:store', value: { apps: '[]' } })
})

it('删除不存在键与清空空存储不产生序列化或宿主通知', () => {
  const storage = createStorage()
  storage.run("for(let i=0;i<100;i++){local.removeItem('missing');local.clear();}")
  expect(storage.cost()).toEqual({ messages: 0, serializations: 0 })
})

it('有效变更立即发送完整快照，保留键顺序和读取行为', () => {
  const storage = createStorage()
  storage.run("local.setItem('apps','[]')")
  expect(storage.messages.map((message) => message.value)).toEqual([{ apps: '[]' }])
  storage.run("local.setItem('newtab:note','正文');local.setItem('apps','[1]');local.removeItem('newtab:note');local.clear()")
  expect(storage.messages.map((message) => message.value)).toEqual([
    { apps: '[]' },
    { apps: '[]', 'newtab:note': '正文' },
    { apps: '[1]', 'newtab:note': '正文' },
    { apps: '[1]' },
    {},
  ])
  expect(storage.run("[local.length,local.key(0),local.getItem('apps')]")).toEqual([0, null, null])
})

it('同值判断保留字符串转换，非法键不转换值也不写入', () => {
  const storage = createStorage()
  storage.run(
    "let conversions=0;local.setItem('apps',1);local.setItem({toString:()=> 'apps'},{toString:()=>{conversions++;return '1';}});local.setItem('unrelated',{toString:()=>{throw Error('不应转换');}})",
  )
  expect(storage.run("[conversions,local.getItem('apps'),local.getItem('unrelated')]")).toEqual([1, '1', null])
  expect(storage.cost()).toEqual({ messages: 1, serializations: 1 })
  expect(() => storage.run("local.setItem('apps',{toString:()=>{throw Error('转换失败');}})")).toThrow('转换失败')
  expect(storage.run("local.getItem('apps')")).toBe('1')
  expect(storage.cost()).toEqual({ messages: 1, serializations: 1 })
})

it('1MiB配额按UTF-8计算，失败写入保留原值和已有其他键', () => {
  const storage = createStorage()
  storage.run("local.setItem('apps','x'.repeat(1048565))")
  expect(storage.messages).toHaveLength(1)
  expect(() => storage.run("local.setItem('apps','x'.repeat(1048566))")).toThrow(expect.objectContaining({ name: 'QuotaExceededError' }))
  expect(storage.run("local.getItem('apps').length")).toBe(1048565)
  expect(() => storage.run("local.setItem('newtab:note','正文')")).toThrow(expect.objectContaining({ name: 'QuotaExceededError' }))
  expect(storage.run("[local.length,local.getItem('newtab:note')]")).toEqual([1, null])
  expect(storage.messages).toHaveLength(1)
  storage.run("local.setItem('apps','[]')")
  expect(() => storage.run("local.setItem('newtab:note','中'.repeat(360000))")).toThrow(
    expect.objectContaining({ name: 'QuotaExceededError' }),
  )
  expect(storage.run("local.getItem('apps')")).toBe('[]')
  expect(storage.messages).toHaveLength(2)
})
