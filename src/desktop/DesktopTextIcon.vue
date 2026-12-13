<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'

const props = defineProps<{ text: string; background?: string }>()
const box = ref<HTMLElement>()
const label = ref<HTMLElement>()
let observer: ResizeObserver | undefined
let frame = 0
let width = 0

/** 原版按容器和未变换文字的实际宽度缩放：min(容器宽/文字宽, 1) - 0.06。 */
function measure() {
  cancelAnimationFrame(frame)
  frame = requestAnimationFrame(() => {
    const element = label.value
    if (!element || width <= 0) return
    const naturalWidth = element.clientWidth
    element.style.transform = naturalWidth ? `scale(${Math.min(width / naturalWidth, 1) - 0.06}) translateX(-50%)` : 'translateX(-50%)'
  })
}
onMounted(() => {
  observer = new ResizeObserver(([entry]) => {
    width = entry.contentRect.width
    measure()
  })
  if (box.value) observer.observe(box.value)
})
watch(() => props.text, measure, { flush: 'post' })
onBeforeUnmount(() => {
  observer?.disconnect()
  cancelAnimationFrame(frame)
})
</script>
<template>
  <div
    ref="box"
    class="d-text-icon flex w-full h-full text-white items-center whitespace-nowrap relative"
    data-xtab-text-icon
    :style="{ backgroundColor: background }"
  >
    <span ref="label" class="d-text-txt" data-xtab-text-icon>{{ text }}</span>
  </div>
</template>
