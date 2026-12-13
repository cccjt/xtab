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
  <div data-xtab-theme class="setting-panel">
    <h2 data-xtab-theme>外观</h2>
    <ul data-xtab-theme class="flex justify-between sidebar-main text-center mb-4">
      <li
        v-for="mode in [
          { title: '浅色', value: 'light' },
          { title: '深色', value: 'dark' },
        ]"
        :key="mode.value"
        data-xtab-theme
        :class="['theme-mode-item', mode.value, { active: data.mode === mode.value }]"
        style="--height: 70px; width: 46%"
        tabindex="0"
        role="radio"
        :aria-checked="data.mode === mode.value"
        @click="selectMode(mode.value)"
        @keydown.enter="selectMode(mode.value)"
      >
        <div data-xtab-theme class="sidebar-item h-17.5 box-content"
          ><time data-xtab-theme class="mt5 side-time font-bold">{{ previewTime }}</time
          ><span data-xtab-theme></span><p data-xtab-theme><i v-for="i in 12" :key="i" data-xtab-theme></i></p
        ></div>
        <h6 data-xtab-theme class="title">{{ mode.title }}</h6>
      </li>
    </ul>
    <SettingsSwitch v-model="data.system" title="跟随系统" />
    <p data-xtab-theme class="bb w-full mt10 mb10"></p>
    <h2 data-xtab-theme>主题色</h2>
    <SettingsColor
      :model-value="String(data.color || '#1681ff')"
      @update:model-value="data.color = $event"
      :colors="['#1681ff', '#fbbe23', '#fc4548', '#2ecc71', '#33c5c5', '#9b59b6', '#f1c40f', '#e67e22', '#e74c3c']"
      class="mb10"
    />
  </div>
</template>
