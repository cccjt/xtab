import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { expect, it, vi } from 'vitest'

// 运行实际宿主服务函数，验证默认桌面的直连服务及代次隔离。
const source = readFileSync('src/App.vue', 'utf8')
const serviceCode = ts.transpileModule(source.slice(source.indexOf('async function desktopService('), source.indexOf('/** 插件包运行')), {
  compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText

it('直连服务只使用当前账号分区，正常返回结果并透传失败', async () => {
  for (const fail of [false, true]) {
    const requestWidget = vi.fn(async () => {
      if (fail) throw Error('服务未连接')
      return { status: 'ok' }
    })
    const ctx = vm.createContext({ revision: 7, state: { value: { key: 'guest' } }, requestWidget })
    vm.runInContext(serviceCode, ctx)
    const result = ctx.desktopService('monitor', { id: 'test' })
    if (fail) await expect(result).rejects.toThrow('服务未连接')
    else await expect(result).resolves.toEqual({ status: 'ok' })
    expect(requestWidget).toHaveBeenCalledWith({ type: 'widgetService', key: 'guest', service: 'monitor', params: { id: 'test' } })
  }
})

it('账号切换后拒绝在途服务结果，旧桌面不能消费旧账号数据', async () => {
  let resolve!: (value: unknown) => void
  const pending = new Promise((r) => {
    resolve = r
  })
  const ctx = vm.createContext({ revision: 3, state: { value: { key: 'user:1' } }, requestWidget: () => pending })
  vm.runInContext(serviceCode, ctx)
  const result = ctx.desktopService('monitor')
  ctx.revision = 4
  ctx.state.value = { key: 'user:2' }
  resolve({ status: 'ok', data: 'old' })
  await expect(result).rejects.toThrow('桌面已切换')
})
