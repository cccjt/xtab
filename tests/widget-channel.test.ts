import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { expect, it } from 'vitest'
// 执行真实宿主消息入口，校验身份代次被完整送回原版桥接页。
const source = readFileSync('src/App.vue', 'utf8')
const receiveCode = ts.transpileModule(source.slice(source.indexOf('function receive('), source.indexOf('/** 账号操作返回')), {
  compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText
it('自有服务的成功和失败响应都携带当前桌面代次', async () => {
  for (const fail of [false, true]) {
    const messages: any[] = [],
      child = {},
      ctx = vm.createContext({
        frame: { value: { contentWindow: child } },
        location: { origin: 'http://localhost' },
        revision: 7,
        state: { value: { key: 'guest' } },
        requestWidget: async () => {
          if (fail) throw Error('服务未连接')
          return { status: 'ok' }
        },
        send: (m: any) => messages.push(m),
      })
    vm.runInContext(receiveCode, ctx)
    ctx.receive({
      source: child,
      origin: 'http://localhost',
      data: { type: 'xtab:service', instance: 7, id: 'r1', service: 'monitor', params: {} },
    })
    for (let i = 0; i < 5; i++) await Promise.resolve()
    expect(messages).toHaveLength(1)
    expect(messages[0]).toMatchObject({ type: 'xtab:serviceResult', instance: 7, id: 'r1' })
    expect(fail ? messages[0].error : messages[0].value.status).toBe(fail ? '服务未连接' : 'ok')
  }
})
it('账号切换后丢弃在途服务结果，旧窗口不收到旧账号数据', async () => {
  const messages: any[] = [],
    child = {}
  let resolve!: Function
  const pending = new Promise((r) => (resolve = r))
  const ctx = vm.createContext({
    frame: { value: { contentWindow: child } },
    location: { origin: 'http://localhost' },
    revision: 3,
    state: { value: { key: 'user:1' } },
    requestWidget: () => pending,
    send: (m: any) => messages.push(m),
  })
  vm.runInContext(receiveCode, ctx)
  ctx.receive({ source: child, origin: 'http://localhost', data: { type: 'xtab:service', instance: 3, id: 'r1', service: 'monitor' } })
  ctx.revision = 4
  resolve({ status: 'ok', data: 'old' })
  for (let i = 0; i < 5; i++) await Promise.resolve()
  expect(messages).toEqual([])
})
