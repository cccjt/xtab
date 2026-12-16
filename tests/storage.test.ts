import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { readStore, writeStore, withStoreLock, watchStore, readRecoveryDocuments } from '../src/storage'

const values = new Map<string, string>()
// 模拟浏览器持久层，使用真实序列化逻辑验证分区及失败保护。
beforeEach(() => {
  values.clear()
  vi.stubGlobal('chrome', undefined)
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  })
})
afterEach(() => vi.unstubAllGlobals())
it('缓存清理仅读取恢复分区，不枚举下载全部业务正文，枚举失败向上传递', async () => {
  const get = vi.fn(async () => ({ 'browserRecovery:1': { snapshot: 1 }, 'legacy:user:1': { snapshot: 2 } }))
  const getKeys = vi.fn(async () => ['session', 'script-schedule:desktop:p:weather', 'browserRecovery:1', 'legacy:user:1'])
  vi.stubGlobal('chrome', { storage: { local: { get, getKeys } } })
  expect(await readRecoveryDocuments()).toEqual([{ snapshot: 1 }, { snapshot: 2 }])
  expect(get).toHaveBeenCalledWith(['browserRecovery:1', 'legacy:user:1'])
  getKeys.mockRejectedValueOnce(Error('storage failed'))
  await expect(readRecoveryDocuments()).rejects.toThrow('storage failed')
})
it('网页同一页面的配置写入成功后立即发通知，写入失败不发通知', async () => {
  const page = new EventTarget(),
    changed = vi.fn()
  vi.stubGlobal('window', page)
  page.addEventListener('xtab:store-changed', changed)
  await writeStore('guest', { version: 1 })
  expect(changed).toHaveBeenCalledOnce()
  vi.stubGlobal('localStorage', {
    setItem: () => {
      throw Error('写入失败')
    },
  })
  await expect(writeStore('guest', { version: 2 })).rejects.toThrow()
  expect(changed).toHaveBeenCalledOnce()
})
it('订阅同页及跨页落盘，释放后不再刷新，无关存储键不通知', async () => {
  const page = new EventTarget(),
    changed = vi.fn()
  vi.stubGlobal('window', page)
  const stop = watchStore(changed)
  await writeStore('guest', { version: 1 })
  expect(changed).toHaveBeenLastCalledWith('guest')
  page.dispatchEvent(Object.assign(new Event('storage'), { key: 'xtab:initConfig' }))
  expect(changed).toHaveBeenLastCalledWith('initConfig')
  page.dispatchEvent(Object.assign(new Event('storage'), { key: 'unrelated' }))
  expect(changed).toHaveBeenCalledTimes(2)
  stop()
  await writeStore('guest', { version: 2 })
  expect(changed).toHaveBeenCalledTimes(2)
})
it('扩展接收后台 local 变化，忽略其他区域并释放监听', () => {
  let listener!: (values: Record<string, unknown>, area: string) => void
  const removeListener = vi.fn(),
    changed = vi.fn()
  vi.stubGlobal('chrome', {
    storage: {
      onChanged: {
        addListener: (fn: typeof listener) => {
          listener = fn
        },
        removeListener,
      },
    },
  })
  const stop = watchStore(changed)
  listener({ guest: {} }, 'local')
  expect(changed).toHaveBeenCalledWith('guest')
  listener({ guest: {} }, 'sync')
  expect(changed).toHaveBeenCalledOnce()
  stop()
  expect(removeListener).toHaveBeenCalledWith(listener)
})
it('网页端访客和不同账号独立持久化，读取值不会污染已保存副本', async () => {
  await writeStore('guest', { width: 900 })
  await writeStore('user:42', { width: 1200 })
  await writeStore('user:84', { width: 1500 })
  const guest = await readStore<{ width: number }>('guest')
  guest!.width = 10
  expect(await readStore('guest')).toEqual({ width: 900 })
  expect(await readStore('user:42')).toEqual({ width: 1200 })
  expect(await readStore('user:84')).toEqual({ width: 1500 })
})
it('扩展设置只写 chrome.storage.local', async () => {
  const local = new Map()
  vi.stubGlobal('chrome', {
    storage: {
      local: {
        get: async (key: string) => ({ [key]: structuredClone(local.get(key)) }),
        set: async (value: object) => Object.entries(value).forEach(([key, item]) => local.set(key, structuredClone(item))),
      },
    },
  })
  await writeStore('user:42', { width: 1000 })
  expect(await readStore('user:42')).toEqual({ width: 1000 })
  expect(values.size).toBe(0)
})
it('存储损坏明确报错并保留原始数据，不恢复默认覆盖', async () => {
  values.set('xtab:guest', 'broken-json')
  await expect(readStore('guest')).rejects.toThrow('本地配置读取失败')
  expect(values.get('xtab:guest')).toBe('broken-json')
})
it('容量不足明确报错，旧配置仍然可读', async () => {
  await writeStore('guest', { width: 900 })
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: () => {
      throw new DOMException('full', 'QuotaExceededError')
    },
  })
  await expect(writeStore('guest', { width: 1200 })).rejects.toThrow('本地存储空间不足')
  expect(await readStore('guest')).toEqual({ width: 900 })
})
it('跨页面的读改写操作使用同一把浏览器锁', async () => {
  let chain = Promise.resolve<unknown>(undefined)
  const names: string[] = []
  vi.stubGlobal('navigator', {
    locks: {
      request: (name: string, operation: () => Promise<unknown>) => {
        names.push(name)
        const result = chain.then(operation)
        chain = result.catch(() => undefined)
        return result
      },
    },
  })
  await writeStore('guest', 0)
  await Promise.all([
    withStoreLock(async () => {
      const n = await readStore<number>('guest')
      await Promise.resolve()
      await writeStore('guest', n! + 1)
    }),
    withStoreLock(async () => {
      const n = await readStore<number>('guest')
      await writeStore('guest', n! + 1)
    }),
  ])
  expect(await readStore('guest')).toBe(2)
  expect(new Set(names).size).toBe(1)
  expect(names.length).toBe(2)
})
