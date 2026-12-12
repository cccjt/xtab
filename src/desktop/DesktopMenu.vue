<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'

/** 菜单项：key 用于回调区分，danger 用于删除类操作。 */
export interface DesktopMenuItem {
  key: string
  label: string
  danger?: boolean
  divider?: boolean
}

const props = defineProps<{ x: number; y: number; items: DesktopMenuItem[] }>()
const emit = defineEmits<{ select: [key: string]; close: [] }>()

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
onMounted(() => {
  // 贴边时向内收，避免菜单被视口裁掉。
  const rect = root.value?.getBoundingClientRect()
  if (rect) {
    if (rect.right > innerWidth - 8) left.value = Math.max(8, innerWidth - rect.width - 8)
    if (rect.bottom > innerHeight - 8) top.value = Math.max(8, innerHeight - rect.height - 8)
  }
  document.addEventListener('mousedown', onPointerDown)
  document.addEventListener('keydown', onKeydown)
})
onBeforeUnmount(() => {
  document.removeEventListener('mousedown', onPointerDown)
  document.removeEventListener('keydown', onKeydown)
})
</script>
<template>
  <ul ref="root" class="own-menu" role="menu" :style="{ left: left + 'px', top: top + 'px' }" @contextmenu.prevent>
    <template v-for="item in items" :key="item.key">
      <li v-if="item.divider" class="own-menu-divider" role="separator" />
      <li v-else>
        <button
          class="own-menu-item"
          :class="{ danger: item.danger }"
          role="menuitem"
          @click="emit('select', item.key)"
        >
          {{ item.label }}
        </button>
      </li>
    </template>
  </ul>
</template>
