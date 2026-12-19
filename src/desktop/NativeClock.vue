<script setup>
import { ref, computed, watch, onBeforeUnmount } from 'vue'
import NativeWidgetDialog from './NativeWidgetDialog.vue'
const props = defineProps({
  data: { type: Object, default: () => ({}) },
  values: { type: Object, default: () => ({}) },
  settingsOpen: Boolean,
})
const emit = defineEmits(['save', 'close'])
const defaults = {
  size: 89,
  color: '#fff',
  fontWeight: 400,
  font: 'HarmonyOS_Sans',
  dateSize: 14,
  dateFont: 'HarmonyOS_Sans',
  dateGap: 2,
  timeGap: 0,
  hour24: true,
  sec: true,
  month: 'inline',
  week: 'inline',
  lunar: 'inline',
}
const fonts = ['HarmonyOS_Sans', 'Arial', 'Microsoft YaHei', 'Georgia', 'monospace']
const colors = ['#fff', '#9de5fe', '#b8ceff', '#efabc4', '#daccfd', '#df98fe', '#fceaba', '#f4f7ca', '#d0eabb']
let hostTime = {}
try {
  hostTime = JSON.parse((props.data && props.data.timeJson) || '{}') || {}
} catch {}
const initial = { ...defaults, ...hostTime }
const settings = ref(initial)
const plain = (value) => JSON.parse(JSON.stringify(value))
const pad = (value) => String(value).padStart(2, '0')
// 农历日名沿用原时钟写法：初一、十四、廿四、三十。
const lunarDayName = (day) => {
  const digits = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十']
  if (day <= 0 || day > 30) return ''
  if (day <= 10) return '初' + digits[day]
  if (day < 20) return '十' + digits[day - 10]
  if (day === 20) return '二十'
  if (day < 30) return '廿' + digits[day - 20]
  return '三十'
}
// 组件只保存本地偏好，配置同步由宿主统一管理。
const save = () => emit('save', 'settings', plain(settings.value))

