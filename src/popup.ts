import { createApp, h, onBeforeUnmount, onMounted, ref, type VNode } from 'vue'
import './style.css'

interface MenuOption {
  value: string
  label: string
}

interface MenuControl {
  type: 'select' | 'number'
  value: string | number
  options?: MenuOption[]
  min?: number
  max?: number
  step?: number
  unit?: string
}

interface MenuItem {
  command: number
  label: string
  control?: MenuControl
}

interface RuntimeError {
  message: string
  time: number
}

interface PluginView {
  id: string
  name: string
  version: string
  siteDisabled: boolean
  menus: MenuItem[]
  errors: RuntimeError[]
}

interface PopupState {
  capability: { available: boolean; reason: string }
  host: string
  plugins: PluginView[]
}

/** 工具栏入口使用显式扩展 URL 打开桌面及对应面板。 */
function open(panel = '') {
  const url = chrome.runtime.getURL('newtab.html') + (panel ? '#' + panel : '')
  void chrome.tabs.create({ url })
  window.close()
}

/** 通过后台网页插件服务读写当前标签页状态，错误统一转为可读消息。 */
async function service<T>(action: string, params: Record<string, unknown> = {}): Promise<T> {
  const result = await chrome.runtime.sendMessage({ type: 'pagePlugin', action, params })
  if (!result?.ok) throw Error(result?.error || '网页插件服务暂不可用')
  return result.data as T
}

