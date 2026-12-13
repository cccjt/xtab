// ==UserScript==
// @name 时钟
// @description 数字时钟与日期；右键「属性」打开设置面板，设置保存在自己的云端空间
// @category 效率
// @size 2x5
// @version 1.0.0
// @author xTab 官方
// @require vue3
// ==/UserScript==
/* eslint-disable no-undef -- 沙箱运行时注入 Vue、root 与 GM_* 方法 */

// 开源时钟组件：默认值取自桌面迁移数据，之后完全由组件自己保存。
const { createApp, ref, computed, onBeforeUnmount } = Vue
const defaults = {
  show: true,
  size: 89,
  color: '#fff',
  fontWeight: 400,
  font: 'HarmonyOS_Sans',
  hour24: true,
  sec: true,
  month: 'inline',
  week: 'inline',
  lunar: 'inline',
}
const fonts = ['HarmonyOS_Sans', 'Arial', 'Microsoft YaHei', 'Georgia', 'monospace']
const colors = ['#fff', '#9de5fe', '#b8ceff', '#efabc4', '#daccfd', '#df98fe', '#fceaba', '#f4f7ca', '#d0eabb']
let hostTime = {}
try { hostTime = JSON.parse((GM_info.data && GM_info.data.timeJson) || '{}') || {} } catch {}
const initial = { ...defaults, ...hostTime }
const settings = ref(initial)
const plain = (value) => JSON.parse(JSON.stringify(value))
const pad = (value) => String(value).padStart(2, '0')
const save = () => void GM_cloudStorage.setItem('settings', plain(settings.value)).catch(() => {})

// 沙箱外卡片外壳：取消桌面悬停阴影与按下缩放，并注册「属性」右键入口。
const card = GM_getCard()
card.style.setProperty('box-shadow', 'none')
card.style.setProperty('transform', 'none')
card.menu.add({ label: '属性', divider: true }, () => void GM_openDetail({ width: 520, height: 560 }))

GM_addStyle(`
  :root{color:#fff;font-family:Arial,"Microsoft YaHei",sans-serif}
  #root{width:100%;height:100%;box-sizing:border-box;overflow:hidden}
  .clock{width:100%;height:100%;container-type:size;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:.2em;text-shadow:0 2px 6px rgba(0,0,0,.16)}
  .clock .time{line-height:1.02;font-variant-numeric:tabular-nums;letter-spacing:-.04em}
  .clock .colon{opacity:.75}
  .clock .sec{font-size:.62em}
  .clock .date{display:flex;flex-wrap:wrap;justify-content:center;gap:.8em;font-size:clamp(9px,3.4cqw,14px);line-height:1.6;letter-spacing:.08em;opacity:.92}
  .settings{width:100%;height:100%;overflow:auto;padding:16px 20px 28px;box-sizing:border-box;color:var(--d-main,#183153)}
  .settings h2{margin:0 0 4px;font-size:18px;font-weight:600}
  .settings .hint{margin:0 0 16px;font-size:12px;opacity:.6}
  .settings .grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
  .settings label,.settings .field{display:flex;align-items:center;gap:8px;padding:9px 11px;border-radius:9px;background:rgba(127,140,160,.12);font-size:13px}
  .settings input[type=range]{flex:1;min-width:0}
  .settings select{flex:1;min-width:0;padding:5px;border:1px solid #8885;border-radius:6px;background:transparent;color:inherit;font:inherit}
  .settings h3{margin:18px 0 8px;font-size:14px;font-weight:500}
  .settings .colors{display:flex;flex-wrap:wrap;gap:8px}
  .settings .colors button{width:30px;height:30px;border:2px solid transparent;border-radius:50%;cursor:pointer;box-shadow:0 1px 4px #0003}
  .settings .colors button[aria-pressed=true]{border-color:#1890ff}
`)

GM_cloudStorage
  .getItem('settings')
  .then((saved) => {
    if (saved && typeof saved === 'object') settings.value = { ...initial, ...saved }
    save()
  })
  .catch(() => {})

