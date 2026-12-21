import { expect, it } from 'vitest'
import { friendlyError } from '../src/friendly-error'

it('英文技术异常转为面向用户的中文提示', () => {
  expect(friendlyError(new SyntaxError('Unexpected end of JSON input'))).toBe('数据格式异常，无法读取')
  expect(friendlyError(new DOMException('The quota has been exceeded.', 'QuotaExceededError'))).toBe('本地存储空间不足')
  expect(friendlyError(new TypeError('Failed to fetch'))).toBe('网络连接失败，请检查网络后重试')
  expect(friendlyError(new DOMException('The operation was aborted.', 'AbortError'))).toBe('请求超时，请稍后重试')
  expect(friendlyError('Unknown internal failure')).toBe('操作失败，请稍后重试。')
  expect(friendlyError('', '自定义兜底')).toBe('自定义兜底')
})

it('中文业务提示保持不变，仅替换夹带的技术英文片段', () => {
  expect(friendlyError('桌面已在另一标签页更新，请刷新后重试')).toBe('桌面已在另一标签页更新，请刷新后重试')
  expect(friendlyError('初始化配置数据无效：Unexpected end of JSON input')).toBe('初始化配置数据无效：数据格式异常')
  expect(
    friendlyError("Failed to execute 'setItem' on 'Storage': Setting the value exceeded the quota."),
  ).toBe('本地存储空间不足')
})
