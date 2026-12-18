import { expect, it, vi } from 'vitest'
import { createRemoteMediaResolver, remoteMediaIdentity, type RemoteMediaRecord, type RemoteMediaStore } from '../src/remote-media-cache'

it('显式落盘确认不把内存回退当作持久成功，并保持账号隔离', async () => {
  const f = fixture(),
    url = 'https://p3.douyinpic.com/selected'
  f.store.write = vi.fn().mockRejectedValue(Error('quota'))
  expect(await f.resolve(url, 'guest')).toMatch(/^blob:/)
  expect(await f.resolve.persisted(url, 'guest')).toBe(false)
  f.records.clear()
  const successful = fixture()
  await successful.resolve(url, 'guest')
  expect(await successful.resolve.persisted(url, 'guest')).toBe(true)
  expect(await successful.resolve.persisted(url, 'other')).toBe(false)
})

it('损坏旧文件不能在重新下载落盘失败后冒充持久缓存', async () => {
  const f = fixture(),
    url = 'https://p3.douyinpic.com/selected'
  await f.resolve(url, 'guest')
  const key = remoteMediaIdentity(url, 'guest')
  f.records.set(key, { ...f.records.get(key)!, blob: new Blob(['bad'], { type: 'image/png' }) })
  f.store.write = vi.fn().mockRejectedValue(Error('quota'))
  const next = createRemoteMediaResolver(f.deps)
  expect(await next(url, 'guest')).toMatch(/^blob:/)
  expect(f.fetcher).toHaveBeenCalledTimes(2)
  expect(await next.persisted(url, 'guest')).toBe(false)
})

it('已有旧文件更新失败后，新 config 签名也能恢复下载，离线旧文件仍即时可读', async () => {
  const fixtureData = fixture()
  const source = 'https://api.ycwlsoft.com/xtab/wallpapers/official/media/' + 'a'.repeat(32)
  let access = source + '?e=1&f=old&s=old'
  const resolve = createRemoteMediaResolver({ ...fixtureData.deps, accessUrl: async () => access })
  await resolve(source, 'guest')
  fixtureData.version('version2')
  fixtureData.fetcher.mockResolvedValueOnce(new Response(null, { status: 403 }))
  expect(await resolve(source, 'guest')).toMatch(/^blob:/)
  await vi.waitFor(() => expect([...fixtureData.records.values()][0]!.failures).toBe(1))
  access = source + '?e=9999999999&f=new&s=new'
  expect(await resolve(source, 'guest')).toMatch(/^blob:/)
  await vi.waitFor(() => expect([...fixtureData.records.values()][0]!.revision).toBe('version2'))
  expect(fixtureData.fetcher.mock.calls[2]![0]).toBe(access)
})

it('统一配置新签名立即恢复旧失败退避，相同失败凭证不重复请求，缓存命中不取凭证', async () => {
  const fixtureData = fixture()
  const source = 'https://api.ycwlsoft.com/xtab/wallpapers/official/media/' + 'a'.repeat(32)
  let signed = source + '?e=1&f=old&s=old'
  const accessUrl = vi.fn(async () => signed)
  const resolve = createRemoteMediaResolver({ ...fixtureData.deps, accessUrl })
  fixtureData.fetcher.mockResolvedValueOnce(new Response(null, { status: 403 }))
  await expect(resolve(source, 'guest')).rejects.toThrow()
  await expect(resolve(source, 'guest')).rejects.toThrow()
  expect(fixtureData.fetcher).toHaveBeenCalledTimes(1)
  signed = source + '?e=9999999999&f=new&s=new'
  expect(await resolve(source, 'guest')).toMatch(/^blob:/)
  expect(fixtureData.fetcher.mock.calls[1]![0]).toBe(signed)
  accessUrl.mockClear()
  expect(await resolve(source, 'guest', true)).toMatch(/^blob:/)
  expect(accessUrl).not.toHaveBeenCalled()
  expect(fixtureData.fetcher).toHaveBeenCalledTimes(2)
})