const app = createApp({
  setup() {
    const now = ref(new Date())
    const timer = setInterval(() => { now.value = new Date() }, 250)
    const view = ref(GM_info.view)
    const offView = GM_onViewChange((next) => { view.value = next })
    const parts = computed(() => {
      const date = now.value
      let hour = date.getHours()
      if (!settings.value.hour24) hour = hour % 12 || 12
      return { hour: pad(hour), minute: pad(date.getMinutes()), second: pad(date.getSeconds()) }
    })
    const dateLine = computed(() => {
      const date = now.value
      let lunar = ''
      try {
        lunar = new Intl.DateTimeFormat('zh-CN-u-ca-chinese', { month: 'long', day: 'numeric' }).format(date)
      } catch {}
      return {
        monthDay: date.getMonth() + 1 + '月' + date.getDate() + '日',
        week: '星期' + '日一二三四五六'[date.getDay()],
        lunar,
      }
    })
    const timeStyle = computed(() => ({
      color: settings.value.color,
      fontWeight: Number(settings.value.fontWeight) || 400,
      fontFamily: settings.value.font === 'HarmonyOS_Sans' ? 'inherit' : settings.value.font,
      fontSize: 'min(' + Number(settings.value.size || 89) + 'px, 21cqw, 62cqh)',
    }))
    const switchText = (key, event) => { settings.value[key] = event.target.checked ? 'inline' : 'none'; save() }
    const toggleBold = (event) => { settings.value.fontWeight = event.target.checked ? 600 : 400; save() }
    const pickColor = (color) => { settings.value.color = color; save() }
    const update = () => save()
    onBeforeUnmount(() => { clearInterval(timer); offView() })
    return { settings, view, parts, dateLine, timeStyle, fonts, colors, switchText, toggleBold, pickColor, update }
  },
  template: `
    <div v-if="view==='card'" v-show="settings.show" class="clock" :style="timeStyle">
      <div class="time"><span>{{ parts.hour }}</span><span class="colon">:</span><span>{{ parts.minute }}</span><template v-if="settings.sec"><span class="colon">:</span><span class="sec">{{ parts.second }}</span></template></div>
      <div class="date"><span v-if="settings.month!=='none'">{{ dateLine.monthDay }}</span><span v-if="settings.week!=='none'">{{ dateLine.week }}</span><span v-if="settings.lunar!=='none'">{{ dateLine.lunar }}</span></div>
    </div>
    <section v-else class="settings">
      <h2>时钟设置</h2>
      <p class="hint">设置保存在当前组件，登录后在设备间同步。</p>
      <div class="grid">
        <label><input type="checkbox" v-model="settings.show" @change="update">显示时间</label>
        <label><input type="checkbox" :checked="settings.month!=='none'" @change="switchText('month',$event)">月日</label>
        <label><input type="checkbox" :checked="settings.week!=='none'" @change="switchText('week',$event)">星期</label>
        <label><input type="checkbox" :checked="settings.lunar!=='none'" @change="switchText('lunar',$event)">农历</label>
        <label><input type="checkbox" v-model="settings.hour24" @change="update">24 小时制</label>
        <label><input type="checkbox" v-model="settings.sec" @change="update">显示秒</label>
        <label><input type="checkbox" :checked="String(settings.fontWeight)==='600'" @change="toggleBold">粗体</label>
        <label class="field">字号 <input type="range" min="30" max="130" v-model.number="settings.size" @input="update"></label>
        <label class="field">字体 <select v-model="settings.font" @change="update"><option v-for="font in fonts" :key="font" :value="font">{{ font }}</option></select></label>
      </div>
      <h3>颜色</h3>
      <div class="colors"><button v-for="color in colors" :key="color" type="button" :style="{background:color}" :aria-label="color" :aria-pressed="String(settings.color)===color" @click="pickColor(color)"></button></div>
    </section>
  `,
})
app.config.errorHandler = (error) => { setTimeout(() => { throw error }, 0) }
app.mount(root)
GM_onDispose(() => app.unmount())
