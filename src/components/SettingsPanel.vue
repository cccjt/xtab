<script setup lang="ts">
import { ref } from 'vue'
import { X, Image, SlidersHorizontal, Download, Upload, Bookmark, Check, RotateCcw } from 'lucide-vue-next'
import type { Settings } from '../model'
const props = defineProps<{ settings: Settings; customWallpaper: boolean }>()
const emit = defineEmits<{
  close: []
  change: [settings: Settings]
  upload: [file: File]
  clearWallpaper: []
  export: []
  import: [file: File]
  bookmarks: []
  restore: []
}>()
const tab = ref('appearance')
const wallpapers = [
  { id: 'alpine', name: '山间晨雾' },
  { id: 'dusk', name: '日暮远山' },
  { id: 'forest', name: '林间绿意' },
  { id: 'ocean', name: '海风来信' },
] as const
/** 设置的更新统一走父级保存逻辑。 */
function change(key: keyof Settings, event: Event) {
  const input = event.target as HTMLInputElement
  let value: unknown = input.type === 'checkbox' ? input.checked : input.type === 'range' ? Number(input.value) : input.value
  emit('change', { ...props.settings, [key]: value })
}
/** 预设背景会清除当前设备图片覆盖。 */
function wallpaper(id: Settings['wallpaper']) {
  emit('clearWallpaper')
  emit('change', { ...props.settings, wallpaper: id })
}
/** 从用户明确选择的文件读入，组件本身不操作文件系统。 */
function file(event: Event, kind: 'upload' | 'import') {
  const input = event.target as HTMLInputElement
  const value = input.files?.[0]
  if (value) kind === 'upload' ? emit('upload', value) : emit('import', value)
  input.value = ''
}
</script>
<template>
  <div class="drawer-backdrop" @click.self="emit('close')"
    ><aside class="drawer" role="dialog" aria-modal="true" aria-label="个性化设置"
      ><header class="drawer-header"
        ><div><small>MAKE IT YOURS</small><h2>你的桌面，你做主</h2></div
        ><button class="icon-button" aria-label="关闭设置" @click="emit('close')"><X :size="21" /></button
      ></header>
      <div class="drawer-tabs"
        ><button :class="{ active: tab === 'appearance' }" @click="tab = 'appearance'"><Image :size="16" />壁纸与外观</button
        ><button :class="{ active: tab === 'data' }" @click="tab = 'data'"><SlidersHorizontal :size="16" />偏好与数据</button></div
      >
      <!-- 外观调整保存到当前账号桌面；图片仅保留在本设备。 -->
      <div v-if="tab === 'appearance'" class="drawer-body"
        ><h3>选择一片风景</h3><p class="muted">让每一次打开，都有新的心情。</p
        ><div class="wallpaper-options"
          ><button
            v-for="wall in wallpapers"
            :key="wall.id"
            :class="['wallpaper-choice', wall.id, { selected: settings.wallpaper === wall.id && !customWallpaper }]"
            @click="wallpaper(wall.id)"
            ><span>{{ wall.name }}</span
            ><Check v-if="settings.wallpaper === wall.id && !customWallpaper" :size="16" /></button></div
        ><label class="upload-area"
          ><Upload :size="20" /><span>上传自己的壁纸</span><small>JPG / PNG / WebP · 最大 8 MB · 仅本设备</small
          ><input type="file" accept="image/png,image/jpeg,image/webp" @change="file($event, 'upload')" /></label
        ><button v-if="customWallpaper" class="text-button" @click="emit('clearWallpaper')">恢复内置壁纸</button>
        <label class="range-label"
          >背景模糊 <span>{{ settings.blur }} px</span
          ><input type="range" min="0" max="20" :value="settings.blur" @change="change('blur', $event)" /></label
        ><label class="range-label"
          >背景遮罩 <span>{{ settings.shade }}%</span
          ><input type="range" min="0" max="70" :value="settings.shade" @change="change('shade', $event)" /></label
        ><label class="range-label"
          >图标大小 <span>{{ settings.iconSize }} px</span
          ><input type="range" min="44" max="84" :value="settings.iconSize" @change="change('iconSize', $event)" /></label
        ><label class="range-label"
          >图标间距 <span>{{ settings.gap }} px</span
          ><input type="range" min="12" max="48" :value="settings.gap" @change="change('gap', $event)"
        /></label>
      </div>
      <div v-else class="drawer-body"
        ><h3>浏览偏好</h3
        ><label class="switch-row"
          >显示时钟秒数<input type="checkbox" :checked="settings.showSeconds" @change="change('showSeconds', $event)" /></label
        ><label class="switch-row"
          >在新标签页打开网站<input type="checkbox" :checked="settings.newWindow" @change="change('newWindow', $event)" /></label
        ><label class="switch-row"
          >显示桌面小组件<input type="checkbox" :checked="settings.showWidgets" @change="change('showWidgets', $event)" /></label
        ><h3 class="section-space">数据与备份</h3><p class="muted">备份包含分组、图标、组件和设置，不包含账号凭据或本地图片。</p
        ><div class="data-actions"
          ><button @click="emit('export')"
            ><Download :size="18" /><span>导出桌面备份<small>下载 JSON 文件</small></span></button
          ><label
            ><Upload :size="18" /><span>导入桌面备份<small>导入前会保留恢复副本</small></span
            ><input type="file" accept="application/json,.json" @change="file($event, 'import')" /></label
          ><button @click="emit('bookmarks')"
            ><Bookmark :size="18" /><span>导入浏览器书签<small>使用时请求书签读取权限</small></span></button
          ><button @click="emit('restore')"
            ><RotateCcw :size="18" /><span>恢复上一次桌面<small>撤销最近一次导入或云端替换</small></span></button
          ></div
        ></div
      >
      <footer class="drawer-footer"><span class="brand-mark small">x</span><span>xTab 新标签页</span><small>1.0.0</small></footer>
    </aside></div
  >
</template>
