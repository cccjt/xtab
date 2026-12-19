import { expect, it } from 'vitest'
import { bridgeStatusText } from '../src/ai-protocol'

it('通道就绪但无身份时指示器等待上报，不声称已连接', () => {
  const text = bridgeStatusText({
    enabled: true,
    status: 'awaiting-client',
    browser: { label: 'Chrome', version: '131' },
    clients: [],
  } as any)
  expect(text).toContain('等待 AI 上报客户端和模型')
  expect(text).not.toContain('已连接')
})

it.each(['connected', 'active'])('桌面 %s 指示器展示上报的客户端及模型', (status) => {
  const state: any = {
    enabled: true,
    status,
    browser: { label: 'Chrome', version: '131' },
    clients: [
      { id: 'a', name: 'Codex', model: 'model-a' },
      { id: 'b', name: 'Cursor', model: '' },
    ],
  }
  expect(bridgeStatusText(state)).toContain('Codex / model-a')
  expect(bridgeStatusText(state)).toContain('Cursor / 模型未上报')
  expect(bridgeStatusText({ ...state, clients: [] })).toContain('客户端未上报')
  expect(bridgeStatusText({ ...state, status: 'waiting' })).not.toContain('Codex')
  // 已连接不再重复「AI 已连接」；正在操作保留前置提示。
  expect(bridgeStatusText({ ...state, status: 'connected' })).not.toContain('AI 已连接')
  expect(bridgeStatusText({ ...state, status: 'active' })).toContain('AI 正在操作')
  // 桌面状态条不展示浏览器版本。
  expect(bridgeStatusText({ ...state, status: 'connected' })).not.toContain('131')
  expect(bridgeStatusText({ ...state, status: 'awaiting-client' })).not.toContain('131')
})
