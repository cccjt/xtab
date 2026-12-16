<script setup lang="ts">
/* eslint-disable vue/no-mutating-props -- data 是主壳隔离草稿，仅由主壳发送变更快照。 */
import { Monitor, Palette, SunMoon } from 'lucide-vue-next'
import { SettingsToggle, SettingsColor } from './settings-controls'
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
  <section data-xtab-theme class="xtab-account-section xtab-theme-settings">
    <h3 data-xtab-theme>外观</h3>
    <div data-xtab-theme class="setting-panel xtab-settings-panel">
      <div data-xtab-theme class="xtab-settings-block">
        <span data-xtab-theme class="xtab-settings-block-icon" aria-hidden="true"><SunMoon :size="20" /></span>
        <div data-xtab-theme class="xtab-settings-block-text">
          <p data-xtab-theme class="xtab-settings-block-title">外观模式</p>
          <p data-xtab-theme class="xtab-settings-block-desc">选择浅色或深色桌面外观。</p>
        </div>
        <div data-xtab-theme class="xtab-settings-block-control">
          <ul data-xtab-theme class="theme-mode-list">
            <li
              v-for="mode in [
                { title: '浅色', value: 'light' },
                { title: '深色', value: 'dark' },
              ]"
              :key="mode.value"
              data-xtab-theme
              :class="['theme-mode-item', mode.value, { active: data.mode === mode.value }]"
              style="--height: 70px"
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
        </div>
      </div>
      <div data-xtab-theme class="xtab-settings-block">
        <span data-xtab-theme class="xtab-settings-block-icon" aria-hidden="true"><Monitor :size="20" /></span>
        <div data-xtab-theme class="xtab-settings-block-text">
          <p data-xtab-theme class="xtab-settings-block-title">跟随系统</p>
          <p data-xtab-theme class="xtab-settings-block-desc">自动跟随系统深浅色切换。</p>
        </div>
        <div data-xtab-theme class="xtab-settings-block-control">
          <SettingsToggle :model-value="Boolean(data.system)" label="跟随系统" @update:model-value="data.system = $event" />
        </div>
      </div>
      <div data-xtab-theme class="xtab-settings-block">
        <span data-xtab-theme class="xtab-settings-block-icon" aria-hidden="true"><Palette :size="20" /></span>
        <div data-xtab-theme class="xtab-settings-block-text">
          <p data-xtab-theme class="xtab-settings-block-title">主题色</p>
          <p data-xtab-theme class="xtab-settings-block-desc">用于开关、按钮和选中状态等强调色。</p>
        </div>
        <div data-xtab-theme class="xtab-settings-block-control">
          <SettingsColor
            :model-value="String(data.color || '#1681ff')"
            @update:model-value="data.color = $event"
            :colors="['#1681ff', '#fbbe23', '#fc4548', '#2ecc71', '#33c5c5', '#9b59b6', '#f1c40f', '#e67e22', '#e74c3c']"
          />
        </div>
      </div>
    </div>
  </section>
</template>

<style>
/* 外观预览卡片与侧边栏位置保持一致的左右结构：说明在左、预览选项固定在右侧。 */
.own-desktop .xtab-settings-modal .theme-mode-list {
  display: flex;
  gap: 12px;
  width: 300px;
  max-width: 100%;
  margin: 0;
  padding: 0;
  list-style: none;
}
.own-desktop .xtab-settings-modal .theme-mode-item {
  flex: 1;
  min-width: 0;
  cursor: pointer;
  text-align: center;
  outline: none;
}
.own-desktop .xtab-settings-modal .theme-mode-item:focus-visible .sidebar-item {
  outline: 2px solid var(--primary-color, #1890ff);
  outline-offset: 2px;
}
</style>