/** 内存事务替身只替换磁盘，真实 Response 流和 Blob 仍通过生产解析。 */
function fixture() {
  const records = new Map<string, RemoteMediaRecord>()
  const store: RemoteMediaStore = {
    async read(key) {
      return records.get(key)
    },
    async write(record) {
      records.set(record.key, record)
    },
    async touch() {},
  }
  const fetcher = vi.fn<typeof fetch>(async () => new Response(new Blob(['one'], { type: 'image/png' }), { headers: { ETag: 'v1' } }))
  let now = 100000,
    revision = 'version1'
  const deps = { store, fetch: fetcher, now: () => now, revision: () => revision, objectUrl: (blob: Blob) => `blob:${blob.size}:${now}` }
  return {
    records,
    store,
    fetcher,
    deps,
    resolve: createRemoteMediaResolver(deps),
    version: (value: string) => {
      revision = value
    },
    advance: () => {
      now += 6 * 3600000 + 1
    },
  }
}

it('同一缓存视频的并发消费者只读取并校验一份完整文件', async () => {
  const f = fixture()
  const source = 'https://example.com/video.mp4'
  await f.resolve(source)
  const record = f.records.get(remoteMediaIdentity(source))!
  const buffers = vi.spyOn(record.blob!, 'arrayBuffer')
  const reads = vi.spyOn(f.store, 'read')
  const next = createRemoteMediaResolver(f.deps)
  const results = await Promise.all(Array.from({ length: 8 }, () => next(source, undefined, true)))
  expect(new Set(results).size).toBe(1)
  expect(reads).toHaveBeenCalledTimes(1)
  expect(buffers).toHaveBeenCalledTimes(1)
  buffers.mockRestore()
})

it('304 只更新版本标记，不为相同媒体重复分配对象地址', async () => {
  const f = fixture()
  const source = 'https://example.com/video.mp4'
  const first = await f.resolve(source)
  f.advance()
  f.version('version2')
  f.fetcher.mockResolvedValueOnce(new Response(null, { status: 304 }))
  await f.resolve(source)
  await vi.waitFor(() => expect(f.records.get(remoteMediaIdentity(source))?.revision).toBe('version2'))
  expect(await f.resolve(source)).toBe(first)
})

it('首次成功必须落盘，新页面立即复用而不下载，多资源独立保存', async () => {
  const f = fixture()
  await f.resolve('https://example.com/a.png')
  await f.resolve('https://example.com/b.png')
  const next = createRemoteMediaResolver(f.deps)
  expect(await next('https://example.com/a.png')).toMatch(/^blob:/)
  expect(f.fetcher).toHaveBeenCalledTimes(2)
  expect(f.records.size).toBe(2)
})

it('壁纸只读模式立即返回缓存，版本变化和缺失都不等待版本恢复或触发下载', async () => {
  const f = fixture()
  const url = 'https://example.com/wall.png'
  await f.resolve(url, 'account:1')
  f.fetcher.mockClear()
  f.version('version2')
  const ready = vi.fn(() => new Promise<void>(() => {}))
  const next = createRemoteMediaResolver({ ...f.deps, ready })
  expect(await next(url, 'account:1', true)).toMatch(/^blob:/)
  expect(await next(url, 'account:2', true)).toBe('')
  expect(await next('https://example.com/missing.png', 'account:1', true)).toBe('')
  expect(f.fetcher).not.toHaveBeenCalled()
  expect(ready).not.toHaveBeenCalled()
})

it('冷缓存续期的官方别名跨页恢复，旧快照地址只读命中新版本且账号隔离', async () => {
  const f = fixture()
  const original = 'https://api.ycwlsoft.com/xtab/wallpapers/official/media/' + 'a'.repeat(32) + '?v=old&e=1'
  const target = original.replace('v=old&e=1', 'v=new&e=9999999999')
  await f.resolve(target, 'account:1')
  await f.resolve.alias(original, target, 'account:1')
  const next = createRemoteMediaResolver(f.deps)
  expect(await next(original, 'account:1', true)).toMatch(/^blob:/)
  expect(await next(original, 'account:2', true)).toBe('')
  expect(f.fetcher).toHaveBeenCalledTimes(1)
  const unrelated = original.replace('a'.repeat(32), 'b'.repeat(32))
  await next.alias(unrelated, target, 'account:1')
  expect(await next(unrelated, 'account:1', true)).toBe('')
})