// 首帧已有本地配置，随后响应本地存储更新；保持原实例设置键。
watch(
  () => props.values.settings,
  (saved) => {
    settings.value = { ...initial, ...(saved && typeof saved === 'object' ? saved : {}) }
  },
  { immediate: true },
)
const now = ref(new Date())
let timer
// 对齐系统秒边界；只更新时间，不为秒钟跳动重算农历。
function tick() {
  now.value = new Date()
  timer = setTimeout(tick, 1000 - (Date.now() % 1000))
}
tick()
const parts = computed(() => {
  const date = now.value
  let hour = date.getHours()
  if (!settings.value.hour24) hour = hour % 12 || 12
  return { hour: pad(hour), minute: pad(date.getMinutes()), second: pad(date.getSeconds()) }
})
// 农历只在日期变化时重新计算，秒钟跳动不重复构造 Intl 格式器。
const dayKey = computed(() => [now.value.getFullYear(), now.value.getMonth(), now.value.getDate()].join(','))
const dateLine = computed(() => {
  const [year, monthIndex, dayOfMonth] = dayKey.value.split(',').map(Number)
  const date = new Date(year, monthIndex, dayOfMonth)
  let lunar = ''
  try {
    const parts = new Intl.DateTimeFormat('zh-CN-u-ca-chinese', { month: 'long', day: 'numeric' }).formatToParts(date)
    const month = parts.find((part) => part.type === 'month')?.value ?? ''
    const day = Number(parts.find((part) => part.type === 'day')?.value ?? 0)
    if (month && day) lunar = month + lunarDayName(day)
  } catch {}
  return {
    monthDay: date.getMonth() + 1 + '月' + date.getDate() + '日',
    week: '星期' + '日一二三四五六'[date.getDay()],
    lunar,
  }
})
// 默认字体走宿主继承，保留桌面已有的 HarmonyOS_Sans 字形度量。
const fontFamily = (font) => (font === 'HarmonyOS_Sans' ? 'inherit' : font)
const rootStyle = computed(() => ({
  '--time-size': Number(settings.value.size || 89) + 'px',
  '--time-font': fontFamily(settings.value.font),
  '--time-fontWeight': String(Number(settings.value.fontWeight) || 400),
  '--time-sec': settings.value.sec ? 'inline' : 'none',
  '--time-color': settings.value.color,
  '--time-gap': Number(settings.value.timeGap || 0) + 'px',
  '--date-size': Number(settings.value.dateSize || 14) + 'px',
  '--date-font': fontFamily(settings.value.dateFont),
  '--date-gap': Number(settings.value.dateGap || 0) + 'px',
}))
// 与原时钟一致：这些字体的冒号不做抬升，避免字形基线错位。
const fontAlign = computed(() => ['BungeeHairline', 'inherit', 'Silkscreen', 'Merriweather', 'SFUI'].includes(settings.value.font))
// 显示项统一走方块按钮：布尔项直接取反，日期项在 inline/none 间切换，粗体在 600/400 间切换。
const toggleFlag = (key) => {
  settings.value[key] = !settings.value[key]
  save()
}
const toggleText = (key) => {
  settings.value[key] = settings.value[key] === 'none' ? 'inline' : 'none'
  save()
}
const toggleBold = () => {
  settings.value.fontWeight = String(settings.value.fontWeight) === '600' ? 400 : 600
  save()
}
const pickColor = (color) => {
  settings.value.color = color
  save()
}
const update = () => save()
onBeforeUnmount(() => {
  clearTimeout(timer)
})
</script>
<template>
  <div class="clock" :style="rootStyle">
    <div class="time" :class="{ 'fontFamily-align': fontAlign }"
      ><time class="hh">{{ parts.hour }}</time
      ><span class="colon">:</span><time class="mm">{{ parts.minute }}</time
      ><span class="colon" style="display: var(--time-sec)">:</span><span class="sec">{{ parts.second }}</span></div
    >
    <div class="date"
      ><span v-if="settings.month !== 'none'">{{ dateLine.monthDay }}</span
      ><span v-if="settings.week !== 'none'" class="week">{{ dateLine.week }}</span
      ><span v-if="settings.lunar !== 'none'">{{ dateLine.lunar }}</span></div
    >
  </div>
  <NativeWidgetDialog v-if="settingsOpen" title="时钟设置" :width="520" :height="660" @close="emit('close')"
    ><section class="settings">
      <h2>时钟设置</h2>
      <p class="hint">修改后自动保存在本地。</p>
      <!-- 预览与卡片共用同一套样式和设置，调整时立即看到效果。 -->
      <div class="preview"
        ><div class="clock" :style="rootStyle">
          <div class="time" :class="{ 'fontFamily-align': fontAlign }"
            ><time class="hh">{{ parts.hour }}</time
            ><span class="colon">:</span><time class="mm">{{ parts.minute }}</time
            ><span class="colon" style="display: var(--time-sec)">:</span><span class="sec">{{ parts.second }}</span></div
          >
          <div class="date"
            ><span v-if="settings.month !== 'none'">{{ dateLine.monthDay }}</span
            ><span v-if="settings.week !== 'none'" class="week">{{ dateLine.week }}</span
            ><span v-if="settings.lunar !== 'none'">{{ dateLine.lunar }}</span></div
          >
        </div></div
      >
      <h3>时间显示</h3>
      <div class="check-row">
        <button type="button" class="check-btn" :aria-pressed="settings.hour24" @click="toggleFlag('hour24')">24 小时制</button>
        <button type="button" class="check-btn" :aria-pressed="settings.sec" @click="toggleFlag('sec')">秒</button>
        <button type="button" class="check-btn" :aria-pressed="String(settings.fontWeight) === '600'" @click="toggleBold">粗体</button>
      </div>
      <div class="fields">
        <label class="field"
          ><span>字号</span><input type="range" min="30" max="130" v-model.number="settings.size" @input="update"
        /></label>
        <label class="field"
          ><span>字体</span
          ><select v-model="settings.font" @change="update"
            ><option v-for="font in fonts" :key="font" :value="font">{{ font }}</option></select
          ></label
        >
        <label class="field"
          ><span>间距</span><input type="range" min="0" max="40" v-model.number="settings.timeGap" @input="update"
        /></label>
      </div>
      <h3>日期行</h3>
      <div class="check-row">
        <button type="button" class="check-btn" :aria-pressed="settings.month !== 'none'" @click="toggleText('month')">月日</button>
        <button type="button" class="check-btn" :aria-pressed="settings.week !== 'none'" @click="toggleText('week')">星期</button>
        <button type="button" class="check-btn" :aria-pressed="settings.lunar !== 'none'" @click="toggleText('lunar')">农历</button>
      </div>
      <div class="fields">
        <label class="field"
          ><span>字号</span><input type="range" min="8" max="28" v-model.number="settings.dateSize" @input="update"
        /></label>
        <label class="field"
          ><span>字体</span
          ><select v-model="settings.dateFont" @change="update"
            ><option v-for="font in fonts" :key="font" :value="font">{{ font }}</option></select
          ></label
        >
        <label class="field"
          ><span>行距</span><input type="range" min="0" max="30" v-model.number="settings.dateGap" @input="update"
        /></label>
      </div>
      <h3>颜色</h3>
      <div class="colors"
        ><button
          v-for="color in colors"
          :key="color"
          type="button"
          :style="{ background: color }"
          :aria-label="color"
          :aria-pressed="String(settings.color) === color"
          @click="pickColor(color)"
        ></button
      ></div> </section
  ></NativeWidgetDialog>
