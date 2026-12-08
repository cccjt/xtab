import { describe, it, expect } from 'vitest'
import { verifyIndex, selectUpdates } from '../src/component-updates/manifest'
import { hash, index, release, signingFixture } from './helpers/component-update-fixture'

describe('可信组件清单', () => {
  it('签名覆盖原始 payload，拒绝篡改和旧发布序号', async () => {
    const { key, sign } = await signingFixture()
    const envelope = await sign(index())
    expect(await verifyIndex(envelope, [key], 1)).toEqual(index())
    await expect(
      verifyIndex({ ...envelope, payload: Buffer.from(JSON.stringify(index([], 2))).toString('base64url') }, [key], 0),
    ).rejects.toThrow()
    await expect(verifyIndex(envelope, [key], 2)).rejects.toThrow()
    await expect(verifyIndex({ ...envelope, keyId: 'unknown' }, [key], 0)).rejects.toThrow()
  })
  it.each([
    'https://evil.example/component-assets/v1/' + hash + '/descriptor.json',
    'https://xtab.ycwlsoft.com/component-assets/v1/' + hash + '/../descriptor.json',
    'https://xtab.ycwlsoft.com/component-assets/v1/' + hash + '/descriptor.json?secret=x',
    'https://xtab.ycwlsoft.com/component-assets/v1/' + hash + '/a%2fb.json',
  ])('拒绝签名中的越界 URL：%s', async (url) => {
    const { key, sign } = await signingFixture()
    await expect(verifyIndex(await sign(index([release('weather', '2.0.0', { descriptorUrl: url })])), [key], 0)).rejects.toThrow()
  })
  it('拒绝超多记录、无效版本/依赖/协议和重复版本', async () => {
    const { key, sign } = await signingFixture()
    for (const value of [
      index(Array.from({ length: 201 }, (_, i) => release('c' + i))),
      index([release('weather', '2.x')]),
      index([release(), release()]),
      { ...index(), schema: 2 },
      index([release('weather', '2.0.0', { dependencies: { weather: '2.0.0' } })]),
    ]) {
      await expect(verifyIndex(await sign(value), [key], 0)).rejects.toThrow()
    }
  })
  it('只选择已安装组件中兼容且依赖已满足的最高稳定版本', () => {
    const source = index([
      release(),
      release('weather', '3.0.0', { minSdk: 2, maxSdk: 3 }),
      release('news'),
      release('other'),
      release('news', '3.0.0', { dependencies: { missing: '1.0.0' } }),
    ])
    expect(
      selectUpdates(
        source,
        [
          { id: 'weather', version: '1.0.0' },
          { id: 'news', version: '1.0.0' },
        ],
        1,
      ).map((x) => [x.id, x.version]),
    ).toEqual([
      ['weather', '2.0.0'],
      ['news', '2.0.0'],
    ])
    expect(
      selectUpdates(
        source,
        [
          { id: 'weather', version: '2.0.0' },
          { id: 'news', version: '1.0.0', sha256: hash },
        ],
        1,
      ),
    ).toEqual([])
  })
  it('更高发布序号可明确回滚指定故障版本，普通旧版本不能自动降级', async () => {
    const { key, sign } = await signingFixture()
    const rollback = { ...release('weather', '1.0.0'), rollbackFrom: ['2.0.0'] }
    const source = await verifyIndex(await sign(index([rollback, release('weather', '3.0.0')], 5)), [key], 4)
    expect(selectUpdates(source, [{ id: 'weather', version: '2.0.0' }], 1)[0]?.version).toBe('1.0.0')
    expect(selectUpdates(index([release('weather', '1.0.0')]), [{ id: 'weather', version: '2.0.0' }], 1)).toEqual([])
    await expect(
      verifyIndex(await sign(index([rollback, { ...release('weather', '1.1.0'), rollbackFrom: ['2.0.0'] }], 5)), [key], 4),
    ).rejects.toThrow()
  })
})
