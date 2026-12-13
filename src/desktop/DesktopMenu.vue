<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

/** 菜单项：key 用于回调区分，danger 用于删除类操作。 */
export interface DesktopMenuItem {
  key: string
  label: string
  danger?: boolean
  /** 在该项上方绘制分隔线，用于区分操作分组。 */
  divider?: boolean
  /** 不可用项保留展示但不响应点击，例如未选中文字时的剪切/复制。 */
  disabled?: boolean
  icon?: string
  title?: string
}

const props = defineProps<{
  x: number
  y: number
  items: DesktopMenuItem[]
  home?: boolean
  size?: { cols: number; rows: number; minCols?: number; minRows?: number; maxCols: number; maxRows: number }
}>()
const emit = defineEmits<{ select: [key: string]; close: []; resize: [axis: 'cols' | 'rows', value: number] }>()

/** 滑块值、范围、进度和读屏文本共用限界结果，兼容普通图标的一格下限。 */
const sliders = computed(() =>
  (['cols', 'rows'] as const).map((axis) => {
    const size = props.size
    const min = (axis === 'cols' ? size?.minCols : size?.minRows) ?? 1
    const max = Math.max(min, (axis === 'cols' ? size?.maxCols : size?.maxRows) ?? 1)
    const value = Math.max(min, Math.min(max, size?.[axis] ?? min))
    return { axis, min, max, value, progress: max > min ? ((value - min) / (max - min)) * 100 : 0 }
  }),
)

