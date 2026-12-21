import { expect, it, vi } from 'vitest'
import { sweepCardSnapshots, snapshotSignature } from '../native/card-snapshot.js'

it('升级仅回收整卡图片缓存，保留配置、正文和业务数据', () => {
  const values = new Map([['xtab:card-snapshot:v1:guest:a', 'old image'], ['config', '城市'], ['notes:v1', '正文'], ['weather-cache', '天气']])
  vi.stubGlobal('localStorage', { get length() { return values.size }, key: (i: number) => [...values.keys()][i], removeItem: (key: string) => values.delete(key) })
  sweepCardSnapshots()
  expect([...values]).toEqual([['config', '城市'], ['notes:v1', '正文'], ['weather-cache', '天气']])
  vi.unstubAllGlobals()
})
it('显示身份包含源码、尺寸和配置，不把完整源码作为缓存键', () => {
  const item = { size: '2x2', config: { sourceScript: 'code', preferences: { city: '北京' } } }
  expect(snapshotSignature(item)).not.toContain('北京')
  expect(snapshotSignature(item)).not.toBe(snapshotSignature({ ...item, size: '1x1' }))
  expect(snapshotSignature(item)).not.toBe(snapshotSignature({ ...item, config: { ...item.config, sourceScript: 'updated' } }))
})
