<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { GROUP_CATALOG } from './group-catalog'
import type { DesktopGroup } from './layout'
import { groupPopoverPosition } from './group-popover-position'
const props = defineProps<{ group?: DesktopGroup; placement: string; anchor?: HTMLElement }>()
const emit = defineEmits<{ save: [value: { name: string; icon: string }]; close: [] }>()
const name = ref(props.group?.name || '常用'),
  icon = ref(props.group?.icon || 'xin')
const root = ref<HTMLElement>()
const position = ref({ left: 0, top: 0 })
let observer: ResizeObserver | undefined
/** 跟随加号、侧栏滚动和视口变化，移除旧版固定 121px 的位置。 */
async function updatePosition() {
  await nextTick()
  if (!root.value || !props.anchor) return
  position.value = groupPopoverPosition(props.anchor.getBoundingClientRect(), root.value.getBoundingClientRect(), props.placement, {
    width: innerWidth,
    height: innerHeight,
  })
}
watch(() => [props.anchor, props.placement], updatePosition, { flush: 'post' })
/** 与原版一样选图标时同步默认名称，保存时允许用户再改名。 */
function choose(item: (typeof GROUP_CATALOG)[number]) {
  icon.value = item.icon
  name.value = item.name
}
function save() {
  if (name.value.trim()) emit('save', { name: name.value.trim(), icon: icon.value })
}
function outside(event: MouseEvent) {
  if (!root.value?.contains(event.target as Node)) emit('close')
}
function key(event: KeyboardEvent) {
  if (event.key === 'Escape') emit('close')
}
onMounted(() => {
  void updatePosition()
  observer = new ResizeObserver(updatePosition)
  if (props.anchor) observer.observe(props.anchor)
  if (root.value) observer.observe(root.value)
  window.addEventListener('resize', updatePosition)
  document.addEventListener('scroll', updatePosition, true)
  document.addEventListener('mousedown', outside)
  document.addEventListener('keydown', key)
})
onBeforeUnmount(() => {
  observer?.disconnect()
  window.removeEventListener('resize', updatePosition)
  document.removeEventListener('scroll', updatePosition, true)
  document.removeEventListener('mousedown', outside)
  document.removeEventListener('keydown', key)
})
</script>
<template>
  <!-- 矮窗口中限制面板高度并允许内部滚动，确保保存与取消始终可达。 -->
  <div
    ref="root"
    class="el-popper is-light el-tooltip el-popover app-group-popover"
    :class="placement"
    tabindex="-1"
    aria-hidden="false"
    role="tooltip"
    :aria-label="group ? '编辑分组' : '添加分组'"
    data-popper-reference-hidden="false"
    data-popper-escaped="true"
    :data-popper-placement="placement === 'right' ? 'left' : 'right'"
    style="z-index: 2003; position: fixed; width: 260px; max-width: calc(100vw - 16px); max-height: calc(100vh - 16px); overflow-y: auto"
    :style="{ left: position.left + 'px', top: position.top + 'px' }"
  >
    <div class="el-popover__title" role="title">{{ group ? '编辑分组' : '添加分组' }}</div>
    <ul class="app-group-icon opacity-80" data-xtab-sidebar>
      <li
        v-for="item in GROUP_CATALOG"
        :key="item.icon"
        data-xtab-sidebar
        :title="item.name"
        class="app-group-icon-item w-full relative opacity-70 cursor-pointer"
        :class="{ active: icon === item.icon }"
        @click="choose(item)"
      >
        <i class="d-icon f20" data-xtab-sidebar
          ><svg
            data-xtab-sidebar
            xmlns="http://www.w3.org/2000/svg"
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            :label="item.name"
            :class="item.svgClass"
          >
            <path v-for="path in item.paths" :key="path" :d="path" /></svg
        ></i>
      </li>
    </ul>
    <h5 class="mb-1 mt-1" data-xtab-sidebar>名称</h5>
    <input v-model="name" class="app-group-input" data-xtab-sidebar type="text" maxlength="12" placeholder="名称" @keydown.enter="save" />
    <div class="mt-1.5" data-xtab-sidebar>
      <button class="d-button d-button-size-small d-button-type-primary" data-xtab-button data-xtab-sidebar type="button" @click="save"
        ><span data-xtab-button style="position: relative; z-index: 1">保存</span></button
      >
      <button
        class="d-button d-button-size-small d-button-type-default ml-2"
        data-xtab-button
        data-xtab-sidebar
        type="button"
        @click="emit('close')"
        ><span data-xtab-button style="position: relative; z-index: 1">取消</span></button
      >
    </div>
    <span class="el-popper__arrow" data-popper-arrow style="position: absolute; top: 5px" />
  </div>
</template>
