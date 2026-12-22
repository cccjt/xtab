<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

/** 菜单项：key 用于回调区分，danger 用于删除类操作。 */
export interface DesktopMenuItem {
  key: string
  label: string
  danger?: boolean
  /** 在该项上方绘制分隔线，用于区分操作分组。 */
  divider?: boolean
  /** 不可用项保留展示但不响应点击，脚本卡片可据此禁用暂不可用的动作。 */
  disabled?: boolean
  icon?: string
  title?: string
}

const props = defineProps<{
  x: number
  y: number
  items: DesktopMenuItem[]
  home?: boolean
}>()
const emit = defineEmits<{ select: [key: string]; close: [] }>()

/** 菜单使用参考运行时 Tabler 图标的原始路径；键名与菜单项 key 或 item.icon 对应。 */
const paths: Record<string, string[]> = {
  // 移动：四向箭头（arrows-move）。
  move: ['M18 9l3 3l-3 3', 'M15 12h6', 'M6 9l-3 3l3 3', 'M3 12h6', 'M9 18l3 3l3 -3', 'M12 15v6', 'M15 6l-3 -3l-3 3', 'M12 3v6'],
  open: ['M12 6h-6a2 2 0 0 0 -2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2 -2v-6', 'M11 13l9 -9', 'M15 4h5v5'],
  edit: [
    'M7 7h-1a2 2 0 0 0 -2 2v9a2 2 0 0 0 2 2h9a2 2 0 0 0 2 -2v-1',
    'M20.385 6.585a2.1 2.1 0 0 0 -2.97 -2.97l-8.415 8.385v3h3l8.385 -8.415',
    'M16 5l3 3',
  ],
  // 分享：三点连线（share）。
  share: [
    'M6 12m-3 0a3 3 0 1 0 6 0a3 3 0 1 0 -6 0',
    'M18 6m-3 0a3 3 0 1 0 6 0a3 3 0 1 0 -6 0',
    'M18 18m-3 0a3 3 0 1 0 6 0a3 3 0 1 0 -6 0',
    'M8.7 10.7l6.6 -3.4',
    'M8.7 13.3l6.6 3.4',
  ],
  // 修改尺寸：四角外扩箭头（arrows-maximize）。
  resize: ['M16 4l4 0l0 4', 'M14 10l6 -6', 'M8 20l-4 0l0 -4', 'M4 20l6 -6', 'M16 20l4 0l0 -4', 'M14 14l6 6', 'M8 4l-4 0l0 4', 'M4 4l6 6'],
  // 属性：信息圆（info-circle）。
  properties: ['M3 12a9 9 0 1 0 18 0a9 9 0 0 0 -18 0', 'M12 9h.01', 'M11 12h1v4h1'],
  remove: [
    'M4 7l16 0',
    'M10 11l0 6',
    'M14 11l0 6',
    'M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2 -2l1 -12',
    'M9 7v-3a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v3',
  ],
  add: ['M12 5l0 14', 'M5 12l14 0'],
  components: [5, 12, 19].flatMap((y) => [4, 11, 18].map((x) => `M${x} ${y}a1 1 0 1 0 2 0a1 1 0 1 0 -2 0`)),
  unlock: [
    'M5 13a2 2 0 0 1 2 -2h10a2 2 0 0 1 2 2v6a2 2 0 0 1 -2 2h-10a2 2 0 0 1 -2 -2l0 -6',
    'M11 16a1 1 0 1 0 2 0a1 1 0 0 0 -2 0',
    'M8 11v-5a4 4 0 0 1 8 0',
  ],
  lock: [
    'M5 13a2 2 0 0 1 2 -2h10a2 2 0 0 1 2 2v6a2 2 0 0 1 -2 2h-10a2 2 0 0 1 -2 -2v-6',
    'M11 16a1 1 0 1 0 2 0a1 1 0 0 0 -2 0',
    'M8 11v-4a4 4 0 1 1 8 0v4',
  ],
  wallpaper: [
    'M15 8h.01',
    'M3 6a3 3 0 0 1 3 -3h12a3 3 0 0 1 3 3v12a3 3 0 0 1 -3 3h-12a3 3 0 0 1 -3 -3v-12',
    'M3 16l5 -5c.928 -.893 2.072 -.893 3 0l5 5',
    'M14 14l1 -1c.928 -.893 2.072 -.893 3 0l3 3',
  ],
  settings: [
    'M19.875 6.27a2.225 2.225 0 0 1 1.125 1.948v7.284c0 .809 -.443 1.555 -1.158 1.948l-6.75 4.27a2.269 2.269 0 0 1 -2.184 0l-6.75 -4.27a2.225 2.225 0 0 1 -1.158 -1.948v-7.285c0 -.809 .443 -1.554 1.158 -1.947l6.75 -3.98a2.33 2.33 0 0 1 2.25 0l6.75 3.98h-.033',
    'M9 12a3 3 0 1 0 6 0a3 3 0 1 0 -6 0',
  ],
  release: ['M12 19h-7a2 2 0 0 1 -2 -2v-11a2 2 0 0 1 2 -2h4l3 3h7a2 2 0 0 1 2 2v6', 'M16 19h6'],
  // 原版打开：站点地球（world），与「在新标签页打开」的外链图标区分。
  'open-original': [
    'M3 12a9 9 0 1 0 18 0a9 9 0 0 0 -18 0',
    'M3.6 9h16.8',
    'M3.6 15h16.8',
    'M11.5 3a17 17 0 0 0 0 18',
    'M12.5 3a17 17 0 0 1 0 18',
  ],
  // 未登记图标（如脚本自定义菜单项）使用中性省略号，避免回退成铅笔误导为编辑。
  more: [5, 12, 19].map((x) => `M${x - 1} 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0`),
}
const iconNames: Record<string, string> = {
  add: 'plus',
  components: 'grid-dots',
  unlock: 'lock-open',
  lock: 'lock',
  wallpaper: 'photo',
  settings: 'settings-2',
}

