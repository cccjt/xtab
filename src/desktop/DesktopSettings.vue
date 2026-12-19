<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, provide, reactive, ref, shallowRef, watch } from 'vue'
import type { Desktop, Json } from '../native-model'
import { requestClearSettings, requestResetAccount, type ClearSettingsOptions } from './settings-reset'
import { version } from '../../package.json'
import SettingsIcon from './settings-icon.js'
import SettingsSidebar from './settings-sidebar.js'
import SettingsOpen from './settings-open.js'
import SettingsAccount from './settings-account.js'
import SettingsAi from './settings-ai.js'
import { Bot, LayoutGrid } from 'lucide-vue-next'
import SettingsAbout from './settings-about.js'
import SettingsFeedback from './settings-feedback.vue'
import SettingsTheme from './settings-theme.vue'
import SettingsLogo from './settings-logo.vue'
import { SettingsToggle } from './settings-controls'
import './settings.css'

const props = defineProps<{
  desktop: Desktop
  initialTab?: string
  defaults?: Desktop
  service?: (name: string, params: Record<string, unknown>) => Promise<unknown>
}>()
const emit = defineEmits<{
  change: [snapshot: Desktop]
  close: []
  backup: []
  accountMount: [target: HTMLElement | null]
}>()
const tabs = [
  { name: '账号与同步', p: '账号登录、云同步、备份恢复与重置', id: 'account' },
  { name: '图标', p: '图标样式、间距与打开方式', id: 'icon' },
  { name: '桌面外观', p: '主题与侧边栏', id: 'layout' },
  { name: 'AI 连接', p: '连接状态、配对与桥接设置', id: 'ai' },
  { name: '关于', p: '', id: 'about' },
  // 用户反馈放在「关于」之后，承载反馈提交与客服回复结果。
  { name: '用户反馈', p: '', id: 'feedback' },
]
/** 旧侧边栏入口指向桌面外观；窄屏隐藏 AI 连接分区，从其它入口带入时回到账号与同步。 */
function resolveTab(tab?: string) {
  if (tab === 'sidebar') return 'layout'
  const next = tabs.some((item) => item.id === tab) ? tab! : 'account'
  return narrow.value && next === 'ai' ? 'account' : next
}
/** 窄屏（≤720px）铺满视口，左侧分区菜单收成标题栏按钮打开的抽屉。 */
const narrow = ref(typeof window !== 'undefined' && window.innerWidth <= 720)
const menuOpen = ref(false)
const visibleTabs = computed(() => tabs.filter((tab) => !(narrow.value && tab.id === 'ai')))
const active = ref(resolveTab(props.initialTab))
const activeTabName = computed(() => visibleTabs.value.find((tab) => tab.id === active.value)?.name || '设置')
/** 窄屏选择分区后自动收起抽屉；宽屏保持常驻菜单。 */
function selectTab(id: string) {
  active.value = id
  menuOpen.value = false
}
watch(
  () => props.initialTab,
  (tab) => {
    active.value = resolveTab(tab)
  },
)
const draft = shallowRef<Desktop>(reactive(clone(props.desktop) as object) as Desktop)
const dialog = ref<HTMLElement>()
const content = ref<HTMLElement>()
let previousFocus: HTMLElement | null = null
let lastReceived = JSON.stringify(props.desktop)
/** 桌面只在本地草稿中编辑，保证父级传入对象不被叶子组件直接修改。 */
function clone(value: Desktop): Desktop {
  return JSON.parse(JSON.stringify(value)) as Desktop
}
/** 补齐空分区时仅作用于草稿，不写用户缓存。 */
function section(key: string): Record<string, Json> {
  const value = draft.value.baseConfig[key]
  if (!value || typeof value !== 'object' || Array.isArray(value)) draft.value.baseConfig[key] = {}
  return draft.value.baseConfig[key] as Record<string, Json>
}
for (const key of ['icon', 'open', 'theme', 'sidebar', 'wallpaper']) section(key)
watch(
  () => props.desktop,
  (value) => {
    const next = JSON.stringify(value)
    if (next === lastReceived) return
    lastReceived = next
    if (next !== JSON.stringify(draft.value)) draft.value = reactive(clone(value) as object) as Desktop
  },
  { deep: true },
)
watch(
  draft,
  (value) => {
    const next = JSON.stringify(value)
    if (next !== lastReceived) {
      lastReceived = next
      emit('change', clone(value))
    }
  },
  { deep: true },
)
watch(active, async () => {
  menuOpen.value = false
  await nextTick()
  if (content.value) content.value.scrollTop = 0
})
/** 视口跨过窄屏断点时关闭抽屉；回到宽屏恢复常驻菜单。 */
function syncNarrow() {
  const next = typeof window !== 'undefined' && window.innerWidth <= 720
  if (next === narrow.value) return
  narrow.value = next
  if (!next) menuOpen.value = false
  if (next && active.value === 'ai') active.value = 'account'
}
/** 备份与账号操作由可信宿主接管，认证凭据不经过桌面配置。 */
function open(panel: string, target?: HTMLElement) {
  if (panel === 'account-mount') emit('accountMount', target || null)
  else if (panel === 'account-unmount') emit('accountMount', null)
  else if (panel === 'backup') emit('backup')
}
/** 清空设置只清本机缓存并刷新；重置账号交由宿主同时清理本地与云端数据。 */
async function clearSettings(options: ClearSettingsOptions) {
  await requestClearSettings(options, props.service)
}
/** 重置账号成功后由宿主刷新页面，桌面将重新按默认配置构建。 */
async function resetAccount() {
  await requestResetAccount(props.service)
}
/** 反馈页未登录时跳转到账号页完成登录，不在反馈页内嵌登录表单。 */
function openTab(tab: string) {
  active.value = resolveTab(tab)
}
provide('desktopSettingsContext', {
  open,
  clearSettings,
  resetAccount,
  openTab,
  get canReset() {
    return !!props.defaults || !!props.service
  },
  get service() {
    return props.service
  },
})
/** 弹层禁 Esc，Tab 焦点限制在对话框内，与原版显式关闭行为一致。 */
function keydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.stopPropagation()
    return
  }
  if (event.key !== 'Tab' || !dialog.value) return
  const focusable = [
    ...dialog.value.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), a[href], [tabindex="0"]',
    ),
  ].filter((element) => element.getClientRects().length)
  const first = focusable[0],
    last = focusable.at(-1)
  if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.value)) {
    event.preventDefault()
    last?.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first?.focus()
  }
}
/** 点击遮罩空白处关闭设置；按下位置在弹窗内（含拖选文本）时不触发。 */
function backdrop(event: PointerEvent) {
  if (event.button !== 0 || !(event.target instanceof Node)) return
  if (dialog.value?.contains(event.target)) return
  emit('close')
}
onMounted(() => {
  previousFocus = document.activeElement as HTMLElement
  dialog.value?.focus()
  window.addEventListener('resize', syncNarrow)
})
onBeforeUnmount(() => {
  window.removeEventListener('resize', syncNarrow)
  emit('accountMount', null)
  previousFocus?.focus()
})
</script>

