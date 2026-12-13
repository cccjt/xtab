<script setup lang="ts">
import { ref, watch } from 'vue'
import DesktopTextIcon from './DesktopTextIcon.vue'
import { assetPath } from './layout'
import { useMediaImages } from './media-images'
const props = defineProps<{ entries: Record<string, any>[]; list?: boolean }>()
const emit = defineEmits<{ open: [entry: Record<string, any>, event: MouseEvent] }>()
const failed = ref<Record<string, boolean>>({})
// 文字图标和组件没有图片字段，解析前收敛为安全的空字符串。
const imageSource = (item: Record<string, any>) => assetPath(typeof (item.imgSrc || item.src) === 'string' ? item.imgSrc || item.src : '')
const images = useMediaImages(() => props.entries.map(imageSource))
watch(
  images,
  () => {
    failed.value = {}
  },
  { deep: true },
)
/** 图片按原版 referrerPolicy 及失败占位显示，文字图标共用原版测宽算法。 */
const imageKey = (item: Record<string, any>) => String(item.id || item.src || item.imgSrc || item.name)
</script>
<template>
  <ul class="app-recommend" data-xtab-search-results>
    <li
      v-for="item in props.entries"
      :key="imageKey(item)"
      class="app-recommend-item"
      :class="{ list }"
      data-xtab-search-results
      @click="emit('open', item, $event)"
    >
      <div class="app-recommend-item-icon" data-xtab-search-results>
        <DesktopTextIcon v-if="item.type === 'text'" :text="item.iconText" :background="item.backgroundColor" data-xtab-search-results />
        <img
          v-else-if="!failed[imageKey(item)] && images[imageSource(item)]"
          class="icon-img"
          :src="images[imageSource(item)]"
          :alt="item.name"
          referrerpolicy="no-referrer"
          :style="{ backgroundColor: item.backgroundColor }"
          data-xtab-search-results
          @error="failed[imageKey(item)] = true"
        />
        <div v-else class="icon-img h-full d-flex-center" :style="{ backgroundColor: item.backgroundColor }" data-xtab-search-results
          ><i class="d-icon f16" style="color: #fff" data-xtab-search-results
            ><svg
              xmlns="http://www.w3.org/2000/svg"
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="currentColor"
              stroke="none"
              class="tabler-icon tabler-icon-photo-filled"
              data-xtab-search-results
            >
              <path
                d="M8.813 11.612c.457 -.38 .918 -.38 1.386 .011l.108 .098l4.986 4.986l.094 .083a1 1 0 0 0 1.403 -1.403l-.083 -.094l-1.292 -1.293l.292 -.293l.106 -.095c.457 -.38 .918 -.38 1.386 .011l.108 .098l4.674 4.675a4 4 0 0 1 -3.775 3.599l-.206 .005h-12a4 4 0 0 1 -3.98 -3.603l6.687 -6.69l.106 -.095zm9.187 -9.612a4 4 0 0 1 3.995 3.8l.005 .2v9.585l-3.293 -3.292l-.15 -.137c-1.256 -1.095 -2.85 -1.097 -4.096 -.017l-.154 .14l-.307 .306l-2.293 -2.292l-.15 -.137c-1.256 -1.095 -2.85 -1.097 -4.096 -.017l-.154 .14l-5.307 5.306v-9.585a4 4 0 0 1 3.8 -3.995l.2 -.005h12zm-2.99 5l-.127 .007a1 1 0 0 0 0 1.986l.117 .007l.127 -.007a1 1 0 0 0 0 -1.986l-.117 -.007z"
              /></svg></i
        ></div>
      </div>
      <p class="icon-title f12 d-elip" data-xtab-search-results>{{ item.name }}</p>
    </li>
  </ul>
</template>