const root = ref<HTMLElement>(),
  left = ref(props.x),
  top = ref(props.y)
/** 同一次打开只通知一次关闭；重复右键或换位置时在 watch 中重置。 */
let dismissed = false
function dismiss() {
  if (dismissed) return
  dismissed = true
  emit('close')
}
/** 失去焦点即关闭：任意位置按下、窗口失焦、组件 iframe 内按下都会走到这里。 */
function onPointerDown(event: PointerEvent) {
  if (root.value && !root.value.contains(event.target as Node)) dismiss()
}
function onWidgetPointerDown() {
  dismiss()
}
function onWindowBlur() {
  dismiss()
}
/** 沿用原版 click 关闭：框选会取消 pointerdown，抑制兼容 mousedown。 */
function onDocumentClick(event: MouseEvent) {
  if (root.value && !root.value.contains(event.target as Node)) dismiss()
}
function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') dismiss()
}
/** 原版用布局尺寸贴边，避免弹出缩放动画影响测量；重复右键也重新定位。 */
async function position() {
  await nextTick()
  const element = root.value
  if (!element) return
  left.value = Math.min(props.x, innerWidth - element.offsetWidth)
  top.value = Math.min(props.y, innerHeight - element.offsetHeight)
}
watch(
  () => [props.x, props.y, props.items],
  () => {
    dismissed = false
    void position()
  },
  { flush: 'post' },
)
onMounted(() => {
  void position()
  // 捕获阶段先于框选和组件事件执行，即使下层停止冒泡也能及时关闭菜单。
  window.addEventListener('pointerdown', onPointerDown, true)
  window.addEventListener('blur', onWindowBlur)
  document.addEventListener('xtab:widget-pointerdown', onWidgetPointerDown)
  document.addEventListener('click', onDocumentClick)
  document.addEventListener('keydown', onKeydown)
})
onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', onPointerDown, true)
  window.removeEventListener('blur', onWindowBlur)
  document.removeEventListener('xtab:widget-pointerdown', onWidgetPointerDown)
  document.removeEventListener('click', onDocumentClick)
  document.removeEventListener('keydown', onKeydown)
})
</script>
<template>
  <ul
    ref="root"
    class="animation d-contextmenu v-contextmenu fixed left-0 top-0"
    :style="{ left: left + 'px', top: top + 'px' }"
    @contextmenu.prevent
  >
    <template v-for="item in items" :key="item.key">
      <!-- 分组分隔线只占一行，不参与菜单项回调。 -->
      <li v-if="item.divider" class="d-contextmenu-divider" role="separator" aria-hidden="true" />
      <li
        :title="item.title"
        class="d-contextmenu-item"
        :class="{ hover: !item.disabled, danger: !!item.danger, disabled: !!item.disabled }"
        :aria-disabled="item.disabled || undefined"
        @click="!item.disabled && emit('select', item.key)"
      >
        <!-- 空白菜单的图标在文字右侧，普通图标菜单的图标在文字左侧；不能套用同一节点。 -->
        <span v-if="home" class="home-menu-item" :class="{ 'd-flex-between': ['toggle-layout', 'wallpaper'].includes(item.key) }"
          >{{ item.label + ' '
          }}<span v-if="item.key === 'toggle-layout'" class="d-flex"
            ><i :title="'切换为' + item.label" class="wall-icon d-flex-center d-icon"
              ><svg
                :class="'tabler-icon tabler-icon-' + (iconNames[item.icon || item.key] || item.icon || item.key)"
                width="24"
                height="24"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path v-for="path in paths[item.icon || item.key] || paths.more" :key="path" :d="path" /></svg></i></span
          ><i v-else class="item-icon d-icon"
            ><svg
              :class="'tabler-icon tabler-icon-' + (iconNames[item.icon || item.key] || item.icon || item.key)"
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path v-for="path in paths[item.icon || item.key] || paths.more" :key="path" :d="path" /></svg></i
        ></span>
        <template v-else
          ><i class="item-icon d-icon"
            ><svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path v-for="path in paths[item.icon || item.key] || paths.more" :key="path" :d="path" /></svg
          ></i>
          {{ ' ' + item.label + ' ' }}
        </template>
      </li>
    </template>
  </ul>
</template>
