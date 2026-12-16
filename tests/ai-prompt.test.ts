import { afterEach, expect, it, vi } from 'vitest'
// @ts-expect-error 原生共用模块是直接运行的 JavaScript，无独立类型声明。
import { aiPromptTarget, copyAiPromptText } from '../native/ai-prompt.js'
// @ts-expect-error 既有调试模块是直接运行的 JavaScript，无独立类型声明。
import { scriptDebugPrompt } from '../src/desktop/add-dialog-debug.js'

afterEach(() => vi.unstubAllGlobals())

it('目标指令只包含本机公开身份，保留调试提示词的原会话参数', async () => {
  const session = { port: 17322, token: 'debug-session-token' }
  const original = scriptDebugPrompt(session, 'https://xtab.test')
  const prompt = original + '\n' + aiPromptTarget({ state: { browser: { id: 'profile-b' } }, settings: { token: 'private-pair-token' } })
  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  await copyAiPromptText(prompt)
  expect(writeText).toHaveBeenCalledWith(expect.stringContaining(original))
  expect(prompt).toContain(JSON.stringify({ ...session, origin: 'https://xtab.test' }))
  expect(prompt).toContain('当前 xTab 识别码（browserId）：profile-b')
  // 匹配与携带规则统一在安装页说明，提示词只附带识别码。
  expect(prompt).not.toContain('不得改用其他浏览器')
  expect(prompt).not.toContain('带上该 browserId')
  expect(prompt).not.toContain('private-pair-token')
})

it.each([undefined, {}, { state: { browser: { id: ' ' } } }, { error: '读取失败', state: { browser: { id: 'stale-id' } } }])(
  '缺少身份或状态带错误时拒绝构造目标指令 %#',
  (data) => expect(() => aiPromptTarget(data)).toThrow('识别码'),
)

it('现代剪贴板拒绝时兼容复制仍使用完整提示词', async () => {
  const area = { value: '', setAttribute() {}, style: {}, select: vi.fn(), remove: vi.fn() }
  const content = '原始提示词\n' + aiPromptTarget({ state: { browser: { id: 'local-xtab' } } })
  vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(Error('NotAllowedError')) } })
  vi.stubGlobal('document', { createElement: () => area, body: { appendChild() {} }, execCommand: () => true })
  await copyAiPromptText(content)
  expect(area.value).toBe(content)
  expect(area.remove).toHaveBeenCalledOnce()
})
