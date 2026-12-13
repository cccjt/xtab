<script setup lang="ts">
import './search-history.css'
defineProps<{ items: string[]; visible: boolean; selected: number; mobile?: boolean }>()
const emit = defineEmits<{ select: [keyword: string]; remove: [index: number] }>()
</script>
<template>
  <!-- 当前参考产物只提供本机历史；保留原版行、时钟、删除图标和作用域。 -->
  <ul
    v-show="visible"
    data-xtab-search-history
    class="se-suggest text-left overflow-hidden animation"
    :class="{ mobile }"
    :style="{ '--row-count': items.length }"
  >
    <li
      v-for="(keyword, index) in items"
      :key="keyword + index"
      data-xtab-search-history
      class="se-suggest-item d-flex-y"
      :class="{ focus: selected === index }"
      :data-index="index + 1"
      @click.stop="emit('select', keyword)"
    >
      <i data-xtab-search-history class="se-suggest-icon d-icon f16"
        ><svg
          xmlns="http://www.w3.org/2000/svg"
          width="24"
          height="24"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          class="tabler-icon tabler-icon-clock-hour-4"
        >
          <path d="M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0" />
          <path d="M12 12l3 2" />
          <path d="M12 7v5" /></svg
      ></i>
      <span data-xtab-search-history class="d-cell d-elip">{{ keyword }}</span>
      <i data-xtab-search-history class="se-suggest-del d-icon f22" @click.stop="emit('remove', index)"
        ><svg
          xmlns="http://www.w3.org/2000/svg"
          width="24"
          height="24"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          class="tabler-icon tabler-icon-x"
        >
          <path d="M18 6l-12 12" />
          <path d="M6 6l12 12" /></svg
      ></i>
    </li>
  </ul>
</template>