it('接口版本标记变化后立即返回旧素材，后台条件 GET 的 304 保留二进制并确认版本', async () => {
  const f = fixture(),
    url = 'https://example.com/a.png'
  await f.resolve(url)
  const blob = [...f.records.values()][0]!.blob
  f.advance()
  f.version('version2')
  f.fetcher.mockResolvedValueOnce(new Response(null, { status: 304 }))
  expect(await f.resolve(url)).toMatch(/^blob:/)
  await vi.waitFor(() => expect(f.fetcher).toHaveBeenCalledTimes(2))
  await vi.waitFor(() => expect([...f.records.values()][0]!.checkedAt).toBe(f.deps.now()))
  expect([...f.records.values()][0]!.blob).toBe(blob)
  expect([...f.records.values()][0]!.revision).toBe('version2')
  expect(new Headers(f.fetcher.mock.calls[1]![1]?.headers).get('If-None-Match')).toBe('v1')
  expect(f.fetcher.mock.calls[1]![1]?.cache).toBe('no-cache')
})

it('云端更新覆盖持久文件，离线失败保留旧内容且跨页退避', async () => {
  const f = fixture(),
    url = 'https://example.com/a.png'
  await f.resolve(url)
  f.advance()
  f.version('version2')
  f.fetcher.mockResolvedValueOnce(new Response(new Blob(['two-updated'], { type: 'image/png' })))
  await f.resolve(url)
  await vi.waitFor(async () => expect(await [...f.records.values()][0]!.blob!.text()).toBe('two-updated'))
  f.advance()
  f.version('version3')
  f.fetcher.mockRejectedValue(new Error('offline'))
  await f.resolve(url)
  await vi.waitFor(() => expect([...f.records.values()][0]!.failures).toBe(1))
  const next = createRemoteMediaResolver(f.deps)
  expect(await next(url)).toMatch(/^blob:/)
  expect(f.fetcher).toHaveBeenCalledTimes(3)
  expect([...f.records.values()][0]!.revision).toBe('version2')
})

it('首次离线抛出；落盘失败本次显示但不伪造持久记录', async () => {
  const f = fixture()
  f.fetcher.mockRejectedValueOnce(new Error('offline'))
  await expect(f.resolve('https://example.com/a.png')).rejects.toThrow('offline')
  await expect(createRemoteMediaResolver(f.deps)('https://example.com/a.png')).rejects.toThrow('稍后重试')
  expect(f.fetcher).toHaveBeenCalledTimes(1)
  f.store.write = async () => {
    throw Error('quota')
  }
  expect(await f.resolve('https://example.com/b.png')).toMatch(/^blob:/)
  expect(f.records.has(remoteMediaIdentity('https://example.com/b.png'))).toBe(false)
})

it.each(['text/html', 'application/javascript'])('拒绝可执行内容 %s', async (mime) => {
  const f = fixture()
  f.fetcher.mockResolvedValueOnce(new Response('<script>bad()</script>', { headers: { 'content-type': mime } }))
  await expect(f.resolve('https://example.com/a')).rejects.toThrow('类型')
  expect([...f.records.values()][0]?.blob).toBeUndefined()
})

it('明确SVG图片类型可缓存为Blob，未发生版本通知时跨年也不检查网络', async () => {
  const f = fixture(),
    url = 'https://example.com/icon.svg'
  f.fetcher.mockResolvedValueOnce(
    new Response('<svg xmlns="http://www.w3.org/2000/svg"/>', { headers: { 'content-type': 'image/svg+xml' } }),
  )
  await f.resolve(url)
  for (let index = 0; index < 2000; index++) f.advance()
  expect(await createRemoteMediaResolver(f.deps)(url)).toMatch(/^blob:/)
  await new Promise((resolve) => setTimeout(resolve, 5))
  expect(f.fetcher).toHaveBeenCalledTimes(1)
})