/** 菜单使用参考运行时 Tabler 图标的原始路径。 */
const paths: Record<string, string[]> = {
  // 固定/取消固定沿用菜单的线性图标风格。
  pin: ['M16 3l5 5', 'M9 7l8 8', 'M19 6l-5 5', 'M7 9l-4 4l8 8l4 -4', 'M3 21l4 -4'],
  unpin: ['M3 3l18 18', 'M16 3l5 5', 'M19 6l-5 5', 'M7 9l-4 4l8 8l4 -4', 'M3 21l4 -4'],
  open: ['M12 6h-6a2 2 0 0 0 -2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2 -2v-6', 'M11 13l9 -9', 'M15 4h5v5'],
  layout: [
    'M4 6a2 2 0 0 1 2 -2h2a2 2 0 0 1 2 2v1a2 2 0 0 1 -2 2h-2a2 2 0 0 1 -2 -2l0 -1',
    'M4 15a2 2 0 0 1 2 -2h2a2 2 0 0 1 2 2v3a2 2 0 0 1 -2 2h-2a2 2 0 0 1 -2 -2l0 -3',
    'M14 6a2 2 0 0 1 2 -2h2a2 2 0 0 1 2 2v3a2 2 0 0 1 -2 2h-2a2 2 0 0 1 -2 -2l0 -3',
    'M14 17a2 2 0 0 1 2 -2h2a2 2 0 0 1 2 2v1a2 2 0 0 1 -2 2h-2a2 2 0 0 1 -2 -2l0 -1',
  ],
  edit: [
    'M7 7h-1a2 2 0 0 0 -2 2v9a2 2 0 0 0 2 2h9a2 2 0 0 0 2 -2v-1',
    'M20.385 6.585a2.1 2.1 0 0 0 -2.97 -2.97l-8.415 8.385v3h3l8.385 -8.415',
    'M16 5l3 3',
  ],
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
  // 搜索框右键的常用文本操作。
  cut: [
    'M6 6m-3 0a3 3 0 1 0 6 0a3 3 0 1 0 -6 0',
    'M6 18m-3 0a3 3 0 1 0 6 0a3 3 0 1 0 -6 0',
    'M8.12 8.12L12 12',
    'M20 4L8.12 15.88',
    'M14.47 14.48L20 20',
    'M8.12 15.88L12 12',
  ],
  copy: [
    'M7 7m0 2.667a2.667 2.667 0 0 1 2.667 -2.667h8.666a2.667 2.667 0 0 1 2.667 2.667v8.666a2.667 2.667 0 0 1 -2.667 2.667h-8.666a2.667 2.667 0 0 1 -2.667 -2.667z',
    'M4.012 16.737a2.005 2.005 0 0 1 -1.012 -1.737v-10c0 -1.1 .9 -2 2 -2h10c.75 0 1.158 .385 1.5 1',
  ],
  paste: [
    'M9 5h-2a2 2 0 0 0 -2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2 -2v-12a2 2 0 0 0 -2 -2h-2',
    'M9 3m0 2a2 2 0 0 1 2 -2h2a2 2 0 0 1 2 2v0a2 2 0 0 1 -2 2h-2a2 2 0 0 1 -2 -2z',
    'M9 12l6 0',
    'M9 16l4 0',
  ],
  'select-all': [
    'M8 8m0 1a1 1 0 0 1 1 -1h6a1 1 0 0 1 1 1v6a1 1 0 0 1 -1 1h-6a1 1 0 0 1 -1 -1z',
    'M4 8v-2a2 2 0 0 1 2 -2h2',
    'M4 16v2a2 2 0 0 0 2 2h2',
    'M16 4h2a2 2 0 0 1 2 2v2',
    'M16 20h2a2 2 0 0 0 2 -2v-2',
  ],
  clear: ['M18 6l-12 12', 'M6 6l12 12'],
  search: ['M10 10m-7 0a7 7 0 1 0 14 0a7 7 0 1 0 -14 0', 'M21 21l-6 -6'],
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

/** 沿用原版 click 关闭：框选会取消 pointerdown，抑制兼容 mousedown。 */
function onDocumentClick(event: MouseEvent) {
  if (root.value && !root.value.contains(event.target as Node)) emit('close')
}
function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') emit('close')
}
/** 原版用布局尺寸贴边，避免弹出缩放动画影响测量；重复右键也重新定位。 */
async function position() {
  await nextTick()
  const element = root.value
  if (!element) return
  left.value = Math.min(props.x, innerWidth - element.offsetWidth)
  top.value = Math.min(props.y, innerHeight - element.offsetHeight)
}
watch(() => [props.x, props.y, props.items], position, { flush: 'post' })
onMounted(() => {
  void position()
  document.addEventListener('click', onDocumentClick)
  document.addEventListener('keydown', onKeydown)
})
onBeforeUnmount(() => {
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
        :class="{ hover: item.key !== 'layout' && !item.disabled, disabled: !!item.disabled }"
        :aria-disabled="item.disabled || undefined"
        @click="!item.disabled && item.key !== 'layout' && emit('select', item.key)"
      >
        <!-- 空白菜单的图标在文字右侧，布局项另有一层操作容器；不能套用图标菜单节点。 -->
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
                <path v-for="path in paths[item.icon || item.key]" :key="path" :d="path" /></svg></i></span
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
              <path v-for="path in paths[item.icon || item.key]" :key="path" :d="path" /></svg></i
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
              <path v-for="path in paths[item.icon || item.key] || paths.edit" :key="path" :d="path" /></svg
          ></i>
          {{ ' ' + item.label + ' ' }}
        </template>
        <div v-if="item.key === 'layout' && size" class="xtab-size-controls" @click.stop @pointerdown.stop>
          <label v-for="slider in sliders" :key="slider.axis" class="xtab-size-slider"
            ><span>{{ slider.axis === 'cols' ? '宽度' : '高度' }}</span
            ><input
              type="range"
              :min="slider.min"
              :max="slider.max"
              step="1"
              :value="slider.value"
              :aria-label="slider.axis === 'cols' ? '图标宽度' : '图标高度'"
              :aria-valuetext="`${slider.value} 格，范围 ${slider.min}–${slider.max} 格`"
              :style="{
                '--xtab-progress': slider.progress + '%',
              }"
              @input="emit('resize', slider.axis, Number(($event.target as HTMLInputElement).value))"
            /><output>{{ slider.value }}</output></label
          >
        </div>
      </li>
    </template>
  </ul>
</template>
