<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import DesktopHelpDialog from './DesktopHelpDialog.vue'

const props = defineProps<{ time?: { h: string | number; mm: string | number } }>()
const emit = defineEmits<{ close: [] }>()
const now = ref(new Date())
/** 原版提示始终使用补零的 12 小时 h 字段，不跟随桌面 24 小时显示配置。 */
const clock = computed(() => ({
  h: String(Number(props.time?.h ?? now.value.getHours()) % 12 || 12).padStart(2, '0'),
  mm: String(props.time?.mm ?? now.value.getMinutes()).padStart(2, '0'),
}))
const collapsed = ref(false),
  fingerDown = ref(false),
  shaking = ref(false)
const pending = new Set<ReturnType<typeof setTimeout>>()
/** 完整保留 1500/200/500ms 演示节奏，并在卸载时释放迟到回调。 */
function later(callback: () => void, delay: number) {
  const timer = setTimeout(() => {
    pending.delete(timer)
    callback()
  }, delay)
  pending.add(timer)
}
const animation = setInterval(() => {
  shaking.value = true
  fingerDown.value = !fingerDown.value
  later(() => {
    collapsed.value = !collapsed.value
    later(() => {
      shaking.value = false
    }, 500)
  }, 200)
}, 1500)
const tick = setInterval(() => {
  now.value = new Date()
}, 1000)
onBeforeUnmount(() => {
  clearInterval(animation)
  clearInterval(tick)
  pending.forEach(clearTimeout)
  pending.clear()
})
</script>
<template>
  <DesktopHelpDialog
    label="简洁模式提示"
    dialog-class="desktop-layout-tips"
    width="450px"
    center
    :dismissible="false"
    :close-delay="0"
    :dialog-style="{ '--el-dialog-bg-color': 'linear-gradient(#d9e7fe, #f1f7fe)' }"
    @close="emit('close')"
  >
    <div class="flex flex-wrap items-center justify-center px-4 [--main-bg:rgba(0,0,0,0.1)]" data-xtab-layout-tips>
      <div class="relative h-37.5 w-55 text-center" data-xtab-layout-tips>
        <i
          class="d-icon absolute right-[20%] z-2 text-[50px] transition-[top] delay-1200 duration-200 ease-in-out"
          :class="[fingerDown ? 'top-8.25' : 'top-0.75', { 'layout-tips-shake': shaking }]"
          data-xtab-layout-tips
        >
          <svg
            width="191.548439px"
            height="185.615693px"
            viewBox="0 0 191.548439 185.615693"
            version="1.1"
            xmlns="http://www.w3.org/2000/svg"
            xmlns:xlink="http://www.w3.org/1999/xlink"
          >
            <title>1</title>
            <defs>
              <path
                d="M27.7436772,11.3826069 C18.5698231,-2.46465211 -2.05770783,9.55421893 7.48933921,23.7195927 C17.0363862,37.8849665 53.4502351,91.8285876 51.3958724,92.7016017 C49.3415097,93.5746157 35.9863506,74.5247901 18.5698231,83.5817962 C1.15329554,92.6388023 12.3593781,96.2343231 30.6849522,110.892826 C49.0105262,125.551329 75.6261306,155.852021 106.288176,154.713911 C136.950221,153.575801 170.159758,119.544725 158.531067,81.9201869 C154.681165,69.4638618 146.306479,59.5590636 139.726261,49.5043924 C126.430823,29.1887613 117.355276,14.151441 102.794575,32.9202138 C95.1078305,28.5716154 84.6280586,27.5802091 78.6487358,41.0208165 C74.31558,37.8211376 60.2289628,30.8138614 53.1398415,47.6492375 C49.7790462,44.0264351 36.9175313,25.2298658 27.7436772,11.3826069 Z"
                id="path-1"
              ></path>
              <filter x="-12.2%" y="-11.4%" width="124.4%" height="125.4%" filterUnits="objectBoundingBox" id="filter-2">
                <feOffset dx="0" dy="10" in="SourceAlpha" result="shadowOffsetOuter1"></feOffset>
                <feGaussianBlur stdDeviation="6" in="shadowOffsetOuter1" result="shadowBlurOuter1"></feGaussianBlur>
                <feColorMatrix values="0 0 0 0 0   0 0 0 0 0   0 0 0 0 0  0 0 0 0.20 0" type="matrix" in="shadowBlurOuter1"></feColorMatrix>
              </filter>
            </defs>
            <g id="页面-1" stroke="none" stroke-width="1" fill="none" fill-rule="evenodd">
              <g id="Extra-Small" transform="translate(-384.4641, -66.1421)">
                <g id="1" transform="translate(397.1325, 76.9548)">
                  <g id="路径" transform="translate(82.9664, 80) rotate(-4) translate(-82.9664, -80)">
                    <use fill="black" fill-opacity="1" filter="url(#filter-2)" xlink:href="#path-1"></use>
                    <use fill="#ffffff" fill-rule="evenodd" xlink:href="#path-1"></use>
                  </g>
                </g>
              </g>
            </g>
          </svg>
        </i>
        <time
          class="relative block text-[28px] text-[#606266] transition-all duration-200 font-(family-name:--time-font) font-(--time-fontWeight)"
          :class="{ 'mt-7.5': collapsed }"
          data-xtab-layout-tips
          >{{ clock.h }}:{{ clock.mm }}</time
        >
        <span class="relative mx-auto my-2 block h-4.5 w-[70%] rounded-[10px] bg-(--main-bg)" data-xtab-layout-tips />
        <p :class="{ hidden: collapsed }" data-xtab-layout-tips
          ><i v-for="index in 12" :key="index" class="m-1.5 inline-block size-5.5 rounded bg-(--main-bg)" data-xtab-layout-tips
        /></p>
      </div>
      <p class="mt-2" style="color: rgb(96, 98, 102)" data-xtab-layout-tips
        >点击时钟可以快速<span class="font-bold text-[#136ef2]" data-xtab-layout-tips>隐藏或显示</span>图标</p
      >
    </div>
    <template #footer="{ close }"
      ><button
        class="d-button d-button-size-default d-button-type-custom min-w-35 border-none font-medium shadow-[0_8px_24px_rgba(47,134,255,0.4)] [--d-button-color:#fff]! [--d-button-height:36px]! [--d-button-padding:0_16px]! [--d-button-radius:999px]! [--d-button-text-size:14px]!"
        style="--c76e1972: #2f86ff"
        data-xtab-button
        data-xtab-layout-tips
        type="button"
        @click="close"
        ><span style="position: relative; z-index: 1" data-xtab-button>朕，知道了</span></button
      ></template
    >
  </DesktopHelpDialog>
</template>