it('本地同长度不同内容的损坏文件必须重取，完整缓存无需远程检查', async () => {
  const f = fixture(),
    url = 'https://example.com/image.png'
  await f.resolve(url)
  const key = remoteMediaIdentity(url),
    old = f.records.get(key)!
  f.records.set(key, { ...old, blob: new Blob(['bad'], { type: 'image/png' }) })
  const next = createRemoteMediaResolver(f.deps)
  expect(await next(url)).toMatch(/^blob:/)
  expect(f.fetcher).toHaveBeenCalledTimes(2)
  expect(new Headers(f.fetcher.mock.calls[1]![1]?.headers).has('If-None-Match')).toBe(false)
  expect(await f.records.get(key)!.blob!.text()).toBe('one')
  expect(f.records.get(key)!.sha256).toMatch(/^[a-f0-9]{64}$/)
})

it('普通 URL 完整 query 和 owner 隔离，只有显式 owner 的官方签名可归一', () => {
  const url = 'https://api.ycwlsoft.com/xtab/wallpapers/official/media/0123456789abcdef0123456789abcdef'
  expect(remoteMediaIdentity(url + '?e=1')).not.toBe(remoteMediaIdentity(url + '?e=2'))
  expect(remoteMediaIdentity(url + '?e=1', 'user:1')).toBe(remoteMediaIdentity(url + '?e=2', 'user:1'))
  expect(remoteMediaIdentity(url, 'user:1')).not.toBe(remoteMediaIdentity(url, 'user:2'))
  expect(remoteMediaIdentity('https://a.test/img?private=1')).not.toBe(remoteMediaIdentity('https://a.test/img?private=2'))
  expect(remoteMediaIdentity(url + '?v=one&e=1&s=a', 'user:1')).toBe(remoteMediaIdentity(url + '?v=one&e=2&s=b', 'user:1'))
  expect(remoteMediaIdentity(url + '?v=one&e=1&f=old-browser&s=a', 'user:1')).toBe(
    remoteMediaIdentity(url + '?v=one&e=2&f=new-browser&s=b', 'user:1'),
  )
  expect(remoteMediaIdentity(url + '?v=one&f=old-browser')).not.toBe(remoteMediaIdentity(url + '?v=one&f=new-browser'))
  expect(remoteMediaIdentity(url + '?v=one&e=1', 'user:1')).not.toBe(remoteMediaIdentity(url + '?v=two&e=1', 'user:1'))
  expect(remoteMediaIdentity(url + '?private=one&e=1', 'user:1')).not.toBe(remoteMediaIdentity(url + '?private=two&e=1', 'user:1'))
})

it('已缓存官签续期可返回同ID新v，旧快照别名与新v都复用一次下载', async () => {
  const f = fixture(),
    url = 'https://api.ycwlsoft.com/xtab/wallpapers/official/media/' + 'd'.repeat(32),
    owner = 'account:1'
  const updated = vi.fn()
  const resolve = createRemoteMediaResolver({ ...f.deps, renewOfficial: async () => url + '?v=2&e=new&f=new-browser', updated })
  await resolve(url + '?v=1&e=old&f=old-browser', owner)
  f.version('version2')
  f.fetcher.mockResolvedValueOnce(new Response(null, { status: 403 }))
  f.fetcher.mockResolvedValueOnce(new Response(new Blob(['new-format'], { type: 'video/mp4' })))
  await resolve(url + '?v=1&e=old&f=old-browser', owner)
  await vi.waitFor(() => expect(f.records.get(remoteMediaIdentity(url + '?v=2&e=new', owner))?.revision).toBe('version2'))
  const next = createRemoteMediaResolver(f.deps)
  await next(url + '?v=1&e=old&f=old-browser', owner)
  await next(url + '?v=2&e=renewed&f=third-browser', owner)
  expect(f.fetcher).toHaveBeenCalledTimes(3)
  expect(await next.mime(url + '?v=1&e=old', owner)).toBe('video/mp4')
  expect(await next.mime(url + '?v=1&e=old', 'other-account')).toBe('')
  expect(updated).toHaveBeenCalledExactlyOnceWith(url + '?v=1&e=old&f=old-browser')
  expect([...f.records.values()].filter((record) => !!record.blob)).toHaveLength(1)
})