<template>
  <!-- 保留原版遮罩、header/body 和侧边标签 DOM；右上角 X 或点击遮罩关闭。 -->
  <div
    class="el-overlay setting-modal xtab-settings-modal el-modal-dialog"
    style="z-index: 2003"
    @keydown="keydown"
    @pointerdown.stop="backdrop"
    @contextmenu.stop
    @wheel.stop
  >
    <div
      role="dialog"
      aria-modal="true"
      aria-label="设置"
      aria-describedby="own-settings-content"
      class="el-overlay-dialog"
      style="display: flex"
    >
      <div ref="dialog" class="el-dialog is-align-center" tabindex="-1" with-header="true" style="--el-dialog-width: 840px">
        <header class="el-dialog__header"
          ><div data-xtab-settings class="xtab-settings-heading"
            ><!-- 宽屏展示产品名与版本；窄屏展示汉堡按钮与当前分区名，点击汉堡打开抽屉菜单。 -->
            <button
              v-if="narrow"
              data-xtab-settings
              type="button"
              class="xtab-settings-menu-toggle"
              :aria-expanded="menuOpen"
              aria-controls="own-settings-menu"
              aria-label="设置分区菜单"
              @click="menuOpen = !menuOpen"
              ><svg
                data-xtab-settings
                xmlns="http://www.w3.org/2000/svg"
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path d="M4 6h16"></path>
                <path d="M4 12h16"></path>
                <path d="M4 18h16"></path></svg></button
            ><h3 data-xtab-settings class="d-main"
              ><template v-if="narrow">{{ activeTabName }}</template
              ><template v-else
                >xTab 新标签页 <span data-xtab-settings class="xtab-settings-version">v{{ version }}</span></template
              ></h3></div
          ><SettingsLogo
        /></header>
        <div id="own-settings-content" class="el-dialog__body">
          <button
            data-xtab-settings
            type="button"
            aria-label="关闭设置"
            class="setting-close size-9 d-flex-center text-center absolute top-0 f18 text-white"
            @click="emit('close')"
            ><i data-xtab-settings class="icon-rotate d-icon f20 text-white"
              ><svg
                data-xtab-settings
                xmlns="http://www.w3.org/2000/svg"
                width="24"
                height="24"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                class="tabler-icon tabler-icon-x d-middle"
              >
                <path d="M18 6l-12 12"></path>
                <path d="M6 6l12 12"></path></svg></i
          ></button>
          <div data-xtab-settings class="d-layout mask-shadow xtab-settings-layout">
            <!-- 窄屏抽屉打开时用遮罩接管点击，避免误触内容区。 -->
            <div v-if="narrow && menuOpen" class="xtab-settings-drawer-backdrop" @click="menuOpen = false"></div>
            <div
              id="own-settings-menu"
              data-xtab-settings
              class="d-layout-aside d-scrollbar-hide setting-aside"
              :class="{ 'is-drawer-open': narrow && menuOpen }"
            >
              <ul
                data-xtab-tabs
                data-xtab-settings
                class="d-tabs relative"
                :style="{
                  width: '120px',
                  margin: '0px 10px',
                  '--padding': '8px 10px',
                  '--bg-radius': '12px',
                  '--active-bg': 'color-mix(in srgb, var(--primary-color, #1890ff) 10%, transparent)',
                  '--target-top': `${visibleTabs.findIndex((tab) => tab.id === active) * 48}px`,
                  '--height': '40px',
                }"
              >
                <span data-xtab-tabs class="d-tabs-active"></span>
                <li
                  v-for="tab in visibleTabs"
                  :key="tab.id"
                  data-xtab-tabs
                  :class="['d-tabs-item', { active: active === tab.id }]"
                  :name="tab.name"
                  tabindex="0"
                  @click="selectTab(tab.id)"
                  @keydown.enter="selectTab(tab.id)"
                  ><div data-xtab-settings class="setting-aside-item d-flex-y"
                    ><span data-xtab-settings class="item-icon size-6"
                      ><Bot v-if="tab.id === 'ai'" :size="24" class="text-white" aria-hidden="true" /><img
                        v-else
                        data-xtab-settings
                        class="w-full h-full"
                        :src="`/media/setting/icon_${tab.id}.svg`"
                        alt="" /></span
                    ><div data-xtab-settings class="ml-1 setting-tab-text"
                      ><h5 data-xtab-settings class="f13 d-main item-title">{{ tab.name }}</h5></div
                    ></div
                  ></li
                >
              </ul>
            </div>
            <div ref="content" data-xtab-settings class="d-layout-content setting-content f13 d-main d-scrollbar-hide">
              <SettingsAccount v-if="active === 'account'" />
              <SettingsAi v-else-if="active === 'ai'" />
              <div v-else-if="active === 'icon'" class="xtab-appearance-settings xtab-icon-settings">
                <SettingsIcon :data="section('icon')" />
                <section class="xtab-appearance-section" aria-label="图标布局"
                  ><h3 class="xtab-appearance-title">图标布局</h3
                  ><div class="setting-panel xtab-settings-panel"
                    ><div class="xtab-settings-block"
                      ><span class="xtab-settings-block-icon" aria-hidden="true"><LayoutGrid :size="20" /></span
                      ><div class="xtab-settings-block-text"
                        ><p class="xtab-settings-block-title">自动换行</p
                        ><p class="xtab-settings-block-desc">图标超出可视区域时自动换行排列。</p></div
                      ><div class="xtab-settings-block-control"
                        ><SettingsToggle
                          :model-value="section('icon').autoWrap !== false"
                          label="自动换行"
                          @update:model-value="section('icon').autoWrap = $event" /></div></div></div
                ></section>
                <section class="xtab-appearance-section" aria-label="打开方式"
                  ><h3 class="xtab-appearance-title">打开方式</h3><SettingsOpen :data="section('open')"
                /></section>
              </div>
              <div v-else-if="active === 'layout'" class="xtab-appearance-settings"
                ><SettingsTheme :data="section('theme')" /><!-- 搜索栏外观与引擎已移入搜索组件自己的「搜索设置」。 -->
                <section class="xtab-appearance-section" aria-label="侧边栏"
                  ><h3 class="xtab-appearance-title">侧边栏</h3><SettingsSidebar :data="section('sidebar')" /></section
              ></div>
              <SettingsAbout v-else-if="active === 'about'" />
              <SettingsFeedback v-else-if="active === 'feedback'" />
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
