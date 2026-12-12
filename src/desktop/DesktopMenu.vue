<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

/** 菜单项：key 用于回调区分，danger 用于删除类操作。 */
export interface DesktopMenuItem {
  key: string
  label: string
  danger?: boolean
  divider?: boolean
  icon?: string
}

const props = defineProps<{
  x: number
  y: number
  items: DesktopMenuItem[]
  size?: { cols: number; rows: number; maxCols: number; maxRows: number }
}>()
const emit = defineEmits<{ select: [key: string]; close: []; resize: [axis: 'cols' | 'rows', value: number] }>()

/** 菜单使用参考运行时 Tabler 图标的原始路径。 */
const paths: Record<string, string[]> = {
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
  release: ['M12 19h-7a2 2 0 0 1 -2 -2v-11a2 2 0 0 1 2 -2h4l3 3h7a2 2 0 0 1 2 2v6', 'M16 19h6'],
}

const root = ref<HTMLElement>(),
  left = ref(props.x),
  top = ref(props.y)

/** 点击菜单外或按 Esc 关闭，与系统菜单行为一致。 */
function onPointerDown(event: MouseEvent) {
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
  document.addEventListener('mousedown', onPointerDown)
  document.addEventListener('keydown', onKeydown)
})
onBeforeUnmount(() => {
  document.removeEventListener('mousedown', onPointerDown)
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
    <li
      v-for="item in items"
      :key="item.key"
      class="d-contextmenu-item"
      :class="{ hover: item.key !== 'layout' }"
      @click="item.key !== 'layout' && emit('select', item.key)"
    >
      <i class="item-icon d-icon"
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
      <div v-if="item.key === 'layout' && size" class="xtab-size-controls">
        <label v-for="axis in ['cols', 'rows'] as const" :key="axis" class="xtab-size-slider"
          ><span>{{ axis === 'cols' ? '宽度' : '高度' }}</span
          ><input
            type="range"
            min="1"
            :max="axis === 'cols' ? size.maxCols : size.maxRows"
            step="1"
            :value="size[axis]"
            :aria-label="axis === 'cols' ? '图标宽度' : '图标高度'"
            :style="{
              '--xtab-progress': ((size[axis] - 1) / Math.max(1, (axis === 'cols' ? size.maxCols : size.maxRows) - 1)) * 100 + '%',
            }"
            @input="emit('resize', axis, Number(($event.target as HTMLInputElement).value))"
          /><output>{{ size[axis] }}</output></label
        >
      </div>
    </li>
  </ul>
</template>