</template>
<style scoped>
/* 表盘排版严格沿用原时钟：无额外间距、冒号按字号抬升、日期行紧凑排列。 */
.clock {
  width: 100%;
  height: 100%;
  container-type: size;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  color: var(--time-color, #fff);
}
.clock .time {
  display: inline-block;
  font-size: min(var(--time-size, 89px), 21cqw, 72cqh);
  line-height: 1.02;
  font-family: var(--time-font);
  font-weight: var(--time-fontWeight);
  text-shadow: 0 2px 6px rgba(0, 0, 0, 0.16);
  transition: font 0.2s;
}
.clock .time .colon {
  vertical-align: calc(var(--time-size, 89px) / 12);
  /* 时分秒之间的距离由设置面板控制，用冒号两侧外边距实现且不破坏基线抬升。 */
  margin: 0 var(--time-gap, 0px);
}
.clock .time.fontFamily-align .colon {
  vertical-align: unset !important;
}
.clock .sec {
  display: var(--time-sec, inline);
}
/* 日期行的字体、字号与距时间行的行距均由设置面板单独控制。 */
.clock .date {
  font-family: var(--date-font);
  font-size: var(--date-size, 14px);
  line-height: 1.6;
  margin-top: var(--date-gap, 2px);
  opacity: 0.88;
  text-align: center;
  text-shadow: 0 2px 4px rgba(0, 0, 0, 0.16);
}
.clock .date span {
  margin: 0 2px;
}
.clock .date .week {
  margin: 0 6px;
}
.settings {
  width: 100%;
  height: 100%;
  overflow: auto;
  padding: 16px 20px 28px;
  box-sizing: border-box;
  color: var(--d-main, #183153);
}
/* 面板顶部内嵌卡片预览，深色底沿用桌面观感，设置改动可即时看到效果。 */
.settings .preview {
  height: 110px;
  box-sizing: border-box;
  border: 1px solid rgba(127, 140, 160, 0.25);
  border-radius: 10px;
  background: #1b2434;
  overflow: hidden;
  margin: 0 0 10px;
}
.settings .preview .clock {
  height: 100%;
}
.settings h2 {
  margin: 0 0 4px;
  font-size: 18px;
  font-weight: 600;
}
.settings .hint {
  margin: 0 0 16px;
  font-size: 12px;
  opacity: 0.6;
}
.settings h3 {
  margin: 16px 0 8px;
  font-size: 14px;
  font-weight: 500;
}
/* 时间显示项与日期显示项统一用 checkbox-btn 方块按钮切换。 */
.settings .check-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.settings .check-btn {
  padding: 6px 12px;
  border: 1px solid rgba(127, 140, 160, 0.35);
  border-radius: 8px;
  background: rgba(127, 140, 160, 0.1);
  color: inherit;
  font: inherit;
  font-size: 13px;
  line-height: 1.3;
  cursor: pointer;
}
.settings .check-btn[aria-pressed='true'] {
  border-color: #1890ff;
  background: rgba(24, 144, 255, 0.18);
  color: #1890ff;
}
.settings .fields {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
/* 字号等输入行与上方按钮组保持间隔，避免紧贴。 */
.settings .check-row + .fields {
  margin-top: 12px;
}
.settings .field {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 11px;
  border-radius: 9px;
  background: rgba(127, 140, 160, 0.12);
  font-size: 13px;
}
.settings .field > span {
  flex: 0 0 auto;
}
.settings input[type='range'] {
  flex: 1;
  min-width: 0;
}
.settings select {
  flex: 1;
  min-width: 0;
  padding: 5px;
  border: 1px solid #8885;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font: inherit;
}
.settings .colors {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.settings .colors button {
  width: 30px;
  height: 30px;
  border: 2px solid transparent;
  border-radius: 50%;
  cursor: pointer;
  box-shadow: 0 1px 4px #0003;
}
.settings .colors button[aria-pressed='true'] {
  border-color: #1890ff;
}
</style>
