import { expect, it } from 'vitest'
import { createScriptWriteBarrier } from '../src/script-write-barrier'

// 模拟请求已提交但后台尚未开始写入，停止脚本的确认先于实际持久化返回。
it('导入等待已提交但尚未取得存储锁的旧写入，恢复数据不会被覆盖', async () => {
  const barrier = createScriptWriteBarrier()
  let release!: () => void
  let value = '原值'
  const oldWrite = new Promise<void>((resolve) => {
    release = resolve
  }).then(() => {
    value = '旧脚本写入'
  })
  barrier.track(oldWrite)
  let restored = false
  const restore = barrier.drain().then(() => {
    value = '备份'
    restored = true
  })
  await Promise.resolve()
  expect(restored).toBe(false)
  release()
  await restore
  expect(value).toBe('备份')
})

it('旧写入失败仍能完成排空，不把已报告的失败变成导入失败', async () => {
  const barrier = createScriptWriteBarrier()
  barrier.track(Promise.reject(Error('写入失败')))
  await expect(barrier.drain()).resolves.toBeUndefined()
  await expect(barrier.drain()).resolves.toBeUndefined()
})

it('排空期间登记的另一实例写入也必须完成', async () => {
  const barrier = createScriptWriteBarrier()
  let first!: () => void
  let second!: () => void
  barrier.track(
    new Promise<void>((resolve) => {
      first = resolve
    }),
  )
  let done = false
  const draining = barrier.drain().then(() => {
    done = true
  })
  barrier.track(
    new Promise<void>((resolve) => {
      second = resolve
    }),
  )
  first()
  await Promise.resolve()
  await Promise.resolve()
  expect(done).toBe(false)
  second()
  await draining
  expect(done).toBe(true)
})
