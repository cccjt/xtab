// ==UserScript==
// @name 日历
// @description 原版日历独立插件：公历、农历、节日节气、黄历与日期计算，离线可用。
// @category 生活
// @size 2x2
// @version 1.0.0
// @author 云创未来
// @require vue3
// ==/UserScript==

/* global GM_addStyle, GM_cloudStorage, GM_info, GM_loadLibrary, GM_onDispose, GM_onViewChange, GM_openDetail, Vue, root */

// 在插件沙箱中加载本地历法库，所有日期计算均不依赖网络。
(async function () {
  let disposed = false;
  let app;
  let timer;
  let unwatchView;
  let unwatchStorage;
  GM_onDispose(() => {
    disposed = true;
    clearInterval(timer);
    unwatchView?.();
    unwatchStorage?.();
    app?.unmount();
  });
  root.textContent = '正在加载日历…';
  await GM_loadLibrary('assets/tyme.js');
  if (disposed) return;
  const { SolarDay, SolarMonth, SolarTerm, LunarDay, LegalHoliday, Event, EventManager } = globalThis.XtabCalendar;
  // 保留原版补充的母亲节、父亲节规则。
  EventManager.update('母亲节', Event.builder().solarWeek(5, 2, 0).name('母亲节').build());
  EventManager.update('父亲节', Event.builder().solarWeek(6, 3, 0).name('父亲节').build());
  const { ref, computed } = Vue;
  const selected = ref(new Date());
  const today = ref(new Date());
  const view = ref(GM_info.view || 'card');
  const weekBegin1 = ref(false);
  const error = ref('');
  const tab = ref('calendar');
  const tool = ref('dates');
  const startDate = ref(dateKey(today.value));
  const endDate = ref(dateKey(today.value));
  const deltaDays = ref(1);
  const holidayYear = ref(today.value.getFullYear());
  const cache = new Map();

  // 将本地日期转换为稳定键，避免 UTC 时差导致跨日。
  function dateKey(date) {
    return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
  }
  // 公历历史上跳过的十天由原版历法库统一处理。
  function solar(date) {
    return SolarDay.fromYmd(date.getFullYear(), date.getMonth() + 1, date.getDate());
  }
  function fromSolar(value) {
    const date = new Date(0);
    date.setFullYear(value.getYear(), value.getMonth() - 1, value.getDay());
    date.setHours(12, 0, 0, 0);
    return date;
  }
  function parseDate(value) {
    const parts = String(value).split('-').map(Number);
    if (parts.length !== 3 || parts.some(n => !Number.isInteger(n))) throw Error('请选择完整日期');
    return fromSolar(SolarDay.fromYmd(...parts));
  }
  // 每个日期缓存农历和节日，连续切换月份不重复进行昂贵计算。
  function dayInfo(date) {
    const key = dateKey(date);
    if (cache.has(key)) return cache.get(key);
    const day = solar(date);
    const lunar = day.getLunarDay();
    const festivals = [];
    const term = day.getTermDay();
    if (term.getDayIndex() === 0) festivals.push(term.getSolarTerm().getName());
    if (day.getFestival()) festivals.push(day.getFestival().getName());
    festivals.push(...Event.fromSolarDay(day).map(item => item.getName()));
    if (key.endsWith('-10-31')) festivals.push('万圣夜');
    if (key.endsWith('-11-01')) festivals.push('万圣节');
    if (lunar.getFestival()) festivals.push(lunar.getFestival().getName());
    const holiday = day.getLegalHoliday();
    const data = {
      key, date, day, lunar, number: date.getDate(), weekday: day.getWeek().getIndex(),
      label: festivals.at(-1) || (lunar.getName() === '初一' ? lunar.getLunarMonth().getName() : lunar.getName()),
      festivals: [...new Set(festivals)],
      lunarText: lunar.getLunarMonth().getName() + lunar.getName(),
      isWork: Boolean(holiday?.isWork()), isRest: Boolean(holiday && !holiday.isWork()),
    };
    if (cache.size >= 800) cache.delete(cache.keys().next().value);
    cache.set(key, data);
    return data;
  }
  const current = computed(() => dayInfo(selected.value));
  const todayKey = computed(() => dateKey(today.value));
  const weekdays = computed(() => weekBegin1.value ? ['一', '二', '三', '四', '五', '六', '日'] : ['日', '一', '二', '三', '四', '五', '六']);
  const cells = computed(() => {
    const first = SolarDay.fromYmd(selected.value.getFullYear(), selected.value.getMonth() + 1, 1);
    const offset = (first.getWeek().getIndex() - (weekBegin1.value ? 1 : 0) + 7) % 7;
    return Array.from({ length: 42 }, (_, index) => dayInfo(fromSolar(first.next(index - offset))));
  });
  const details = computed(() => {
    const { day, lunar } = current.value;
    const stem = lunar.getSixtyCycle().getHeavenStem();
    const cycle = lunar.getYearSixtyCycle();
    return {
      week: day.getSolarWeek(weekBegin1.value ? 1 : 0).getIndexInYear() + 1,
      dayOfYear: day.getIndexInYear() + 1,
      zodiac: cycle.getEarthBranch().getZodiac().getName(),
      cycle: `${cycle.getName()}年 ${lunar.getMonthSixtyCycle().getName()}月 ${lunar.getSixtyCycleDay().getName()}`,
      constellation: day.getConstellation().getName() + '座',
      yi: lunar.getRecommends().map(item => item.getName()).join('，'),
      ji: lunar.getAvoids().map(item => item.getName()).join('，'),
      phase: lunar.getPhase().getName(), phenology: day.getPhenology().getName(),
      positions: [['喜神', stem.getJoyDirection()], ['阳贵神', stem.getYangDirection()], ['阴贵神', stem.getYinDirection()], ['福神', stem.getMascotDirection()], ['财神', stem.getWealthDirection()]].map(([name, direction]) => `${name}方位：${direction.getName()}`),
    };
  });
  // 月份切换选择当月一日，回今天则恢复实时日期。
  function moveMonth(amount) {
    const month = solar(selected.value).getSolarMonth().next(amount);
    if (month.getYear() < 1600 || month.getYear() > 9998) return;
    selected.value = fromSolar(month.getFirstDay());
  }
  function goToday() { selected.value = new Date(); today.value = new Date(); }
  function chooseDate(date) { selected.value = new Date(date); }
  function chooseMonth(event) {
    const [year, month] = event.target.value.split('-').map(Number);
    if (year >= 1600 && year <= 9998 && month >= 1 && month <= 12) selected.value = fromSolar(SolarDay.fromYmd(year, month, 1));
  }
  function jumpFestival(event) {
    const year = selected.value.getFullYear();
    const value = event.target.value;
    const lunar = { chunjie: [1, 1], duanwu: [5, 5], zhongqiu: [8, 15] }[value];
    const fixed = { yuandan: [1, 1], laodong: [5, 1], guoqing: [10, 1] }[value];
    if (lunar) selected.value = fromSolar(LunarDay.fromYmd(year, ...lunar).getSolarDay());
    else if (fixed) selected.value = fromSolar(SolarDay.fromYmd(year, ...fixed));
    else if (value === 'qingming') selected.value = fromSolar(SolarTerm.fromName(year, '清明').getSolarDay());
    event.target.value = '';
  }
  async function saveWeekStart() {
    weekBegin1.value = !weekBegin1.value;
    try { await GM_cloudStorage.setItem('weekBegin1', weekBegin1.value); error.value = ''; }
    catch (cause) { error.value = '一周开始日保存失败：' + cause.message; }
  }
  async function readWeekStart() {
    try { const stored = await GM_cloudStorage.getItem('weekBegin1'); if (!disposed) weekBegin1.value = stored === true; }
    catch (cause) { if (!disposed) error.value = '偏好读取失败：' + cause.message; }
  }
  function openDetail() { GM_openDetail().catch(cause => { error.value = cause.message; }); }
  let lastWheel = 0;
  function wheel(event) {
    const now = Date.now();
    if (Math.abs(event.deltaY) > 0 && now - lastWheel > 150) { lastWheel = now; moveMonth(event.deltaY > 0 ? 1 : -1); }
  }
  // 工具使用同一历法库计算日差，避免夏令时造成非整数日。
  const calculations = computed(() => {
    try {
      const start = solar(parseDate(startDate.value));
      const end = solar(parseDate(endDate.value));
      const days = end.subtract(start);
      const offset = Number(deltaDays.value);
      if (!Number.isInteger(offset) || Math.abs(offset) > 1000000) throw Error('间隔天数需为 ±1000000 内的整数');
      const result = start.next(offset);
      let work = 0;
      if (tool.value === 'work') {
        if (days > 36600) throw Error('工作日计算跨度请控制在 100 年内');
        for (let n = 1; n <= days; n++) {
          const day = start.next(n);
          const holiday = LegalHoliday.fromYmd(day.getYear(), day.getMonth(), day.getDay());
          if (holiday ? holiday.isWork() : ![0, 6].includes(day.getWeek().getIndex())) work++;
        }
      }
      return { days, work, result: `${result.getYear()}年${result.getMonth()}月${result.getDay()}日 周${result.getWeek().getName()}` };
    } catch (cause) { return { error: cause.message }; }
  });
  const holidays = computed(() => {
    if (tab.value !== 'tools' || tool.value !== 'holidays') return [];
    const year = Number(holidayYear.value);
    if (!Number.isInteger(year) || year < 1600 || year > 9998) return [];
    const first = SolarDay.fromYmd(year, 1, 1);
    const last = SolarDay.fromYmd(year, 12, 31);
    const result = [];
    for (let n = 0; n <= last.subtract(first); n++) {
      const info = dayInfo(fromSolar(first.next(n)));
      if (info.festivals.length) result.push(info);
    }
    return result;
  });

  GM_addStyle(`
    @font-face{font-family:HarmonyOS_Sans;src:url("./assets/HarmonyOS_Sans.woff") format("woff");font-display:swap}
    #root{container-type:size;overflow:hidden;color:#303133;font-family:HarmonyOS_Sans,"Microsoft YaHei",sans-serif;background:#fff}
    .calendar-plugin{--d-label:#303133;--muted:#909399;--panel:#fff;--page:#f5f6f8;--line:#e8e9ed;--primary:#367df1;width:100%;height:100%;overflow:hidden;box-sizing:border-box}
    .calendar-plugin *{box-sizing:border-box}.calendar-plugin button,.calendar-plugin input,.calendar-plugin select{font:inherit;color:inherit}.calendar-plugin button{border:0;cursor:pointer;background:none}.calendar-plugin button:focus-visible{outline:2px solid #367df1;outline-offset:-2px}.calendar-plugin p{margin:0}.calendar-plugin button:disabled{opacity:.4;cursor:default}.calendar-error{font-size:12px;padding:6px;color:#c53737;background:#fff0f0}
    .calendar-icon{position:relative;height:100%;width:100%;font-size:clamp(12px,min(14.7cqh,14.7cqw),36px);background:var(--panel);color:var(--d-label)}
    .calendar-icon-wrap,.calendar-icon-body{display:block;width:100%;height:100%}.calendar-icon-body{overflow:hidden;text-align:center}.icon-date{height:25%;display:flex;align-items:center;justify-content:center;gap:.3em;font-size:.76em;background:#ff5a5d;color:white}.icon-date button{padding:0}.card-arrow{display:none;font-size:1.2em}.calendar-icon:hover .card-arrow,.calendar-icon:focus-within .card-arrow{display:block}.calendar-day-number{display:flex;align-items:center;justify-content:center;height:42%;font-size:2.4em;font-weight:bold;cursor:pointer}.calendar-summary{height:33%;font-size:.58em;line-height:1.5;cursor:pointer}.calendar-summary p:first-child{color:var(--muted)}.card-month-grid{display:none}
    .d-calendar{width:100%;height:100%;display:flex;flex-direction:column}.d-calendar-week,.d-calendar-body{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));padding:0;margin:0;list-style:none}.d-calendar-week{height:9%;align-items:center;text-align:center;flex-shrink:0}.d-calendar-body{flex:1;min-height:0;grid-template-rows:repeat(6,minmax(0,1fr));text-align:center}.d-calendar-body li{display:flex;align-items:center;justify-content:center;min-width:0;min-height:0;padding:2px}.d-calendar-week .weekend,.calendar-day.weekend{color:#ff5a5d}.calendar-day{position:relative;width:100%;height:100%;border:2px solid transparent!important;border-radius:10px;display:flex;align-items:center;justify-content:center;flex-direction:column;min-width:0}.calendar-day:hover{border-color:#bbb!important}.calendar-day.isSelect{border-color:#367df1!important}.calendar-day.otherMonth{opacity:.45}.calendar-day.dayHoliday{background:#fef5f5}.calendar-day.work{background:#f5f5f6}.calendar-day .badge{position:absolute;right:-3px;top:-3px;font-size:11px;line-height:16px;padding:0 3px;border-radius:4px;color:white;background:#eb3333}.calendar-day .badge.work-badge{background:#4e5877}.calendar-day .badge.today-badge{background:#367df1}.app-calendar-body-day{font-size:20px;font-weight:700}.calendar-day.weekend .app-calendar-body-day{font-weight:400}.app-calendar-body-holiday{font-size:12px;font-weight:400;color:var(--d-label);width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.app-calendar-body-holiday.festival{color:#ff5a5d}
    .calendar-wrap{height:100%;display:flex;flex-direction:column;background:var(--page)}.calendar-tabs{display:flex;justify-content:center;padding:10px;gap:8px;flex-shrink:0}.calendar-tabs button{border-radius:10px;padding:6px 18px;color:#606266}.calendar-tabs button.active{color:#367df1;background:#e6efff}.calendar-body{display:flex;flex:1;min-height:0;overflow:auto}.app-calendar-body{width:100%;display:flex;gap:10px;padding:0 12px 12px;min-height:0}.calendar-panel-main{display:flex;flex:1;min-width:0;flex-direction:column;overflow:hidden;padding:16px;background:var(--panel);border:1px solid var(--line);border-radius:20px}.calendar-toolbar{display:flex;align-items:center;flex-wrap:wrap;gap:6px;padding-bottom:12px;font-size:13px;flex-shrink:0}.calendar-toolbar button{background:var(--page);width:26px;height:26px;border-radius:8px}.calendar-toolbar input,.calendar-toolbar select{background:var(--page);border:0;border-radius:10px;padding:4px;min-width:0}.calendar-toolbar .today-btn{color:white;background:#367df1}.calendar-toolbar .week-start{margin-left:auto;width:auto;padding:0 8px}.calendar-panel-grid{flex:1;min-height:260px}.calendar-panel-aside{width:280px;flex-shrink:0;background:var(--panel);border:1px solid var(--line);border-radius:20px;overflow:auto}.calendar-detail{font-size:13px;line-height:20px;padding:16px}.detail-head{text-align:center;border-bottom:1px solid var(--line);padding-bottom:10px;margin-bottom:5px}.calendar-detail-day{display:inline-block;position:relative;width:80px;height:80px;line-height:90px;background:#367df1;color:#fff;border-radius:10px;font-size:50px;margin:6px 0!important}.calendar-detail-day:before{content:"";position:absolute;height:6px;width:6px;left:10px;top:10px;background:white;border-radius:50%;box-shadow:50px 0 white}.detail-row{display:flex;margin-top:5px;border-bottom:1px solid var(--line);padding-bottom:5px;gap:10px}.detail-title{flex-shrink:0;display:block;border-radius:6px;width:38px;height:20px;text-align:center;font-size:12px;background:#28ad55;color:white}.detail-row.ji .detail-title{background:#e24e4c}.detail-row.zodiac .detail-title{background:#ed625e}.detail-row.constellation .detail-title{background:#eb7dac}.detail-row.festivals .detail-title{background:#367df1}.detail-row.minor .detail-title{background:#909399}.detail-positions{margin-top:8px;color:#606266}
    .calendar-tools{display:flex;gap:10px;width:100%;padding:0 16px 12px;overflow:auto}.tools-menu{width:150px;flex-shrink:0;display:flex;flex-direction:column;gap:6px;padding:20px 8px;border:1px solid var(--line);border-radius:20px;background:var(--panel)}.tools-menu button{text-align:left;padding:10px;border-radius:8px}.tools-menu button.active{background:#e6efff;color:#367df1}.tools-content{flex:1;min-width:0;border:1px solid var(--line);border-radius:20px;background:var(--panel);padding:24px;overflow:auto}.date-tools{display:flex;gap:28px;flex-wrap:wrap}.date-tools section{flex:1;min-width:220px}.date-tools h3{font-size:15px;font-weight:400;margin:0 0 22px}.date-tools label{display:flex;align-items:center;gap:12px;margin-bottom:20px;font-size:14px}.date-tools input,.holiday-year input{min-width:0;padding:5px;border:1px solid var(--line);border-radius:6px}.date-tools .result{font-size:24px}.date-tools button{background:var(--page);padding:8px 30px;border-radius:8px}.calendar-holidays{margin-top:20px;padding-left:16px;border-left:2px solid var(--line)}.holiday-item{padding:8px 0;font-size:14px}.holiday-item small{color:#909399;margin-left:8px}.holiday-note{color:#909399;font-size:12px;line-height:1.6;margin-top:12px}
    @container (min-aspect-ratio: 8/5){.calendar-icon-wrap{width:40%}.calendar-icon .icon-date{background:var(--panel);color:var(--d-label);align-items:flex-end}.card-month-grid{display:block;position:absolute;left:40%;right:0;top:0;height:100%;padding:.4em;font-size:.56em}.card-month-grid .d-calendar-week{height:1.5em}.card-month-grid .d-calendar-body li{padding:0}.card-month-grid button{border:0!important;border-radius:50%;padding:0;font-size:inherit}.card-month-grid .isToday span{background:#ff5a5d;color:white;border-radius:50%;display:inline-flex;width:1.5em;height:1.5em;align-items:center;justify-content:center}}
    @container (max-width: 640px){.app-calendar-body{flex-direction:column;overflow:auto}.calendar-panel-main{flex:none;min-height:360px}.calendar-panel-aside{width:100%;overflow:visible}.calendar-tools{flex-direction:column}.tools-menu{flex-direction:row;width:100%;padding:8px;flex-wrap:wrap}.tools-content{overflow:visible}.calendar-body{overflow:auto}}
    @media(prefers-color-scheme:dark){#root{background:#242426}.calendar-plugin{--d-label:#eee;--muted:#929297;--panel:#29292c;--page:#202023;--line:#3b3b40;color:#eee}.calendar-tabs button{color:#ccc}.calendar-tabs button.active,.tools-menu button.active{background:#26354e;color:#8cb8ff}.calendar-day.dayHoliday{background:#3b2f32}.calendar-day.work{background:#262628}.detail-positions{color:#bbb}.calendar-error{background:#4b2525;color:#ffb6b6}}
  `);
  app = Vue.createApp({
    setup() {
      return { selected, current, todayKey, view, weekBegin1, weekdays, cells, details, error, tab, tool, startDate, endDate, deltaDays, calculations, holidayYear, holidays, dateKey, moveMonth, goToday, chooseDate, chooseMonth, jumpFestival, saveWeekStart, openDetail, wheel };
    },
    template: `
      <div class="calendar-plugin">
        <div v-if="error" class="calendar-error" role="alert">{{ error }}</div>
        <div v-if="view === 'card'" class="calendar-icon" :style="error ? 'height:calc(100% - 28px)' : ''">
          <div class="calendar-icon-wrap"><span class="calendar-icon-body">
            <div class="icon-date"><button class="card-arrow" title="上一个月" aria-label="上一个月" @click="moveMonth(-1)">‹</button><button title="回到今天" @click="goToday">{{ selected.getFullYear() }}年{{ selected.getMonth()+1 }}月</button><button class="card-arrow" title="下一个月" aria-label="下一个月" @click="moveMonth(1)">›</button></div>
            <div class="calendar-day-number" role="button" tabindex="0" aria-label="打开日历详情" @click="openDetail" @keydown.enter.prevent="openDetail" @keydown.space.prevent="openDetail">{{ current.number }}</div>
            <div class="calendar-summary" @click="openDetail"><p>第{{ details.dayOfYear }}天 第{{ details.week }}周</p><p>{{ current.lunarText }} 周{{ current.day.getWeek().getName() }}</p></div>
          </span></div>
          <div class="card-month-grid"><div class="d-calendar"><ul class="d-calendar-week"><li v-for="day in weekdays" :class="{weekend:day==='日'||day==='六'}">{{day}}</li></ul><ul class="d-calendar-body"><li v-for="cell in cells" :key="cell.key"><button class="calendar-day" :class="{otherMonth:cell.date.getMonth()!==selected.getMonth(),weekend:cell.weekday===0||cell.weekday===6,isToday:cell.key===todayKey}" :aria-label="cell.key" @click="chooseDate(cell.date)"><span>{{cell.number}}</span></button></li></ul></div></div>
        </div>
        <div v-else class="calendar-wrap">
          <nav class="calendar-tabs" aria-label="日历功能"><button :class="{active:tab==='calendar'}" @click="tab='calendar'">日历</button><button :class="{active:tab==='tools'}" @click="tab='tools'">工具</button></nav>
          <div class="calendar-body">
            <div v-if="tab==='calendar'" class="app-calendar-body">
              <section class="calendar-panel-main"><div class="calendar-toolbar"><input type="month" min="1600-01" max="9998-12" aria-label="选择年月" :value="dateKey(selected).slice(0,7)" @change="chooseMonth"><button aria-label="上一个月" title="上一个月" @click="moveMonth(-1)">‹</button><button aria-label="下一个月" title="下一个月" @click="moveMonth(1)">›</button><select aria-label="跳转节假日" @change="jumpFestival"><option value="">节假日</option><option value="yuandan">元旦</option><option value="chunjie">春节</option><option value="qingming">清明节</option><option value="laodong">劳动节</option><option value="duanwu">端午节</option><option value="zhongqiu">中秋节</option><option value="guoqing">国庆节</option></select><button class="today-btn" title="回到今天" @click="goToday">今</button><button class="week-start" title="切换一周开始日" @click="saveWeekStart">周{{weekBegin1?'一':'日'}}起</button></div>
                <div class="calendar-panel-grid" @wheel.prevent="wheel"><div class="d-calendar widget-calendar"><ul class="d-calendar-week"><li v-for="day in weekdays" :class="{weekend:day==='日'||day==='六'}">{{day}}</li></ul><ul class="d-calendar-body"><li v-for="cell in cells" :key="cell.key"><button class="calendar-day" :aria-label="cell.key+' '+cell.label" :aria-pressed="cell.key===current.key" :class="{isSelect:cell.key===current.key,otherMonth:cell.date.getMonth()!==selected.getMonth(),weekend:cell.weekday===0||cell.weekday===6,dayHoliday:cell.isRest,work:cell.isWork}" @click="chooseDate(cell.date)"><span v-if="cell.key===todayKey" class="badge today-badge">今</span><span v-else-if="cell.isWork" class="badge work-badge">班</span><span v-else-if="cell.isRest" class="badge">休</span><span class="app-calendar-body-day">{{cell.number}}</span><span class="app-calendar-body-holiday" :class="{festival:cell.festivals.length}" :title="cell.label">{{cell.label}}</span></button></li></ul></div></div>
              </section>
              <aside class="calendar-panel-aside"><div class="calendar-detail"><div class="detail-head"><p>{{current.key}} 周{{current.day.getWeek().getName()}}</p><p class="calendar-detail-day">{{current.number}}</p><p>{{current.lunarText}}</p><p>{{details.cycle}}</p><p>本年第{{details.week}}周，第{{details.dayOfYear}}天</p></div><div class="detail-row zodiac"><span class="detail-title">生肖</span><span>{{details.zodiac}}</span></div><div class="detail-row constellation"><span class="detail-title">星座</span><span>{{details.constellation}}</span></div><div v-if="current.festivals.length" class="detail-row festivals"><span class="detail-title">节日</span><span>{{current.festivals.join('，')}}</span></div><div class="detail-row"><span class="detail-title">宜</span><span>{{details.yi}}</span></div><div class="detail-row ji"><span class="detail-title">忌</span><span>{{details.ji}}</span></div><div class="detail-row minor"><span class="detail-title">月相</span><span>{{details.phase}}</span></div><div class="detail-row minor"><span class="detail-title">物候</span><span>{{details.phenology}}</span></div><div class="detail-positions"><p v-for="position in details.positions">{{position}}</p></div></div></aside>
            </div>
            <div v-else class="calendar-tools"><nav class="tools-menu" aria-label="日期工具"><button :class="{active:tool==='dates'}" @click="tool='dates'">日期差计算</button><button :class="{active:tool==='work'}" @click="tool='work'">工作日计算</button><button :class="{active:tool==='holidays'}" @click="tool='holidays'">节日大全</button></nav><div class="tools-content">
              <template v-if="tool!=='holidays'"><div class="date-tools"><section><h3>{{tool==='work'?'工作日间隔计算':'自然日间隔计算'}}：</h3><label>开始时间<input type="date" min="1600-01-01" max="9998-12-31" v-model="startDate"></label><label>结束时间<input type="date" min="1600-01-01" max="9998-12-31" v-model="endDate"></label><p class="result">{{tool==='work'?calculations.work:calculations.days}} {{tool==='work'?'个工作日':'天'}}</p><p v-if="tool==='work'" class="holiday-note">调休采用内置历法数据；未收录年份按周一至周五计算。结果不包含开始日。</p></section><section v-if="tool==='dates'"><h3>日期加减计算：</h3><label>开始时间<input type="date" min="1600-01-01" max="9998-12-31" v-model="startDate"></label><label>间隔天数<input type="number" v-model="deltaDays" min="-1000000" max="1000000"></label><p>{{calculations.result}}</p></section></div><p v-if="calculations.error" class="calendar-error" role="alert">{{calculations.error}}</p></template>
              <template v-else><label class="holiday-year">年份 <input type="number" min="1600" max="9998" v-model="holidayYear"></label><span class="holiday-note"> 选择年份后自动更新节日</span><div class="calendar-holidays"><div class="holiday-item" v-for="holiday in holidays" :key="holiday.key"><b>{{holiday.key.slice(5)}}</b> {{holiday.festivals.join('，')}}<small>{{holiday.lunarText}}</small></div></div></template>
            </div></div>
          </div>
        </div>
      </div>`,
  });
  app.mount(root);
  unwatchView = GM_onViewChange(value => { view.value = value; });
  unwatchStorage = GM_cloudStorage.onChange(event => { if (event.remote && (!event.key || event.key === 'weekBegin1')) void readWeekStart(); });
  void readWeekStart();
  // 跨午夜时更新当前日，用户正在浏览的历史日期保持不变。
  timer = setInterval(() => {
    const next = new Date();
    if (dateKey(next) !== dateKey(today.value)) {
      if (dateKey(selected.value) === dateKey(today.value)) selected.value = next;
      today.value = next;
    }
  }, 30000);
})().catch(error => { root.textContent = '日历加载失败：' + error.message; });
