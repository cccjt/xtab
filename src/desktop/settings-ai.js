import { h, getCurrentInstance, ref, onMounted as mounted, onUnmounted as unmounted, inject, watch } from 'vue'
import { useAiBridgeStore } from '../ai-ui'
import { Copy, Check } from 'lucide-vue-next'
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
      portInput = ref(''),
      portError = ref(''),
      portEditing = ref(false)
    let requestSeq = 0
    let portTimer,
      portRevision = 0,
      portPending = false,
      portDirty = false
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
    const port = () => aiSettings.value?.port || 17333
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
    const statusTone = () => {
      const status = aiState.value?.status
      if (status === 'active') return 'is-active'
      if (status === 'connected') return 'is-online'
      if (status === 'pairing') return 'is-pairing'
      if (status === 'error') return 'is-error'
      return 'is-waiting'
    }
    const statusText = () => {
      if (!enabled()) return 'AI 连接已关闭'
      if (aiState.value?.status === 'pairing') return 'AI 待配对'
      if (aiState.value?.status === 'waiting' && aiState.value?.bridge && !paired()) return 'AI 待配对'
      if (aiState.value?.status === 'active') return 'AI 正在操作 · ' + browserLabel()
      if (aiState.value?.status === 'connected') return 'AI 已连接 · ' + browserLabel()
      if (aiState.value?.status === 'error') return 'AI 连接异常'
      return '等待 AI 桥接'
    }
    const statusDetail = () => {
      if (!enabled()) return '未开启。开启后 AI 才能连接本机 xTab。'
      if (aiState.value?.status === 'pairing') return '已发现本机 AI 桥接，请在桌面弹窗中确认。'
      if (aiState.value?.status === 'connected' || aiState.value?.status === 'active')
        return 'AI 已连接' + (connectedFor() ? '，持续 ' + connectedFor() : '')
      if (aiState.value?.status === 'error') return aiState.value.error || '连接异常，请检查端口是否被其他程序占用'
      if (aiState.value?.bridge && !paired()) return '已发现本机桥接，但还没有配对。点「重新配对」后再确认。'
      return '等待 AI 启动本机桥接服务；在 AI 客户端中打开安装页即可。'
    }
    const installUrl = 'https://xtab.ycwlsoft.com/dev/xtab-ai.md'
    const introduction = '接入 Codex、Claude Code、WorkBuddy、Trae、Cursor 等 AI 开发工具，创建、编辑与迭代桌面组件，构建专属桌面应用。'
    // 展示与复制共用提示词片段，链接可点击，端口随配置同步。
    const promptSuffix = () =>
      ' 并按页面说明接入 xTab AI 桥接（本机端口 ' +
      port() +
      '）。接入后先读取已连接浏览器，再帮我创建或修改 xTab 组件。提交审核、删除组件或从桌面移除前，必须先问我。'
    const installPrompt = () => '请阅读 ' + installUrl + promptSuffix()
    function applyAiState(data) {
      if (data?.settings) aiSettings.value = data.settings
      if (data?.state) aiState.value = data.state
      if (!portEditing.value && !portDirty) portInput.value = String(port())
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
        // 等当前操作完成再应用排队端口，避免并发更新覆盖最后一次输入。
        if (portPending && !portTimer) void savePort()
      }
    }
    const toggleEnabled = () => callAi('aiBridge.update', { patch: { enabled: !enabled(), guideSeen: true } })
    const toggleIndicator = () => callAi('aiBridge.update', { patch: { showIndicator: !aiSettings.value?.showIndicator } })
    const allowPairing = () => callAi('aiBridge.allowPairing')
    const unpair = () => callAi('aiBridge.unpair')
    /** 输入短暂停顿后自动应用；失焦和离开页面会立即提交。 */
    function queuePort(event) {
      portInput.value = event.target.value
      portEditing.value = true
      portDirty = portPending = true
      portRevision++
      portError.value = ''
      clearTimeout(portTimer)
      portTimer = setTimeout(() => {
        portTimer = undefined
        void savePort()
      }, 350)
    }
    async function savePort() {
      clearTimeout(portTimer)
      portTimer = undefined
      if (!portPending || busy.value) return
      portPending = false
      const value = Number(portInput.value)
      if (!/^\d+$/.test(portInput.value) || !Number.isInteger(value) || value < 1024 || value > 65535) {
        portError.value = '端口必须是 1024 到 65535 之间的整数'
        return
      }
      portError.value = ''
      if (value === port()) {
        portDirty = false
        return
      }
      const revision = portRevision
      const saved = await callAi('aiBridge.update', { patch: { port: value } })
      if (saved && revision === portRevision) portDirty = false
    }
    async function copyPrompt() {
      try {
        if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(installPrompt())
        else {
          const area = document.createElement('textarea')
          area.value = installPrompt()
          document.body.appendChild(area)
          area.select()
          document.execCommand('copy')
          area.remove()
        }
        copied.value = true
        setTimeout(() => {
          copied.value = false
        }, 1800)
      } catch {
        error.value = '复制失败，请手动复制安装页链接'
      }
    }
    // 仅在 AI 页挂载期间监听状态，离开页面后释放订阅。
    mounted(() => {
      window.addEventListener('xtab-ai-state', onAiState)
      void refreshAi()
    })
    unmounted(() => {
      window.removeEventListener('xtab-ai-state', onAiState)
      void savePort()
    })
    return () =>
      h('div', { class: 'xtab-account-settings xtab-ai-settings' }, [
        h('section', { class: 'xtab-account-section' }, [
          h('h3', null, 'AI 连接'),
          h('div', { class: 'setting-panel xtab-ai-panel' }, [
            // 介绍合并到状态说明，配对操作统一放在状态区右侧。
            h('div', { class: 'xtab-ai-status' }, [
              h('span', { class: 'xtab-ai-dot ' + statusTone() }),
              h('div', { class: 'xtab-ai-status-text' }, [
                h('p', null, statusText()),
                h('p', { class: 'd-sub' }, introduction),
                enabled() ? h('p', { class: 'd-sub' }, statusDetail()) : null,
              ]),
              paired()
                ? h('button', { type: 'button', class: 'xtab-ai-danger', disabled: busy.value, onClick: unpair }, '断开并撤销配对')
                : h(
                    'button',
                    { type: 'button', class: 'xtab-ai-secondary', disabled: busy.value || !enabled(), onClick: allowPairing },
                    '重新配对',
                  ),
            ]),
            h('label', { class: 'xtab-ai-row' }, [
              h('span', null, [h('p', null, '允许 AI 连接'), h('p', { class: 'd-sub' }, '关闭后立即断开，AI 不能再操作桌面。')]),
              h('input', { type: 'checkbox', checked: enabled(), disabled: busy.value, onChange: toggleEnabled }),
            ]),
            h('label', { class: 'xtab-ai-row' }, [
              h('span', null, [h('p', null, '在桌面显示连接状态'), h('p', { class: 'd-sub' }, '右下角显示当前浏览器与连接状态。')]),
              h('input', {
                type: 'checkbox',
                checked: !!aiSettings.value?.showIndicator,
                disabled: busy.value || !enabled(),
                onChange: toggleIndicator,
              }),
            ]),
            h('div', { class: 'xtab-ai-row' }, [
              h('span', null, [h('p', null, '桥接端口'), h('p', { class: 'd-sub' }, '修改后自动生效，AI 桥接需使用同一端口。')]),
              h('div', { class: 'xtab-ai-port' }, [
                h('input', {
                  value: portInput.value,
                  inputmode: 'numeric',
                  'aria-label': '桥接端口',
                  'aria-invalid': !!portError.value,
                  'aria-describedby': portError.value ? 'xtab-ai-port-error' : undefined,
                  onInput: queuePort,
                  onFocus: () => {
                    portEditing.value = true
                  },
                  onBlur: () => {
                    portEditing.value = false
                    void savePort()
                  },
                }),
              ]),
            ]),
            portError.value ? h('p', { id: 'xtab-ai-port-error', class: 'xtab-ai-error', role: 'alert' }, portError.value) : null,
            browsers().length
              ? h('div', { class: 'xtab-ai-browsers' }, [
                  h('p', { class: 'xtab-ai-browsers-title' }, '已连接的浏览器'),
                  ...browsers().map((item) =>
                    h('div', { class: 'xtab-ai-browser-item' }, [
                      h('span', { class: 'xtab-ai-dot ' + (item.id === aiState.value?.browser?.id ? 'is-online' : 'is-waiting') }),
                      h('span', null, String(item.label || '') + (item.version ? ' ' + item.version : '')),
                      h('em', null, (item.kind === 'web' ? '网页版' : '扩展') + ' · ' + (item.transport === 'http' ? 'HTTP' : 'WebSocket')),
                    ]),
                  ),
                ])
              : null,
            h('section', { class: 'xtab-ai-prompt', 'aria-label': 'AI 接入提示词' }, [
              h('div', { class: 'xtab-ai-prompt-heading' }, [
                h('h4', null, '接入提示词'),
                h(
                  'button',
                  {
                    type: 'button',
                    class: 'xtab-ai-secondary xtab-ai-copy',
                    'aria-label': '复制 AI 安装提示词',
                    title: copied.value ? '已复制' : '复制提示词',
                    onClick: copyPrompt,
                  },
                  // 图标反馈复制结果，保留按钮名称供键盘和读屏访问。
                  [h(copied.value ? Check : Copy, { size: 16, 'aria-hidden': 'true' })],
                ),
              ]),
              h('p', { class: 'xtab-ai-prompt-body' }, [
                '请阅读 ',
                h('a', { href: installUrl, target: '_blank', rel: 'noopener noreferrer' }, installUrl),
                promptSuffix(),
              ]),
            ]),
            error.value ? h('p', { class: 'xtab-ai-error', role: 'alert' }, error.value) : null,
          ]),
        ]),
      ])
  },
}
