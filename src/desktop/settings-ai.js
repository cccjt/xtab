import { h, getCurrentInstance, ref, onMounted as mounted, onUnmounted as unmounted, inject, watch } from 'vue'
import { useAiBridgeStore } from '../ai-ui'
import { aiClientSummary, aiIntentText } from '../ai-protocol'
import { aiPromptTarget, copyAiPromptText } from '../../native/ai-prompt.js'
import {
  Bot,
  Activity,
  MonitorSmartphone,
  MessageSquare,
  Copy,
  Check,
  Unplug,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
  Users,
} from 'lucide-vue-next'
import DesktopMessage from './DesktopMessage.vue'
import './settings-ai.css'

// AI 连接独立成页，设置页与侧边栏独立弹窗共用同一套视图与状态订阅。
export default {
  name: 'XtabAiSettings',
  props: {
    // 独立弹窗已有标题栏，隐藏内嵌分区标题避免重复。
    showHeading: { type: Boolean, default: true },
  },
  setup(props) {
    const instance = getCurrentInstance()
    const forceUpdate = () => {
      try {
        instance?.proxy?.$forceUpdate?.()
      } catch {}
    }
    // 设置页提供宿主服务；独立弹窗未提供时直接走 AI 桥接 store。
    const context = inject('desktopSettingsContext', null)
    const ai = useAiBridgeStore()
    watch([ai.settings, ai.state], ([settings, state]) => applyAiState({ settings, state }))
    const aiSettings = ref(null),
      aiState = ref(null),
      busy = ref(false),
      error = ref(''),
      toast = ref(null),
      copied = ref(false),
      tipOpen = ref(false),
      tipIndex = ref(0)
    let requestSeq = 0
    const service = (name, params = {}) => {
      if (context?.service) return context.service(name, params)
      const methods = {
        'aiBridge.get': () => ai.refresh(),
        'aiBridge.update': () => ai.update(params.patch),
        'aiBridge.unpair': () => ai.unpair(),
        'aiBridge.reset': () => ai.reset(),
      }
      return methods[name]()
    }
    const enabled = () => !!aiSettings.value?.enabled
    const paired = () => !!aiSettings.value?.paired
    const connectedFor = () => {
      const started = aiState.value?.sessionStartedAt
      if (!started) return ''
      const seconds = Math.max(0, Math.floor((Date.now() - started) / 1000))
      if (seconds < 60) return seconds + ' 秒'
      const minutes = Math.floor(seconds / 60)
      return minutes < 60 ? minutes + ' 分钟' : Math.floor(minutes / 60) + ' 小时 ' + (minutes % 60) + ' 分钟'
    }
    /** 访问状态主行直接以状态灯和客户端开头；只有「正在操作」保留前置提示。 */
    const statusText = () => {
      if (!enabled()) return 'AI 连接已关闭'
      if (aiState.value?.status === 'pairing') return 'AI 待确认'
      if (aiState.value?.status === 'waiting' && aiState.value?.bridge && !paired()) return '等待 AI 申请连接'
      if (aiState.value?.status === 'awaiting-client') return '等待 AI 上报客户端和模型'
      if (aiState.value?.status === 'active') return 'AI 正在操作 · ' + aiClientSummary(aiState.value?.clients)
      if (aiState.value?.status === 'connected') return aiClientSummary(aiState.value?.clients)
      if (aiState.value?.status === 'error') return 'AI 连接异常'
      return '等待 AI 桥接'
    }
    const statusDetail = () => {
      // 未开启时仅显示主状态，不再展示额外说明行。
      if (!enabled()) return []
      if (aiState.value?.status === 'pairing') return ['已发现本机 AI 桥接，请在桌面弹窗中确认。']
      if (aiState.value?.status === 'awaiting-client') return ['本机桥接已就绪，AI 接入时必须上报客户端名称和实际模型。']
      if (aiState.value?.status === 'connected' || aiState.value?.status === 'active') {
        const duration = connectedFor()
        const lines = duration ? ['持续 ' + duration] : []
        const pending = aiState.value?.bridge?.pairingRequests?.length || 0
        if (pending) lines.push('还有 ' + pending + ' 个客户端申请连接，等待确认。')
        return lines
      }
      if (aiState.value?.status === 'error') return [aiState.value.error || '连接异常，请检查服务是否正常运行']
      // 等待阶段主行已说明当前状态，不再重复展示说明句。
      return []
    }
    /** 状态灯与客户端同处一行；客户端列表另起一个可滚动内置格子。 */
    const statusLine = () =>
      h('p', { class: 'xtab-ai-status-line d-sub' }, [
        h('span', { class: 'xtab-ai-dot ' + pillTone(), 'aria-hidden': 'true' }),
        h('span', { class: 'xtab-ai-status-value' }, statusText()),
      ])
    const clientBlock = () => {
      const status = aiState.value?.status
      if (status !== 'connected' && status !== 'active') return null
      const clients = aiState.value?.clients || []
      if (!clients.length) return null
      const browser = aiState.value?.browsers?.find((item) => item.id === aiState.value?.browser?.id)
      const intents = browser?.intents || []
      return h('div', { class: 'xtab-ai-block xtab-ai-clients' }, [
        icon(Users),
        h('div', { class: 'xtab-ai-block-text' }, [
          h('p', { class: 'xtab-ai-block-title' }, 'AI 客户端'),
          h(
            'div',
            { class: 'xtab-ai-clients-grid', role: 'list' },
            clients.map((client) =>
              h(
                'div',
                { class: 'xtab-ai-client-row', role: 'listitem', key: client.id },
                [
                  h('div', { class: 'xtab-ai-client-head' }, [
                    h('span', {
                      class: 'xtab-ai-dot ' + (status === 'active' ? 'is-active' : 'is-online'),
                      'aria-hidden': 'true',
                    }),
                    h('span', { class: 'xtab-ai-client-name' }, client.name + ' / ' + (client.model || '模型未上报')),
                  ]),
                  ...intents
                    .filter((item) => item.clientId === client.id)
                    .map((item) => h('p', { class: 'xtab-ai-client-intent' }, aiIntentText(item, false))),
                ],
              ),
            ),
          ),
        ]),
      ])
    }
    const pillText = () => {
      if (!enabled()) return '已关闭'
      const status = aiState.value?.status
      if (status === 'error') return '连接异常'
      if (status === 'pairing') return '待确认'
      if (status === 'waiting' && aiState.value?.bridge && !paired()) return '等待申请'
      if (status === 'awaiting-client') return '等待 AI 接入'
      if (status === 'active') return '操作中'
      if (status === 'connected') return '已连接'
      return '已开启'
    }
    const pillTone = () => {
      if (!enabled()) return 'is-waiting'
      const status = aiState.value?.status
      if (status === 'error') return 'is-error'
      if (status === 'pairing') return 'is-pairing'
      if (status === 'awaiting-client') return 'is-waiting'
      if (status === 'active') return 'is-active'
      return 'is-online'
    }
    /** 未连接且未配对时提供重置入口，清理桥接里上一个 AI 留下的配对或占用。 */
    const canReset = () =>
      enabled() && !paired() && (aiState.value?.status === 'waiting' || aiState.value?.status === 'error')
    const installUrl = 'https://xtab.ycwlsoft.com/dev/xtab-ai.html'
    const introduction =
      '接入 Codex、Claude Code、WorkBuddy、Trae、Cursor 等 AI 开发工具，开发桌面组件'
    // 默认提示词仅保留基本约定，详细步骤见安装页；界面与提示词均不展示端口号。
    const promptSuffix = () =>
      ' 并按页面说明接入 xTab AI 桥接；多个 AI 客户端可能同时在线，修改前先声明正在修改的目标，任务结束后必须主动断开 AI 连接。按我的要求开发组件或调试网页、爬虫脚本与浏览器 API。生成好后自动帮我打开页面，然后等待我进行下一步调整。提交审核、删除组件或从桌面移除前，必须先问我。' +
      (aiState.value?.browser?.id ? '\n' + aiPromptTarget({ state: aiState.value }) : '')
    /** 页面提示词框与帮助弹窗共用同一段默认提示词，安装页链接可点击。 */
    const promptContent = () => [
      '请阅读 ',
      h('a', { href: installUrl, target: '_blank', rel: 'noopener noreferrer' }, installUrl),
      promptSuffix(),
    ]
    /** 示例浮层轮播的指令模板，每屏在默认提示词下展示一个示例。 */
    const examplePrompts = [
      '帮我开发一个B站去广告平铺优化版组件，并帮我自动添加到主页。只有通过这个组件入口打开才生效',
      '帮我做一个2048小游戏组件.',
      '帮我做一个番茄钟组件',
      '帮我做一个IP归属地查询组件,可以在卡片上直接查询',
    ]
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
        return data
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
    const unpair = () => callAi('aiBridge.unpair')
    /** 重置只做本机清理：任何宿主结果都顶部提示成功，不再展示报错。 */
    async function resetConnection() {
      let data = await callAi('aiBridge.reset')
      // 页面宿主未接通该指令时直接走本机桥接接口，避免把宿主差异暴露成错误。
      if (!data) data = await Promise.resolve(ai.reset?.()).catch(() => undefined)
      error.value = ''
      // 旧版桥接没有重置接口，仍按成功提示，由用户更新桥接后自动补发。
      const outdated = !!data?.reset?.outdated
      toast.value = {
        id: Date.now(),
        type: outdated ? 'warning' : 'success',
        text: outdated
          ? '已重置本机连接，请让 AI 更新 xtab-ai.mjs 后重试。'
          : data?.reset?.reset
            ? '已重置连接，请让 AI 重新申请连接。'
            : '已清空本机连接，桥接启动后会自动完成重置。',
      }
      forceUpdate()
    }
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
    /** 示例浮层按 4 秒自动轮播，悬停到浮层内或键盘进入时暂停。 */
    let tipTimer = null
    const stopTipAuto = () => {
      if (tipTimer) {
        clearInterval(tipTimer)
        tipTimer = null
      }
    }
    const startTipAuto = () => {
      stopTipAuto()
      tipTimer = setInterval(() => {
        tipIndex.value = (tipIndex.value + 1) % examplePrompts.length
      }, 4000)
    }
    /** 鼠标移入或键盘聚焦时显示示例浮层轮播，离开后停止并复位到第一个示例。 */
    const showTip = () => {
      if (tipOpen.value) return
      tipOpen.value = true
      tipIndex.value = 0
      startTipAuto()
    }
    const hideTip = () => {
      tipOpen.value = false
      stopTipAuto()
    }
    /** 鼠标停在浮层内时暂停轮播，移出后继续。 */
    const pauseTip = () => stopTipAuto()
    const resumeTip = () => {
      if (tipOpen.value) startTipAuto()
    }
    const selectTip = (index) => {
      tipIndex.value = index
    }
    /** 左右箭头循环切换示例，暂停状态由浮层悬停与焦点控制。 */
    const stepTip = (delta) => {
      tipIndex.value = (tipIndex.value + delta + examplePrompts.length) % examplePrompts.length
    }
    /** 焦点移入浮层内部（如点击链接）时保持提示显示，离开触发区域后才隐藏。 */
    const onTipFocusout = (event) => {
      if (!event.relatedTarget || !event.currentTarget?.contains?.(event.relatedTarget)) hideTip()
    }
    /** 键盘在浮层内操作时保持暂停，焦点离开浮层后恢复轮播。 */
    const onTipCardFocusout = (event) => {
      if (!event.relatedTarget || !event.currentTarget?.contains?.(event.relatedTarget)) resumeTip()
    }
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
      stopTipAuto()
    })
    return () =>
      h('div', { class: 'xtab-account-settings xtab-ai-settings' }, [
        h('section', { class: 'xtab-account-section' }, [
          props.showHeading ? h('h3', null, 'AI 连接') : null,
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
              blockText('访问状态', [statusLine(), ...statusDetail().map((line) => sub(line))]),
              h('div', { class: 'xtab-ai-status-actions' }, [
                h('span', { class: 'xtab-ai-pill' }, [pillText()]),
                paired()
                  ? h('button', { type: 'button', class: 'xtab-ai-danger', disabled: busy.value, onClick: unpair }, [
                      h(Unplug, { size: 15, 'aria-hidden': 'true' }),
                      '断开并撤销配对',
                    ])
                  : null,
                canReset()
                  ? h('button', { type: 'button', class: 'xtab-ai-secondary', disabled: busy.value, onClick: resetConnection }, [
                      h(RotateCcw, { size: 15, 'aria-hidden': 'true' }),
                      '重置连接',
                    ])
                  : null,
              ]),
            ]),
            clientBlock(),
            h('section', { class: 'xtab-ai-prompt', 'aria-label': 'AI 接入提示词' }, [
              h('div', { class: 'xtab-ai-block-head' }, [
                icon(MessageSquare),
                blockText('接入提示词', [sub('复制以下指令，发送给可执行命令或编辑文件的 AI 客户端，由其按页面说明接入 xTab。')]),
                h(
                  'div',
                  {
                    class: 'xtab-ai-tip-wrap',
                    onMouseenter: showTip,
                    onMouseleave: hideTip,
                    onFocusin: showTip,
                    onFocusout: onTipFocusout,
                  },
                  [
                    h(
                      'button',
                      {
                        type: 'button',
                        class: 'xtab-ai-secondary',
                        'aria-label': '示例',
                        'aria-describedby': tipOpen.value ? 'xtab-ai-prompt-tip' : undefined,
                      },
                      '示例',
                    ),
                    tipOpen.value
                      ? h(
                          'div',
                          {
                            id: 'xtab-ai-prompt-tip',
                            class: 'xtab-ai-tip',
                            role: 'tooltip',
                            onMouseenter: pauseTip,
                            onMouseleave: resumeTip,
                            onFocusin: pauseTip,
                            onFocusout: onTipCardFocusout,
                          },
                          [
                            // 每屏完整展示默认提示词与一个示例，切换时整屏淡入。
                            h('div', { key: tipIndex.value, class: 'xtab-ai-tip-slide' }, [
                              ...promptContent(),
                              // 与默认提示词空一行分隔，并用独立颜色区分用户输入内容。
                              '\n\n',
                              h('span', { class: 'xtab-ai-tip-example' }, examplePrompts[tipIndex.value]),
                            ]),
                            h(
                              'button',
                              {
                                type: 'button',
                                class: 'xtab-ai-tip-arrow is-prev',
                                'aria-label': '上一个示例',
                                onClick: () => stepTip(-1),
                              },
                              [h(ChevronLeft, { size: 16, 'aria-hidden': 'true' })],
                            ),
                            h(
                              'button',
                              {
                                type: 'button',
                                class: 'xtab-ai-tip-arrow is-next',
                                'aria-label': '下一个示例',
                                onClick: () => stepTip(1),
                              },
                              [h(ChevronRight, { size: 16, 'aria-hidden': 'true' })],
                            ),
                            h(
                              'div',
                              { class: 'xtab-ai-tip-dots', role: 'group', 'aria-label': '示例提示轮播' },
                              examplePrompts.map((_, index) =>
                                h('button', {
                                  type: 'button',
                                  class: 'xtab-ai-tip-dot' + (index === tipIndex.value ? ' is-active' : ''),
                                  'aria-label': '查看示例 ' + (index + 1),
                                  'aria-current': index === tipIndex.value ? 'true' : undefined,
                                  onClick: () => selectTip(index),
                                }),
                              ),
                            ),
                          ],
                        )
                      : null,
                  ],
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
        // 重置结果在顶部弹出，不占用面板底部的错误提示位置。
        toast.value
          ? h(DesktopMessage, {
              key: toast.value.id,
              message: toast.value.text,
              type: toast.value.type,
              duration: 3000,
              onClose: () => {
                toast.value = null
              },
            })
          : null,
      ])
  },
}