createApp({
  setup() {
    const state = ref<PopupState | null>(null)
    const loading = ref(true)
    const loadError = ref('')
    const actionError = ref('')
    const notice = ref('')
    const expanded = ref<Record<string, boolean>>({})
    let tabId: number | null = null
    let refreshTimer: ReturnType<typeof setTimeout> | undefined
    let disposed = false

    /** 读取当前活动标签页匹配的网页插件、设置菜单与运行错误。 */
    async function load(): Promise<void> {
      try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
        if (!tab || typeof tab.id !== 'number') {
          state.value = null
          loadError.value = '无法读取当前标签页'
          return
        }
        tabId = tab.id
        const next = await service<PopupState>('popupState', { tabId })
        if (disposed) return
        state.value = next
        loadError.value = ''
      } catch (reason) {
        if (!disposed) loadError.value = reason instanceof Error ? reason.message : '网页插件状态加载失败'
      } finally {
        if (!disposed) loading.value = false
      }
    }

    /** 菜单或错误回执写入会话存储后自动刷新，插件切换设置无需重新打开面板。 */
    function scheduleReload(): void {
      clearTimeout(refreshTimer)
      refreshTimer = setTimeout(() => void load(), 80)
    }

    const onStorageChanged = (changes: Record<string, unknown>, area: string): void => {
      if (area === 'local' && Object.hasOwn(changes || {}, 'pagePlugins')) scheduleReload()
      if (area === 'session' && Object.keys(changes || {}).some((key) => key.startsWith('pp:menu:') || key.startsWith('pp:error:')))
        scheduleReload()
    }

    async function toggleSite(plugin: PluginView, disabled: boolean): Promise<void> {
      if (tabId === null) return
      try {
        const next = await service<PopupState>('siteToggle', { id: plugin.id, disabled, tabId })
        if (disposed) return
        state.value = next
        actionError.value = ''
        notice.value = '已更新本站启停，刷新页面后生效'
      } catch (reason) {
        actionError.value = reason instanceof Error ? reason.message : '保存失败'
      }
    }

    /** 执行组件通过 GM_registerMenuCommand 登记的设置命令。 */
    async function runCommand(plugin: PluginView, menu: MenuItem, value?: string | number): Promise<void> {
      if (tabId === null) return
      try {
        await service('command', { tabId, pluginId: plugin.id, command: menu.command, ...(value === undefined ? {} : { value }) })
        if (disposed) return
        actionError.value = ''
        scheduleReload()
      } catch (reason) {
        if (disposed) return
        actionError.value = reason instanceof Error ? reason.message : '设置失败'
        scheduleReload()
      }
    }

    function toggleExpanded(id: string): void {
      expanded.value = { ...expanded.value, [id]: !expanded.value[id] }
    }

    function pluginBody(plugin: PluginView): VNode {
      const items: VNode[] = []
      for (const menu of plugin.menus) {
        const control = menu.control
        if (control?.type === 'number') {
          const original = control.value
          items.push(
            h('label', { class: 'popup-setting-row', key: menu.command }, [
              h('span', null, menu.label),
              h('span', { class: 'popup-setting-number' }, [
                h('input', {
                  type: 'number',
                  min: String(control.min),
                  max: String(control.max),
                  step: String(control.step || 1),
                  value: String(control.value),
                  onChange: (event: Event) => {
                    const input = event.target as HTMLInputElement
                    if (!input.checkValidity() || !input.value.trim()) {
                      input.reportValidity()
                      input.value = String(original)
                      return
                    }
                    void runCommand(plugin, menu, Number(input.value))
                  },
                  onKeydown: (event: KeyboardEvent) => {
                    if (event.key === 'Enter') (event.target as HTMLInputElement).blur()
                  },
                }),
                h('span', null, control.unit || ''),
              ]),
            ]),
          )
          continue
        }
        if (control?.type === 'select') {
          items.push(
            h('label', { class: 'popup-setting-row', key: menu.command }, [
              h('span', null, menu.label),
              h(
                'select',
                {
                  value: String(control.value),
                  onChange: (event: Event) => void runCommand(plugin, menu, (event.target as HTMLSelectElement).value),
                },
                (control.options || []).map((option) => h('option', { value: option.value }, option.label)),
              ),
            ]),
          )
          continue
        }
        items.push(
          h(
            'button',
            {
              type: 'button',
              class: 'popup-menu-button',
              key: menu.command,
              onClick: () => void runCommand(plugin, menu),
            },
            menu.label,
          ),
        )
      }
      if (!plugin.menus.length) items.push(h('p', { class: 'popup-empty' }, '该组件暂无设置'))
      if (plugin.errors.length) {
        const latest = plugin.errors[plugin.errors.length - 1]!
        items.push(h('p', { class: 'popup-error' }, `运行出错（${plugin.errors.length}）：${latest.message}`))
      }
      return h('div', { class: 'popup-plugin-body' }, items)
    }

    function pluginRow(plugin: PluginView): VNode {
      const open = !!expanded.value[plugin.id]
      const head: VNode[] = [
        h(
          'button',
          {
            type: 'button',
            class: 'popup-plugin-title',
            'aria-expanded': String(open),
            'aria-label': `${plugin.name}设置`,
            onClick: () => toggleExpanded(plugin.id),
          },
          [h('strong', null, plugin.name), h('em', null, 'v' + plugin.version)],
        ),
      ]
      if (plugin.siteDisabled) {
        head.push(
          h('span', { class: 'popup-plugin-off' }, '已在本站停用'),
          h('button', { type: 'button', class: 'popup-link', onClick: () => void toggleSite(plugin, false) }, '恢复'),
        )
      } else {
        head.push(h('button', { type: 'button', class: 'popup-link', onClick: () => void toggleSite(plugin, true) }, '本站停用'))
      }
      return h('div', { class: 'popup-plugin', key: plugin.id }, [
        h('div', { class: 'popup-plugin-head' }, head),
        open ? pluginBody(plugin) : null,
      ])
    }

    onMounted(() => {
      void load()
      chrome.storage?.onChanged?.addListener(onStorageChanged)
    })

    onBeforeUnmount(() => {
      disposed = true
      clearTimeout(refreshTimer)
      chrome.storage?.onChanged?.removeListener(onStorageChanged)
    })

    return () => {
      const current = state.value
      const activeCount = current ? current.plugins.filter((plugin) => !plugin.siteDisabled).length : 0
      const errorText = actionError.value || loadError.value
      return h('div', { class: 'popup' }, [
        h('div', { class: 'popup-brand' }, [h('span', { class: 'brand-mark' }, 'x'), h('strong', 'xTab'), h('small', '新标签页')]),
        h('p', '让每一次打开，都成为新的开始。'),
        h('section', { class: 'popup-plugins' }, [
          h('div', { class: 'popup-plugins-head' }, [
            h('strong', null, current ? `本页网页插件（${activeCount}）` : '本页网页插件'),
            current?.host ? h('small', { title: current.host }, current.host) : null,
          ]),
          loading.value ? h('p', { class: 'popup-empty' }, '正在读取网页插件…') : null,
          errorText ? h('p', { class: 'popup-error' }, errorText) : null,
          notice.value ? h('p', { class: 'popup-hint' }, notice.value) : null,
          current && !current.capability.available ? h('p', { class: 'popup-hint' }, current.capability.reason) : null,
          ...(current?.plugins.length
            ? current.plugins.map(pluginRow)
            : !loading.value
              ? [h('p', { class: 'popup-empty' }, '当前页面没有生效的网页插件')]
              : []),
        ]),
        h('button', { class: 'primary', onClick: () => open() }, '打开我的桌面 ↗'),
        h('div', { class: 'button-row' }, [
          h('button', { onClick: () => open('history') }, '历史记录'),
          h('button', { onClick: () => open('account') }, '账号与同步'),
          h('button', { onClick: () => open('settings') }, '个性化设置'),
        ]),
      ])
    }
  },
}).mount('#app')
