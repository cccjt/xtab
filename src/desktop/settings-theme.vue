<script setup lang="ts">
/* eslint-disable vue/no-mutating-props -- data 是主壳隔离草稿，仅由主壳发送变更快照。 */
import { SettingsSwitch, SettingsColor } from './settings-controls'
import type { Json } from '../native-model'
const props = defineProps<{ data: Record<string, Json> }>()
/** 选择预设主题时按原版同步关闭跟随系统。 */
function selectMode(mode: string) {
  props.data.mode = mode
  props.data.system = false
}
const previewTime = new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
</script>

<template>
  <!-- 原版外观预览只修改主题草稿，不写入 document 或持久存储。 -->
  <div data-v-067b0de8 class="setting-panel">
    <h2 data-v-067b0de8>外观</h2>
    <ul data-v-067b0de8 class="flex justify-between sidebar-main text-center mb-4">
      <li
        v-for="mode in [
          { title: '浅色', value: 'light' },
          { title: '深色', value: 'dark' },
        ]"
        :key="mode.value"
        data-v-067b0de8
        :class="['theme-mode-item', mode.value, { active: data.mode === mode.value }]"
        style="--height: 70px; width: 46%"
        tabindex="0"
        role="radio"
        :aria-checked="data.mode === mode.value"
        @click="selectMode(mode.value)"
        @keydown.enter="selectMode(mode.value)"
      >
        <div data-v-067b0de8 class="sidebar-item h-17.5 box-content"
          ><time data-v-067b0de8 class="mt5 side-time font-bold">{{ previewTime }}</time
          ><span data-v-067b0de8></span><p data-v-067b0de8><i v-for="i in 12" :key="i" data-v-067b0de8></i></p
        ></div>
        <h6 data-v-067b0de8 class="title">{{ mode.title }}</h6>
      </li>
    </ul>
    <SettingsSwitch v-model="data.system" title="跟随系统" />
    <p data-v-067b0de8 class="bb w-full mt10 mb10"></p>
    <h2 data-v-067b0de8>主题色</h2>
    <SettingsColor
      :model-value="String(data.color || '#1681ff')"
      @update:model-value="data.color = $event"
      :colors="['#1681ff', '#fbbe23', '#fc4548', '#2ecc71', '#33c5c5', '#9b59b6', '#f1c40f', '#e67e22', '#e74c3c']"
      class="mb10"
    />
  </div>
</template>
