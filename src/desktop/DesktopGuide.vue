<script setup lang="ts">
import { nextTick, onMounted, ref, watch } from 'vue'
import DesktopHelpDialog from './DesktopHelpDialog.vue'

const emit = defineEmits<{ close: [] }>()
const tabs = ['拖拽排序', '添加图标', '极简模式', '移除图标', '本地搜索', '找回旧数据', '更换壁纸']
const source = ref(0)
const tabList = ref<HTMLElement>()
/** 原版高亮条按活动项实际位置移动，窄屏下也沿用真实测量。 */
async function updateIndicator() {
  await nextTick()
  const item = tabList.value?.querySelector<HTMLElement>('.d-tabs-item.active')
  tabList.value?.style.setProperty('--target-top', `${item?.offsetTop || 0}px`)
  tabList.value?.style.setProperty('--height', `${item?.clientHeight || 0}px`)
}
watch(source, updateIndicator)
onMounted(updateIndicator)
</script>
<template>
  <DesktopHelpDialog
    label="新手帮助"
    dialog-class="app-guide-dialog"
    height="600px"
    :dialog-style="{ '--el-dialog-padding-primary': '0' }"
    @close="emit('close')"
  >
    <section class="el-container app-guide">
      <aside class="el-aside pl-3" style="--el-aside-width: 160px">
        <h2 class="f18 b ml-4 mt30 d-main">新手帮助</h2>
        <ul ref="tabList" class="d-tabs relative mt20" data-v-527cc21e>
          <span class="d-tabs-active" data-v-527cc21e />
          <li
            v-for="(name, index) in tabs"
            :key="name"
            class="d-tabs-item"
            :class="{ active: source === index }"
            :name="name"
            data-v-527cc21e
            @click="source = index"
            ><p style="line-height: 20px" data-v-527cc21e>{{ name }}</p></li
          >
        </ul>
        <a href="https://www.ycwlsoft.com" target="_blank" class="d-block f14 d-main pl-4" style="line-height: 32px">更多帮助</a>
      </aside>
      <main class="el-main">
        <!-- 参考包已将全部指南媒体统一为离线占位，保留其实际行为。 -->
        <video class="mt-4 w-full h-[458px]" loop muted src="/media/offline/unavailable.svg" controls autoplay />
      </main>
    </section>
  </DesktopHelpDialog>
</template>
