<script setup lang="ts">
import { Folder, Pencil } from 'lucide-vue-next'
import type { Item } from '../model'
defineProps<{ item: Item; editing: boolean }>()
const emit = defineEmits<{ open: [item: Item]; edit: [item: Item]; drag: [event: DragEvent, item: Item] }>()
/** 将拖拽数据交给父级统一处理，避免直接修改传入图标。 */
function drag(event: DragEvent, item: Item) {
  emit('drag', event, item)
}
</script>
<template>
  <!-- 图标同时支持点击、键盘和右键编辑。 -->
  <div class="tile" draggable="true" @dragstart="drag($event, item)" @contextmenu.prevent="emit('edit', item)">
    <button class="tile-open" :aria-label="item.name" @click="emit('open', item)">
      <span v-if="item.kind === 'folder'" class="site-icon folder-icon"
        ><span v-for="child in item.children.slice(0, 4)" :key="child.id" :style="{ background: child.color }">{{
          child.glyph || child.name.slice(0, 1)
        }}</span
        ><Folder v-if="!item.children.length" :size="24"
      /></span>
      <span v-else class="site-icon" :class="{ 'latin-glyph': (item.glyph || '').length > 1 }" :style="{ background: item.color }">{{
        item.glyph || item.name.slice(0, 1)
      }}</span>
      <span class="tile-name">{{ item.name }}</span>
    </button>
    <button v-if="editing" class="tile-edit" :aria-label="'编辑' + item.name" @click="emit('edit', item)"><Pencil :size="12" /></button>
  </div>
</template>
