<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, provide, reactive, ref, shallowRef, watch } from 'vue'
import type { Desktop, Json } from '../native-model'
import { requestDesktopReset } from './settings-reset'
import { version } from '../../package.json'
import SettingsIcon from './settings-icon.js'
import SettingsSidebar from './settings-sidebar.js'
import SettingsOpen from './settings-open.js'
import SettingsAccount from './settings-account.js'
import SettingsAi from './settings-ai.js'
import { Bot, LayoutGrid } from 'lucide-vue-next'
import SettingsAbout from './settings-about.js'
import SettingsTheme from './settings-theme.vue'
import SettingsWallpaper from './settings-wallpaper.vue'
import SettingsLogo from './settings-logo.vue'
import { SettingsToggle } from './settings-controls'
import './settings.css'

const props = defineProps<{
  desktop: Desktop
  initialTab?: string
  defaults?: Desktop
  wallpaperCategories?: { id: string; name: string }[]
  service?: (name: string, params: Record<string, unknown>) => Promise<unknown>
}>()
const emit = defineEmits<{
  change: [snapshot: Desktop]
  close: []
  backup: []
  accountMount: [target: HTMLElement | null]
  wallpaper: []
}>()
const tabs = [
  { name: '账号与同步', p: '账号登录、云同步、备份恢复与重置', id: 'account' },
  { name: '图标', p: '图标样式、间距与打开方式', id: 'icon' },
  { name: '桌面外观', p: '主题与侧边栏', id: 'layout' },
  { name: '壁纸设置', p: '壁纸、遮罩与轮换', id: 'wallpaper' },
  { name: 'AI 连接', p: '连接状态、配对与桥接设置', id: 'ai' },
  { name: '关于', p: '', id: 'about' },
]
/** 旧侧边栏入口指向桌面外观；宿主切换入口时同步当前设置页。 */
function resolveTab(tab?: string) {
  if (tab === 'sidebar') return 'layout'
  return tabs.some((item) => item.id === tab) ? tab! : 'account'
}
const active = ref(resolveTab(props.initialTab))
watch(
  () => props.initialTab,
  (tab) => {
    active.value = resolveTab(tab)
  },
)
const current = computed(() => tabs.find((tab) => tab.id === active.value)!)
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
for (const key of ['icon', 'open', 'theme', 'time', 'sidebar', 'wallpaper']) section(key)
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
  await nextTick()
  if (content.value) content.value.scrollTop = 0
})
/** 备份、账号与壁纸操作由可信宿主接管，认证凭据不经过桌面配置。 */
function open(panel: string, target?: HTMLElement) {
  if (panel === 'account-mount') emit('accountMount', target || null)
  else if (panel === 'account-unmount') emit('accountMount', null)
  else if (panel === 'backup') emit('backup')
}
/** 保留原版“设置”和“图标”两种重置范围，确认由子页完成。 */
async function reset(kind: 'base' | 'icon') {
  // 重置设置只清本机缓存并刷新，由启动流程重建默认桌面；重置图标仍换草稿快照。
  const snapshot = await requestDesktopReset(kind, draft.value, props.defaults, props.service)
  if (snapshot) draft.value = reactive(snapshot as object) as Desktop
}
provide('desktopSettingsContext', {
  open,
  reset,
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
})
onBeforeUnmount(() => {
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
            ><!-- 顶部固定展示产品名与版本，分区标题由左侧标签高亮承担。 -->
            <h3 data-xtab-settings class="d-main"
              >xTab 新标签页 <span data-xtab-settings class="xtab-settings-version">v{{ version }}</span></h3
            ><p v-if="current.p" data-xtab-settings class="text-xs d-sub mt-1">{{ current.p }}</p></div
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
            <div data-xtab-settings class="d-layout-aside d-scrollbar-hide setting-aside">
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
                  '--target-top': `${tabs.findIndex((tab) => tab.id === active) * 48}px`,
                  '--height': '40px',
                }"
              >
                <span data-xtab-tabs class="d-tabs-active"></span>
                <li
                  v-for="tab in tabs"
                  :key="tab.id"
                  data-xtab-tabs
                  :class="['d-tabs-item', { active: active === tab.id }]"
                  :name="tab.name"
                  tabindex="0"
                  @click="active = tab.id"
                  @keydown.enter="active = tab.id"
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
              <SettingsWallpaper
                v-else-if="active === 'wallpaper'"
                :data="section('wallpaper')"
                :categories="wallpaperCategories"
                @wallpaper="emit('wallpaper')"
              />
              <SettingsAbout v-else-if="active === 'about'" />
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
