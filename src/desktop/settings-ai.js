import { h, getCurrentInstance, ref, onMounted as mounted, onUnmounted as unmounted, inject, watch, nextTick } from 'vue'
import { useAiBridgeStore } from '../ai-ui'
import { aiClientsText } from '../ai-protocol'
import { aiPromptTarget, copyAiPromptText } from '../../native/ai-prompt.js'
import {
  Bot,
  Activity,
  MonitorSmartphone,
  Globe,
  MessageSquare,
  CircleHelp,
  Copy,
  Check,
  RefreshCw,
  Unplug,
  X,
} from 'lucide-vue-next'
import './settings-ai.css'

// AI 连接独立成页，保留宿主服务与连接状态订阅。
export default {
  name: 'XtabAiSettings',
  setup() {
    const instance = getCurrentInstance()
    const forceUpdate = () => {
      try {
        instance?.proxy?.$forceUpdate?.()
      } catch {}
    }
    const context = inject('desktopSettingsContext')
    const ai = useAiBridgeStore()
    watch([ai.settings, ai.state], ([settings, state]) => applyAiState({ settings, state }))
    const aiSettings = ref(null),
      aiState = ref(null),
      busy = ref(false),
      error = ref(''),
      copied = ref(false),
      helpOpen = ref(false),
      helpDialog = ref(null)
    let requestSeq = 0
    const service = (name, params = {}) => {
      if (context.service) return context.service(name, params)
      const methods = {
        'aiBridge.get': () => ai.refresh(),
        'aiBridge.update': () => ai.update(params.patch),
        'aiBridge.allowPairing': () => ai.allowPairing(),
        'aiBridge.unpair': () => ai.unpair(),
      }
      return methods[name]()
    }
    const enabled = () => !!aiSettings.value?.enabled
    const paired = () => !!aiSettings.value?.paired
    const browsers = () => (Array.isArray(aiState.value?.browsers) ? aiState.value.browsers : [])
    const browserLabel = () => {
      const browser = aiState.value?.browser
      return browser ? String(browser.label || '') + (browser.version ? ' ' + browser.version : '') : ''
    }
    const connectedFor = () => {
      const started = aiState.value?.sessionStartedAt
      if (!started) return ''
      const seconds = Math.max(0, Math.floor((Date.now() - started) / 1000))
      if (seconds < 60) return seconds + ' 秒'
      const minutes = Math.floor(seconds / 60)
      return minutes < 60 ? minutes + ' 分钟' : Math.floor(minutes / 60) + ' 小时 ' + (minutes % 60) + ' 分钟'
    }
    const statusText = () => {
      if (!enabled()) return 'AI 连接已关闭'
      if (aiState.value?.status === 'pairing') return 'AI 待配对'
      if (aiState.value?.status === 'waiting' && aiState.value?.bridge && !paired()) return 'AI 待配对'
      if (aiState.value?.status === 'active') return 'AI 正在操作 · ' + aiClientsText(aiState.value.clients) + ' · ' + browserLabel()
      if (aiState.value?.status === 'connected') return 'AI 已连接 · ' + aiClientsText(aiState.value.clients) + ' · ' + browserLabel()
      if (aiState.value?.status === 'error') return 'AI 连接异常'
      return '等待 AI 桥接'
    }
    const statusDetail = () => {
      // 未开启时仅显示主状态，不再展示额外说明行。
      if (!enabled()) return ''
      if (aiState.value?.status === 'pairing') return '已发现本机 AI 桥接，请在桌面弹窗中确认。'
      if (aiState.value?.status === 'connected' || aiState.value?.status === 'active')
        return 'AI 已连接' + (connectedFor() ? '，持续 ' + connectedFor() : '')
      if (aiState.value?.status === 'error') return aiState.value.error || '连接异常，请检查服务是否正常运行'
      if (aiState.value?.bridge && !paired()) return '已发现本机桥接，但还没有配对。点「重新配对」后再确认。'
      return '等待 AI 启动本机桥接服务；在 AI 客户端中打开安装页即可。'
    }
    const pillText = () => {
      if (!enabled()) return '已关闭'
      const status = aiState.value?.status
      if (status === 'error') return '连接异常'
      if (status === 'pairing') return '待配对'
      if (status === 'active') return '操作中'
      if (status === 'connected') return '已连接'
      return '已开启'
    }
    const pillTone = () => {
      if (!enabled()) return 'is-waiting'
      const status = aiState.value?.status
      if (status === 'error') return 'is-error'
      if (status === 'pairing') return 'is-pairing'
      if (status === 'active') return 'is-active'
      return 'is-online'
    }
    const installUrl = 'https://xtab.ycwlsoft.com/dev/xtab-ai.html'
    const introduction =
      '接入 Codex、Claude Code、WorkBuddy、Trae、Cursor 等 AI 开发工具，开发桌面组件'
    // 默认提示词仅保留基本约定，详细步骤见安装页；界面与提示词均不展示端口号。
    const promptSuffix = () =>
      ' 并按页面说明接入 xTab AI 桥接，按我的要求开发组件或调试网页、爬虫脚本与浏览器 API。提交审核、删除组件或从桌面移除前，必须先问我。' +
      (aiState.value?.browser?.id ? '\n' + aiPromptTarget({ state: aiState.value }) : '')
    /** 页面提示词框与帮助弹窗共用同一段默认提示词，安装页链接可点击。 */
    const promptContent = () => [
      '请阅读 ',
      h('a', { href: installUrl, target: '_blank', rel: 'noopener noreferrer' }, installUrl),
      promptSuffix(),
    ]
    /** 帮助弹窗底部示例指令，用于演示如何向 AI 描述组件需求。 */
    const examplePrompt = '帮我开发一个B站去广告平铺优化版组件，并帮我自动添加到主页。只有通过这个组件入口打开才生效'
    /** 复制到剪贴板使用的纯文本默认提示词，与页面展示内容一致。 */
    const installPrompt = () => '请阅读 ' + installUrl + promptSuffix()
    function applyAiState(data) {
      if (data?.settings) aiSettings.value = data.settings
      if (data?.state) aiState.value = data.state
      forceUpdate()
    }
    function onAiState(event) {
      requestSeq++
      applyAiState(event?.detail)
    }
    async function refreshAi() {
      if (busy.value) return
      const seq = ++requestSeq
      try {
        const data = await service('aiBridge.get')
        if (seq !== requestSeq) return
        error.value = ''
        applyAiState(data)
      } catch (reason) {
        if (seq === requestSeq) {
          error.value = String(reason?.message || reason)
          forceUpdate()
        }
      }
    }
    async function callAi(name, params = {}) {
      if (busy.value) return
      const seq = ++requestSeq
      busy.value = true
      error.value = ''
      forceUpdate()
      try {
        const data = await service(name, params)
        if (seq === requestSeq) applyAiState(data)
        return true
      } catch (reason) {
        if (seq === requestSeq) error.value = String(reason?.message || reason)
        return false
      } finally {
        busy.value = false
        forceUpdate()
      }
    }
    const toggleEnabled = () => callAi('aiBridge.update', { patch: { enabled: !enabled(), guideSeen: true } })
    const toggleIndicator = () => callAi('aiBridge.update', { patch: { showIndicator: !aiSettings.value?.showIndicator } })
    const allowPairing = () => callAi('aiBridge.allowPairing')
    const unpair = () => callAi('aiBridge.unpair')
    /** 每次复制先读取当前插件身份，读取失败时不复制无目标提示词。 */
    async function copyPrompt() {
      copied.value = false
      try {
        const data = await service('aiBridge.get')
        aiPromptTarget(data)
        applyAiState(data)
        await copyAiPromptText(installPrompt())
        error.value = ''
        copied.value = true
        setTimeout(() => {
          copied.value = false
        }, 1800)
      } catch (reason) {
        error.value = reason?.message || '复制失败，请刷新后重试'
      }
    }
    /** 打开帮助弹窗并把焦点移入对话框，仅展示默认提示词与示例，不提供复制。 */
    const openHelp = () => {
      helpOpen.value = true
      void nextTick(() => helpDialog.value?.focus?.())
    }
    /** 关闭帮助弹窗，供关闭按钮、遮罩点击与 Escape 共用。 */
    const closeHelp = () => {
      helpOpen.value = false
    }
    /** 帮助弹窗独占 Escape 与 Tab，避免触发外层设置弹窗的键盘处理。 */
    const onHelpKeydown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        closeHelp()
        return
      }
      if (event.key !== 'Tab' || !helpDialog.value) return
      const focusable = [...(helpDialog.value.querySelectorAll?.('button:not(:disabled),a[href],[tabindex="0"]') || [])]
      if (!focusable.length) return
      const active = typeof document !== 'undefined' ? document.activeElement : null
      const index = focusable.indexOf(active)
      const next = event.shiftKey
        ? index <= 0
          ? focusable.length - 1
          : index - 1
        : index === -1 || index === focusable.length - 1
          ? 0
          : index + 1
      event.preventDefault()
      focusable[next]?.focus?.()
    }
    /** 帮助弹窗内容：上方为默认提示词，下方为给用户的示例指令。 */
    const renderHelpDialog = () =>
      h(
        'div',
        {
          class: 'xtab-ai-help-overlay',
          onClick: (event) => {
            if (event.target === event.currentTarget) closeHelp()
          },
          onKeydown: onHelpKeydown,
        },
        [
          h(
            'section',
            {
              ref: helpDialog,
              class: 'xtab-ai-help-dialog',
              role: 'dialog',
              'aria-modal': 'true',
              'aria-label': 'AI 接入帮助',
              tabindex: '-1',
            },
            [
              h('header', { class: 'xtab-ai-help-head' }, [
                h('h4', { class: 'xtab-ai-help-title' }, 'AI 接入帮助'),
                h(
                  'button',
                  { type: 'button', class: 'xtab-ai-help-close', 'aria-label': '关闭帮助', onClick: closeHelp },
                  [h(X, { size: 16, 'aria-hidden': 'true' })],
                ),
              ]),
              h('div', { class: 'xtab-ai-help-body' }, [
                h('p', { class: 'xtab-ai-help-label' }, '默认提示词'),
                h('p', { class: 'xtab-ai-help-text' }, promptContent()),
                h('p', { class: 'xtab-ai-help-label' }, '示例'),
                h('p', { class: 'xtab-ai-help-text xtab-ai-help-example' }, examplePrompt),
              ]),
            ],
          ),
        ],
      )
    const icon = (Component) => h('span', { class: 'xtab-ai-icon' }, [h(Component, { size: 20, 'aria-hidden': 'true' })])
    const blockText = (title, lines) =>
      h('div', { class: 'xtab-ai-block-text' }, [h('p', { class: 'xtab-ai-block-title' }, title), ...lines])
    const sub = (text) => h('p', { class: 'd-sub' }, text)
    const switchControl = (checked, label, disabled, onChange) =>
      h('label', { class: 'xtab-ai-switch' }, [
        h('span', { class: 'xtab-ai-switch-text' }, checked ? '开' : '关'),
        h('input', {
          type: 'checkbox',
          'aria-label': label,
          checked,
          disabled,
          onChange,
        }),
        h('span', { class: 'xtab-ai-switch-track', 'aria-hidden': 'true' }, [h('span', { class: 'xtab-ai-switch-thumb' })]),
      ])
    // 仅在 AI 页挂载期间监听状态，离开页面后释放订阅。
    mounted(() => {
      window.addEventListener('xtab-ai-state', onAiState)
      void refreshAi()
    })
    unmounted(() => {
      window.removeEventListener('xtab-ai-state', onAiState)
    })
    return () =>
      h('div', { class: 'xtab-account-settings xtab-ai-settings' }, [
        h('section', { class: 'xtab-account-section' }, [
          h('h3', null, 'AI 连接'),
          h('div', { class: 'setting-panel xtab-ai-panel' }, [
            h('div', { class: 'xtab-ai-block xtab-ai-allow' }, [
              icon(Bot),
              blockText('允许 AI 连接', [sub(introduction)]),
              switchControl(enabled(), '允许 AI 连接', busy.value, toggleEnabled),
            ]),
            h('div', { class: 'xtab-ai-block xtab-ai-indicator' }, [
              icon(MonitorSmartphone),
              blockText('在桌面显示连接状态', [sub('右下角显示当前浏览器与连接状态。')]),
              switchControl(!!aiSettings.value?.showIndicator, '在桌面显示连接状态', busy.value || !enabled(), toggleIndicator),
            ]),
            h('div', { class: 'xtab-ai-block xtab-ai-status' }, [
              icon(Activity),
              blockText('访问状态', [sub(statusText()), ...(statusDetail() ? [sub(statusDetail())] : [])]),
              h('div', { class: 'xtab-ai-status-actions' }, [
                h('span', { class: 'xtab-ai-pill' }, [
                  h('span', { class: 'xtab-ai-dot ' + pillTone(), 'aria-hidden': 'true' }),
                  pillText(),
                ]),
                paired()
                  ? h('button', { type: 'button', class: 'xtab-ai-danger', disabled: busy.value, onClick: unpair }, [
                      h(Unplug, { size: 15, 'aria-hidden': 'true' }),
                      '断开并撤销配对',
                    ])
                  : h('button', { type: 'button', class: 'xtab-ai-secondary', disabled: busy.value || !enabled(), onClick: allowPairing }, [
                      h(RefreshCw, { size: 15, 'aria-hidden': 'true' }),
                      '重新配对',
                    ]),
              ]),
            ]),
            browsers().length
              ? h('div', { class: 'xtab-ai-block xtab-ai-browsers' }, [
                  icon(Globe),
                  blockText('已连接的浏览器', [
                    ...browsers().map((item) =>
                      h('div', { class: 'xtab-ai-browser-item' }, [
                        h('span', { class: 'xtab-ai-dot ' + (item.id === aiState.value?.browser?.id ? 'is-online' : 'is-waiting') }),
                        h('span', null, String(item.label || '') + (item.version ? ' ' + item.version : '')),
                        h(
                          'em',
                          null,
                          (item.kind === 'web' ? '网页版' : '扩展') + ' · ' + (item.transport === 'http' ? 'HTTP' : 'WebSocket'),
                        ),
                      ]),
                    ),
                  ]),
                ])
              : null,
            h('section', { class: 'xtab-ai-prompt', 'aria-label': 'AI 接入提示词' }, [
              h('div', { class: 'xtab-ai-block-head' }, [
                icon(MessageSquare),
                blockText('接入提示词', [sub('复制以下指令，发送给可执行命令或编辑文件的 AI 客户端，由其按页面说明接入 xTab。')]),
                h(
                  'button',
                  {
                    type: 'button',
                    class: 'xtab-ai-secondary',
                    'aria-label': 'AI 接入帮助',
                    title: '帮助',
                    'aria-haspopup': 'dialog',
                    'aria-expanded': helpOpen.value ? 'true' : 'false',
                    onClick: openHelp,
                  },
                  [h(CircleHelp, { size: 15, 'aria-hidden': 'true' }), '帮助'],
                ),
              ]),
              h('div', { class: 'xtab-ai-prompt-body' }, [
                ...promptContent(),
                h(
                  'button',
                  {
                    type: 'button',
                    class: 'xtab-ai-prompt-copy',
                    'aria-label': copied.value ? '已复制' : '复制 AI 安装提示词',
                    title: copied.value ? '已复制' : '复制指令',
                    onClick: copyPrompt,
                  },
                  [h(copied.value ? Check : Copy, { size: 14, 'aria-hidden': 'true' })],
                ),
              ]),
            ]),
            error.value ? h('p', { class: 'xtab-ai-error', role: 'alert' }, error.value) : null,
          ]),
        ]),
        helpOpen.value ? renderHelpDialog() : null,
      ])
  },
}
