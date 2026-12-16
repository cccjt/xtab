import { expect, it } from 'vitest'
import { bridgeStatusText } from '../src/ai-protocol'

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
})