it('没有续期别名时不同v首次各下载一次，相同v只换签名直接复用', async () => {
  const f = fixture(),
    url = 'https://api.ycwlsoft.com/xtab/wallpapers/official/media/' + 'e'.repeat(32)
  await f.resolve(url + '?v=1&e=first&f=old-browser&s=a', 'owner')
  await f.resolve(url + '?v=1&e=second&f=new-browser&s=b', 'owner')
  await f.resolve(url + '?v=2&e=first&s=a', 'owner')
  expect(f.fetcher).toHaveBeenCalledTimes(2)
})

it('本地版本恢复完成后才判定缓存更新，不会新标签误判版本', async () => {
  const f = fixture(),
    url = 'https://example.com/ready.png'
  await f.resolve(url)
  f.version('unrestored-version')
  const ready = vi.fn(async () => {
    f.version('version1')
  })
  const next = createRemoteMediaResolver({ ...f.deps, ready })
  expect(await next.cached(url)).toBe(true)
  expect(await next(url)).toMatch(/^blob:/)
  expect(ready).toHaveBeenCalled()
  expect(f.fetcher).toHaveBeenCalledTimes(1)
})

it('200媒体响应不能解码时拒绝入库，更新失败保留旧内容与版本', async () => {
  const f = fixture(),
    url = 'https://example.com/decode.png'
  const verifyMedia = vi.fn(async () => {
    throw Error('decode failed')
  })
  const resolve = createRemoteMediaResolver({ ...f.deps, verifyMedia })
  await expect(resolve(url)).rejects.toThrow('decode failed')
  expect(f.records.get(remoteMediaIdentity(url))?.blob).toBeUndefined()
  const existingUrl = 'https://example.com/valid.png'
  await f.resolve(existingUrl)
  f.version('version2')
  expect(await resolve(existingUrl)).toMatch(/^blob:/)
  await vi.waitFor(() => expect(f.records.get(remoteMediaIdentity(existingUrl))?.failures).toBe(1))
  expect(await f.records.get(remoteMediaIdentity(existingUrl))?.blob?.text()).toBe('one')
  expect(f.records.get(remoteMediaIdentity(existingUrl))?.revision).toBe('version1')
})

it('非 HTTPS 沿用原值且并发相同地址只下载一次', async () => {
  const f = fixture()
  expect(await f.resolve('opfs:local')).toBe('opfs:local')
  await Promise.all(Array.from({ length: 8 }, () => f.resolve('https://example.com/a.png')))
  expect(f.fetcher).toHaveBeenCalledTimes(1)
})

it('两个页面争用同一跨页锁时，等待者重读持久缓存并省去第二次下载', async () => {
  const f = fixture()
  let tail = Promise.resolve()
  const lock = <T>(_key: string, action: () => Promise<T>): Promise<T> => {
    const task = tail.then(action)
    tail = task.then(
      () => {},
      () => {},
    )
    return task
  }
  const first = createRemoteMediaResolver({ ...f.deps, lock })
  const second = createRemoteMediaResolver({ ...f.deps, lock })
  await Promise.all([first('https://a.test/image'), second('https://a.test/image')])
  expect(f.fetcher).toHaveBeenCalledTimes(1)
})

it('首次多素材下载最多四路，响应真实长度超限时拒绝保存', async () => {
  const f = fixture()
  let active = 0,
    maximum = 0
  f.fetcher.mockImplementation(async () => {
    maximum = Math.max(maximum, ++active)
    await new Promise((resolve) => setTimeout(resolve, 2))
    active--
    return new Response(new Blob(['img'], { type: 'image/png' }))
  })
  await Promise.all(Array.from({ length: 12 }, (_, index) => f.resolve(`https://a.test/${index}`)))
  expect(maximum).toBe(4)
  f.fetcher.mockResolvedValueOnce(new Response(new Uint8Array(30 * 1024 * 1024 + 1), { headers: { 'content-type': 'image/png' } }))
  await expect(f.resolve('https://a.test/oversized')).rejects.toThrow('体积超限')
  expect(f.records.get(remoteMediaIdentity('https://a.test/oversized'))?.blob).toBeUndefined()
})

it('官方签名更新可跳过旧签名失败退避，owner 不变时持久媒体继续复用', async () => {
  const f = fixture(),
    url = 'https://api.ycwlsoft.com/xtab/wallpapers/official/media/' + 'a'.repeat(32)
  f.fetcher.mockResolvedValueOnce(new Response(null, { status: 403 }))
  await expect(f.resolve(url + '?e=1', 'account:1')).rejects.toThrow('403')
  expect(await f.resolve(url + '?e=2', 'account:1')).toMatch(/^blob:/)
  expect(await createRemoteMediaResolver(f.deps)(url + '?e=3', 'account:1')).toMatch(/^blob:/)
  expect(f.fetcher).toHaveBeenCalledTimes(2)
})

it('仅接口版本已变且已有官方缓存收到403时续期一次，然后完整更新本地文件', async () => {
  const f = fixture(),
    url = 'https://api.ycwlsoft.com/xtab/wallpapers/official/media/' + 'b'.repeat(32),
    owner = 'account:1'
  const renewOfficial = vi.fn(async () => url + '?e=new')
  const resolve = createRemoteMediaResolver({ ...f.deps, renewOfficial })
  await resolve(url + '?e=old', owner)
  f.advance()
  await resolve(url + '?e=old', owner)
  expect(renewOfficial).not.toHaveBeenCalled()
  expect(f.fetcher).toHaveBeenCalledTimes(1)
  f.version('version2')
  f.fetcher.mockResolvedValueOnce(new Response(null, { status: 403 }))
  f.fetcher.mockResolvedValueOnce(new Response(new Blob(['updated'], { type: 'image/png' })))
  expect(await resolve(url + '?e=old', owner)).toMatch(/^blob:/)
  const key = remoteMediaIdentity(url + '?e=old', owner)
  await vi.waitFor(() => expect(f.records.get(key)?.revision).toBe('version2'))
  expect(renewOfficial).toHaveBeenCalledExactlyOnceWith(url + '?e=old', owner)
  expect(f.fetcher).toHaveBeenCalledTimes(3)
  expect(f.records.get(key)?.url).toBe(url + '?e=new')
  expect(await f.records.get(key)!.blob!.text()).toBe('updated')
})

it('续期后仍403不递归领票，持久退避保护新页面并保留旧文件', async () => {
  const f = fixture(),
    url = 'https://api.ycwlsoft.com/xtab/wallpapers/official/media/' + 'c'.repeat(32),
    owner = 'account:1'
  const renewOfficial = vi.fn(async () => url + '?e=new')
  const deps = { ...f.deps, renewOfficial },
    resolve = createRemoteMediaResolver(deps)
  await resolve(url + '?e=old', owner)
  f.version('version2')
  f.fetcher.mockImplementation(async () => new Response(null, { status: 403 }))
  await resolve(url + '?e=old', owner)
  const key = remoteMediaIdentity(url + '?e=old', owner)
  await vi.waitFor(() => expect(f.records.get(key)?.failures).toBe(1))
  await createRemoteMediaResolver(deps)(url + '?e=old', owner)
  expect(renewOfficial).toHaveBeenCalledTimes(1)
  expect(f.fetcher).toHaveBeenCalledTimes(3)
  expect(await f.records.get(key)!.blob!.text()).toBe('one')
  expect(f.records.get(key)?.revision).toBe('version1')
})

it.each([403, 404])('普通媒体的%s或未变化的缓存不会触发官方续期', async (status) => {
  const f = fixture(),
    url = 'https://ordinary.test/image.png'
  const renewOfficial = vi.fn(async () => url)
  const resolve = createRemoteMediaResolver({ ...f.deps, renewOfficial })
  await resolve(url, 'account:1')
  f.version('version2')
  f.fetcher.mockResolvedValueOnce(new Response(null, { status }))
  await resolve(url, 'account:1')
  await vi.waitFor(() => expect(f.records.get(remoteMediaIdentity(url, 'account:1'))?.failures).toBe(1))
  expect(renewOfficial).not.toHaveBeenCalled()
})
