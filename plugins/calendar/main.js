// ==UserScript==
// @name 日历
// @description 原版日历独立插件：公历、农历、节日节气、黄历与日期计算，离线可用。
// @category 生活
// @size 4x2
// @version 1.0.6
// @author 云创未来
// @require vue3
// ==/UserScript==

/* global GM_addStyle, GM_cloudStorage, GM_info, GM_loadLibrary, GM_onDispose, GM_onViewChange, GM_onLayoutChange, GM_openDetail, GM_closeDetail, GM_setDetailFullscreen, Vue, root */

// 在插件沙箱中加载本地历法库，所有日期计算均不依赖网络。
(async function () {
  let disposed = false;
  let app;
  let timer;
  let unwatchView;
  let unwatchLayout;
  let unwatchStorage;
  let preferencesReady = false, preferencesRevision = 0;
  let resetTimer;
  GM_onDispose(() => {
    disposed = true;
    clearInterval(timer);
    clearTimeout(resetTimer);
    unwatchLayout?.();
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
  let cardDate = new Date(selected.value);
  const size = ref(GM_info.size || '2x2');
  const theme = ref(GM_info.theme || 'light');
  const fullscreen = ref(false);
  const cardSize = computed(() => {
    const [h, w] = size.value.split('x').map(Number);
    return h === 1 ? (w === 1 ? '1x1' : '1x2') : w === 1 ? '2x1' : w >= 4 ? '2x4' : '2x2';
  });
  // 旧版默认每周从周一开始，已有持久化选择优先。
  const weekBegin1 = ref(true);
  const error = ref('');
  const tab = ref('calendar');
  const tool = ref('dates');
  const startDate = ref(dateKey(today.value));
  const endDate = ref(dateKey(today.value));
  const addStartDate = ref(dateKey(today.value));
  const workStartDate = ref(dateKey(today.value));
  const workEndDate = ref(dateKey(today.value));
  const deltaDays = ref(1);
  const holidayYear = ref(today.value.getFullYear());
  const cache = new Map();

  // 将本地日期转换为稳定键，避免 UTC 时差导致跨日。
  function dateKey(date) {
    return [String(date.getFullYear()).padStart(4, '0'), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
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
      label: lunar.getFestival()?.getName() || (key.endsWith('-11-01') ? '万圣节' : key.endsWith('-10-31') ? '万圣夜' : day.getFestival()?.getName() || Event.fromSolarDay(day)[0]?.getName() || (term.getDayIndex() === 0 ? term.getSolarTerm().getName() : '') || (lunar.getName() === '初一' ? lunar.getLunarMonth().getName() : lunar.getName())),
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
    const extra = [day.getNineDay(), day.getDogDay()].filter(Boolean).map(item => item.getName());
    const signs = {白羊:'♈️',金牛:'♉️',双子:'♊️',巨蟹:'♋️',狮子:'♌️',处女:'♍️',天秤:'♎️',天蝎:'♏️',射手:'♐️',摩羯:'♑️',水瓶:'♒️',双鱼:'♓️'};
    const diff = day.subtract(solar(today.value));
    const cycle = lunar.getYearSixtyCycle();
    return {
      week: day.getSolarWeek(weekBegin1.value ? 1 : 0).getIndexInYear() + 1,
      dayOfYear: day.getIndexInYear() + 1,
      zodiac: cycle.getEarthBranch().getZodiac().getName(),
      cycle: `${cycle.getName()}(${cycle.getEarthBranch().getZodiac().getName()})年 ${lunar.getMonthSixtyCycle().getName()}月 ${lunar.getSixtyCycleDay().getName()}`,
      constellation: day.getConstellation().getName() + '座 ' + (signs[day.getConstellation().getName()] || ''),
      festivals: [...new Set([...current.value.festivals, ...extra])],
      distance: diff === 0 ? '' : `距离${selected.value.getFullYear()}年${String(selected.value.getMonth()+1).padStart(2,'0')}月${String(selected.value.getDate()).padStart(2,'0')}日${diff > 0 ? '还有' : '已经过去'}${Math.abs(diff)}天`,
      yi: lunar.getRecommends().map(item => item.getName()).join('，'),
      ji: lunar.getAvoids().map(item => item.getName()).join('，'),
      phase: lunar.getPhase().getName().replace(/月$/, '').replace(/^新$/, '朔').replace(/^满$/, '望') + '月', phenology: day.getPhenology().getName(),
      positions: [['喜神', stem.getJoyDirection()], ['阳贵神', stem.getYangDirection()], ['阴贵神', stem.getYinDirection()], ['福神', stem.getMascotDirection()], ['财神', stem.getWealthDirection()]].map(([name, direction]) => `${name}方位：${direction.getName()}`),
    };
  });
  // 月份切换选择当月一日，回今天则恢复实时日期。
  function moveMonth(amount) {
    const month = solar(selected.value).getSolarMonth().next(amount);
    if (month.getYear() < 1 || month.getYear() > 9998) return;
    selected.value = fromSolar(month.getFirstDay());
  }
  function goToday() { clearTimeout(resetTimer); selected.value = new Date(); today.value = new Date(); }
  function moveCardMonth(amount) {
    moveMonth(amount);
    clearTimeout(resetTimer);
    // 详情和卡片各自保存日期，后台回今天不得改变详情正在查看的日期。
    resetTimer = setTimeout(() => {
      if (view.value === 'card') goToday();
      else cardDate = new Date();
    }, 60000);
  }
  function resetDifference() { startDate.value = dateKey(new Date()); endDate.value = dateKey(new Date()); }
  function resetAddition() { addStartDate.value = dateKey(new Date()); deltaDays.value = 1; }
  function resetWork() { workStartDate.value = dateKey(new Date()); workEndDate.value = dateKey(new Date()); }
  function chooseDate(date) { selected.value = new Date(date); }
  // 年份和月份分别修改，尽量保留原日并自动限制月底。
  function chooseYear(event) {
    const year = Number(event.target.value);
    if (!Number.isInteger(year) || year < 1 || year > 9998) return;
    let day = selected.value.getDate();
    while (day > 0) {
      try { selected.value = fromSolar(SolarDay.fromYmd(year, selected.value.getMonth() + 1, day)); return; }
      catch { day--; }
    }
  }
  function chooseMonth(event) {
    const [year, month] = event.target.value.split('-').map(Number);
    if (year >= 1 && year <= 9998 && month >= 1 && month <= 12) {
      let day = selected.value.getDate();
      while (day > 0) {
        try { selected.value = fromSolar(SolarDay.fromYmd(year, month, day)); return; }
        catch { day--; }
      }
    }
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
    if (!preferencesReady || disposed) return;
    ++preferencesRevision;
    weekBegin1.value = !weekBegin1.value;
    try { await GM_cloudStorage.setItem('weekBegin1', weekBegin1.value); error.value = ''; }
    catch (cause) { error.value = '一周开始日保存失败：' + cause.message; }
  }
  async function readWeekStart() {
    const revision = ++preferencesRevision;
    try { const stored = await GM_cloudStorage.getItem('weekBegin1'); if (!disposed && revision === preferencesRevision) { weekBegin1.value = typeof stored === 'boolean' ? stored : true; preferencesReady = true; error.value = ''; } }
    catch (cause) { if (!disposed && revision === preferencesRevision) { preferencesReady = false; error.value = '偏好读取失败：' + cause.message; } }
  }
  // 详情弹窗按原 850×610 等比增加 10% 至 935×671，仍隐藏标题栏并保留圆角。
  function openDetail() { GM_openDetail({ width: 935, height: 671, header: false, radius: 20 }).catch(cause => { error.value = cause.message; }); }
  function closeDetail() { GM_closeDetail().catch(cause => { error.value = cause.message; }); }
  function toggleFullscreen() { fullscreen.value = !fullscreen.value; GM_setDetailFullscreen(fullscreen.value).catch(cause => { error.value = cause.message; }); }
  let lastWheel = 0;
  function wheel(event) {
    const now = Date.now();
    if (Math.abs(event.deltaY) > 0 && now - lastWheel > 150) { lastWheel = now; moveMonth(event.deltaY > 0 ? 1 : -1); }
  }
  // 工具使用同一历法库计算日差，避免夏令时造成非整数日。
  const addition = computed(() => {
    try {
      const offset = Number(deltaDays.value);
      if (!Number.isInteger(offset) || Math.abs(offset) > 1000000) throw Error('间隔天数需为 ±1000000 内的整数');
      const target = solar(parseDate(addStartDate.value)).next(offset);
      return { result: `${target.getYear()}年${target.getMonth()}月${target.getDay()}日 周${target.getWeek().getName()}` };
    } catch (cause) { return { addError: cause.message }; }
  });
  const calculations = computed(() => {
    const extra = tool.value === 'dates' ? addition.value : {};
    try {
      const start = solar(parseDate(tool.value === 'work' ? workStartDate.value : startDate.value));
      const end = solar(parseDate(tool.value === 'work' ? workEndDate.value : endDate.value));
      const days = end.subtract(start);

      let work = 0;
      if (tool.value === 'work') {
        const workStart = solar(parseDate(workStartDate.value));
        const workDays = solar(parseDate(workEndDate.value)).subtract(workStart);
        if (workDays > 36600) throw Error('工作日计算跨度请控制在 100 年内');
        for (let n = 1; n <= workDays; n++) {
          const day = workStart.next(n);
          const holiday = LegalHoliday.fromYmd(day.getYear(), day.getMonth(), day.getDay());
          if (holiday ? holiday.isWork() : ![0, 6].includes(day.getWeek().getIndex())) work++;
        }
      }
      return { days, work, ...extra };
    } catch (cause) { return { error: cause.message, ...extra }; }
  });
  const holidays = computed(() => {
    if (tab.value !== 'tools' || tool.value !== 'holidays') return [];
    const year = Number(holidayYear.value);
    if (!Number.isInteger(year) || year < 1 || year > 9998) return [];
    const first = SolarDay.fromYmd(year, 1, 1);
    const last = SolarDay.fromYmd(year, 12, 31);
    const result = [];
    for (let n = 0; n <= last.subtract(first); n++) {
      const info = dayInfo(fromSolar(first.next(n)));
      const lunarFestival = info.lunar.getFestival();
      const solarFestival = info.day.getFestival();
      const term = info.day.getTermDay();
      const festivals = [...new Set([lunarFestival?.getName(), solarFestival?.getName(), ...Event.fromSolarDay(info.day).map(item => item.getName()), term.getDayIndex() === 0 ? term.getSolarTerm().getName() : null].filter(Boolean))];
      if (festivals.length) result.push({ ...info, festivals });
    }
    return result;
  });

  const holidayGroups = computed(() => {
    const groups = [];
    for (const item of holidays.value) {
      const month = item.date.getMonth() + 1;
      let group = groups.find(entry => entry.month === month);
      if (!group) { group = { month, items: [] }; groups.push(group); }
      group.items.push({ ...item, diff: item.day.subtract(solar(today.value)) });
    }
    return groups;
  });

  GM_addStyle(`
    @font-face{font-family:HarmonyOS_Sans;src:url("./assets/HarmonyOS_Sans.woff") format("woff");font-display:swap}
    #root{container-type:size;overflow:hidden;color:#303133;font-family:HarmonyOS_Sans,"Microsoft YaHei",sans-serif;background:#fff}
    .calendar-plugin{--d-label:#303133;--muted:#909399;--panel:#fff;--page:#f5f6f8;--line:#e8e9ed;--primary:#367df1;width:100%;height:100%;overflow:hidden;box-sizing:border-box}
    .calendar-plugin *{box-sizing:border-box}.calendar-plugin button,.calendar-plugin input,.calendar-plugin select{font:inherit;color:inherit}.calendar-plugin button{border:0;cursor:pointer;background:none}.calendar-plugin button:focus-visible{outline:2px solid #367df1;outline-offset:-2px}.calendar-plugin p{margin:0}.calendar-plugin button:disabled{opacity:.4;cursor:default}.calendar-error{font-size:12px;padding:6px;color:#c53737;background:#fff0f0}
    .calendar-icon{position:relative;height:100%;width:100%;font-size:clamp(12px,14.706cqh,36px);background:var(--panel);color:var(--d-label)}
    .calendar-icon-wrap,.calendar-icon-body{display:block;width:100%;height:100%}.calendar-icon-body{overflow:hidden;text-align:center}.icon-date{height:25%;display:flex;align-items:center;justify-content:center;gap:.3em;font-size:.76em;background:#ff5a5d;color:white}.icon-date button{padding:0}.card-arrow{display:none;font-size:1.2em}.size-2x4 .calendar-icon-wrap:hover .card-arrow,.size-2x4 .calendar-icon-wrap:focus-within .card-arrow{display:block}.calendar-day-number{display:flex;align-items:center;justify-content:center;height:42%;font-size:2.4em;font-weight:bold;cursor:pointer}.calendar-summary{height:33%;font-size:.58em;line-height:1.5;cursor:pointer}.calendar-summary p:first-child{color:var(--muted)}.card-month-grid{display:none}
    .d-calendar{width:100%;height:100%;display:flex;flex-direction:column}.d-calendar-week,.d-calendar-body{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));padding:0;margin:0;list-style:none}.d-calendar-week{height:9%;align-items:center;text-align:center;flex-shrink:0}.d-calendar-body{flex:1;min-height:0;grid-template-rows:repeat(6,minmax(0,1fr));text-align:center}.d-calendar-body li{display:flex;align-items:center;justify-content:center;min-width:0;min-height:0;padding:2px}.d-calendar-week .weekend,.calendar-day.weekend{color:#ff5a5d}.calendar-day{position:relative;width:100%;height:100%;border:2px solid transparent!important;border-radius:10px;display:flex;align-items:center;justify-content:center;flex-direction:column;min-width:0}.calendar-day:hover{border-color:#bbb!important}.calendar-day.isSelect{border-color:#367df1!important}.calendar-day.otherMonth{opacity:.45}.calendar-day.dayHoliday{background:#fef5f5}.calendar-day.work{background:#f5f5f6}.calendar-day .badge{position:absolute;right:-3px;top:-3px;font-size:11px;line-height:16px;padding:0 3px;border-radius:4px;color:white;background:#eb3333}.calendar-day .badge.work-badge{background:#4e5877}.calendar-day .badge.today-badge{background:#367df1}.app-calendar-body-day{font-size:20px;font-weight:700}.calendar-day.weekend .app-calendar-body-day{font-weight:400}.app-calendar-body-holiday{font-size:12px;font-weight:400;color:var(--d-label);width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.app-calendar-body-holiday.festival{color:#ff5a5d}
    .calendar-wrap{height:100%;display:flex;flex-direction:column;background:var(--page)}.calendar-tabs{display:flex;justify-content:center;padding:10px;gap:8px;flex-shrink:0}.calendar-tabs button{border-radius:10px;padding:6px 18px;color:#606266}.calendar-tabs button.active{color:#367df1;background:#e6efff}.calendar-body{display:flex;flex:1;min-height:0;overflow:auto}.app-calendar-body{width:100%;display:flex;gap:10px;padding:0 12px 12px;min-height:0}.calendar-panel-main{display:flex;flex:1;min-width:0;flex-direction:column;overflow:hidden;padding:16px;background:var(--panel);border:1px solid var(--line);border-radius:20px}.calendar-toolbar{display:flex;align-items:center;flex-wrap:wrap;gap:6px;padding-bottom:12px;font-size:13px;flex-shrink:0}.calendar-toolbar button{background:var(--page);width:26px;height:26px;border-radius:8px}.calendar-toolbar input[type=number]{width:100px}.calendar-toolbar input,.calendar-toolbar select{background:var(--page);border:0;border-radius:10px;padding:4px;min-width:0}.calendar-toolbar .today-btn{color:#367df1;background:var(--page)}.calendar-toolbar .today-btn.active{color:white;background:#367df1}.calendar-toolbar .week-start{margin-left:auto;width:auto;padding:0 8px}.calendar-panel-grid{flex:1;min-height:260px}.calendar-panel-aside{width:280px;flex-shrink:0;background:var(--panel);border:1px solid var(--line);border-radius:20px;overflow:auto}.calendar-detail{font-size:13px;line-height:20px;padding:16px}.detail-head{text-align:center;border-bottom:1px solid var(--line);padding-bottom:10px;margin-bottom:5px}.calendar-detail-day{display:inline-block;position:relative;width:80px;height:80px;line-height:90px;background:#367df1;color:#fff;border-radius:10px;font-size:50px;margin:6px 0!important}.calendar-detail-day:before{content:"";position:absolute;height:6px;width:6px;left:10px;top:10px;background:white;border-radius:50%;box-shadow:50px 0 white}.detail-row{display:flex;margin-top:5px;border-bottom:1px solid var(--line);padding-bottom:5px;gap:10px}.detail-title{flex-shrink:0;display:block;border-radius:6px;width:38px;height:20px;text-align:center;font-size:12px;background:#28ad55;color:white}.detail-row.ji .detail-title{background:#e24e4c}.detail-row.zodiac .detail-title{background:#ed625e}.detail-row.constellation .detail-title{background:#eb7dac}.detail-row.festivals .detail-title{background:#367df1}.detail-row.minor .detail-title{background:#909399}.detail-positions{margin-top:8px;color:#606266}
    .calendar-tools{display:flex;gap:10px;width:100%;padding:0 16px 12px;overflow:auto}.tools-menu{width:180px;flex-shrink:0;display:flex;flex-direction:column;gap:6px;padding:20px 8px;border:1px solid var(--line);border-radius:20px;background:var(--panel)}.tools-menu button{text-align:left;padding:10px;border-radius:8px}.tools-menu button.active{background:#e6efff;color:#367df1}.tools-content{flex:1;min-width:0;border:1px solid var(--line);border-radius:20px;background:var(--panel);padding:24px;overflow:auto}.date-tools{display:flex;gap:28px;flex-wrap:wrap}.date-tools section{flex:1;min-width:220px}.date-tools h3{font-size:15px;font-weight:400;margin:0 0 22px}.date-tools label{display:flex;align-items:center;gap:12px;margin-bottom:20px;font-size:14px}.date-tools input,.holiday-year input{min-width:0;padding:5px;border:1px solid var(--line);border-radius:6px}.date-tools .result{font-size:24px}.date-tools button{background:var(--page);padding:8px 30px;border-radius:8px}.calendar-holidays{margin-top:20px;padding-left:16px;border-left:2px solid var(--line)}.holiday-item{padding:8px 0;font-size:14px}.holiday-item small{color:#909399;margin-left:8px}.holiday-note{color:#909399;font-size:12px;line-height:1.6;margin-top:12px}
    .calendar-header{height:52px;display:flex;align-items:center;justify-content:space-between;padding:0 8px;flex-shrink:0;position:relative;background:var(--panel);border-bottom:1px solid var(--line)}.calendar-header .calendar-tabs{position:absolute;left:50%;transform:translateX(-50%)}.calendar-logo{display:inline-flex;align-items:center;gap:12px;font-size:20px;font-weight:600}.calendar-logo i{display:grid;place-items:center;width:36px;height:36px;border-radius:8px;background:#367df1;color:white;font-style:normal}.calendar-logo svg{width:22px;height:22px}.calendar-window-controls{display:flex}.calendar-window-controls button{display:grid;place-items:center;width:32px;height:32px}.calendar-window-controls svg{width:18px;height:18px}.card-mini,.card-horizontal,.card-vertical{width:100%;height:100%;display:flex;align-items:center;justify-content:center;cursor:pointer}.card-mini,.card-vertical{flex-direction:column}.card-mini span,.card-horizontal b,.card-vertical strong{color:#d83030}.card-mini span{font-size:12px;font-weight:bold}.card-mini b{font-size:18px}.card-horizontal{gap:5px}.card-horizontal span{font-size:18px}.card-horizontal b{font-size:16px}.card-vertical{justify-content:space-between;padding:20px 0}.card-vertical span{font-size:12px}.card-vertical b{font-size:36px}.card-vertical strong{font-size:14px}.size-2x4 .calendar-icon-wrap{width:40%}.size-2x4 .calendar-icon-body{border-radius:18%;color:var(--d-label)}.size-2x4 .calendar-icon .icon-date{background:var(--panel);color:var(--d-label);align-items:flex-end}.size-2x4 .card-month-grid{display:block;position:absolute;left:40%;right:0;top:0;height:100%;padding:.4em;font-size:.56em}.holiday-month{padding:8px 0 20px}.holiday-month-heading{font-size:13px}.holiday-month-heading b{font-size:60px;font-weight:400}.holiday-month-heading span{font-size:30px;color:var(--line)}.holiday-list{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));padding-left:60px}.holiday-item{padding:0;line-height:24px}.calendar-plugin.theme-dark{--d-label:#eee;--muted:#929297;--panel:#29292c;--page:#202023;--line:#3b3b40;color:#eee}
    .card-month-grid .d-calendar-week{height:1.5em}.card-month-grid .d-calendar-body li{padding:0}.card-month-grid button{border:0!important;border-radius:50%;padding:0;font-size:inherit}.card-month-grid .isToday span{background:#ff5a5d;color:white;border-radius:50%;display:inline-flex;width:1.5em;height:1.5em;align-items:center;justify-content:center}
    @container (max-width: 640px){.app-calendar-body{flex-direction:column;overflow:auto}.calendar-panel-main{flex:none;min-height:360px}.calendar-panel-aside{width:100%;overflow:visible}.calendar-tools{flex-direction:column}.tools-menu{flex-direction:row;width:100%;padding:8px;flex-wrap:wrap}.tools-content{overflow:visible}.calendar-body{overflow:auto}}
    .calendar-plugin.theme-dark{--d-label:#eee;--muted:#929297;--panel:#29292c;--page:#202023;--line:#3b3b40;color:#eee}.theme-dark .calendar-tabs button{color:#ccc}.theme-dark .calendar-tabs button.active,.theme-dark .tools-menu button.active{background:#26354e;color:#8cb8ff}.theme-dark .calendar-day.dayHoliday{background:#3b2f32}.theme-dark .calendar-day.work{background:#262628}.theme-dark .detail-positions{color:#bbb}.theme-dark .calendar-error{background:#4b2525;color:#ffb6b6}
  `);
  app = Vue.createApp({
    setup() {
      return { selected, current, todayKey, view, size, cardSize, theme, fullscreen, weekBegin1, weekdays, cells, details, error, tab, tool, startDate, endDate, addStartDate, workStartDate, workEndDate, deltaDays, calculations, holidayYear, holidays, holidayGroups, dateKey, moveMonth, moveCardMonth, goToday, chooseDate, chooseYear, chooseMonth, jumpFestival, saveWeekStart, openDetail, closeDetail, toggleFullscreen, resetDifference, resetAddition, resetWork, wheel };
    },
    template: `
      <div class="calendar-plugin" :class="['theme-'+theme, 'size-'+cardSize]">
        <div v-if="error" class="calendar-error" role="alert">{{ error }}</div>
        <div v-if="view === 'card'" class="calendar-icon" :style="error ? 'height:calc(100% - 28px)' : ''">
          <div v-if="cardSize==='1x1'" class="card-mini" @click="openDetail"><span>周{{current.day.getWeek().getName()}}</span><b>{{current.number}}</b></div>
          <div v-else-if="cardSize==='1x2'" class="card-horizontal" @click="openDetail"><span>{{selected.getMonth()+1}}/{{current.number}}</span><b>周{{current.day.getWeek().getName()}}</b></div>
          <div v-else-if="cardSize==='2x1'" class="card-vertical" @click="openDetail"><span>{{selected.getFullYear()}}/{{selected.getMonth()+1}}</span><b>{{current.number}}</b><strong>周{{current.day.getWeek().getName()}}</strong></div>
          <div v-else class="calendar-icon-wrap" @click="openDetail"><span class="calendar-icon-body">
            <div class="icon-date"><button class="card-arrow" title="上一个月" aria-label="上一个月" @click.stop="moveCardMonth(-1)">‹</button><button title="回到今天" @click.stop="goToday">{{ selected.getFullYear() }}年{{ selected.getMonth()+1 }}月</button><button class="card-arrow" title="下一个月" aria-label="下一个月" @click.stop="moveCardMonth(1)">›</button></div>
            <div class="calendar-day-number" role="button" tabindex="0" aria-label="打开日历详情" @click.stop="openDetail" @keydown.enter.prevent="openDetail" @keydown.space.prevent="openDetail">{{ current.number }}</div>
            <div class="calendar-summary"><p>第{{ details.dayOfYear }}天 第{{ details.week }}周</p><p>{{ current.lunarText }} 周{{ current.day.getWeek().getName() }}</p></div>
          </span></div>
          <div v-if="cardSize==='2x4'" class="card-month-grid" @click="openDetail"><div class="d-calendar"><ul class="d-calendar-week"><li v-for="day in weekdays" :class="{weekend:day==='日'||day==='六'}">{{day}}</li></ul><ul class="d-calendar-body"><li v-for="cell in cells" :key="cell.key"><button class="calendar-day" :class="{otherMonth:cell.date.getMonth()!==selected.getMonth(),weekend:cell.weekday===0||cell.weekday===6,isToday:cell.key===todayKey}" :aria-label="cell.key" ><span>{{cell.number}}</span></button></li></ul></div></div>
        </div>
        <div v-else class="calendar-wrap">
          <header class="calendar-header"><span class="calendar-logo"><i><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="5" width="16" height="16" rx="2"/><path d="M8 3v4M16 3v4M4 11h16M11 15h1v3"/></svg></i>日历</span><nav class="calendar-tabs" aria-label="日历功能"><button :class="{active:tab==='calendar'}" @click="tab='calendar'">日历</button><button :class="{active:tab==='tools'}" @click="tab='tools'">工具</button></nav><div class="calendar-window-controls"><button :title="fullscreen ? '还原' : '最大化'" :aria-label="fullscreen ? '还原' : '最大化'" @click="toggleFullscreen"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path v-if="fullscreen" d="M15 19v-2a2 2 0 0 1 2-2h2M15 5v2a2 2 0 0 0 2 2h2M5 15h2a2 2 0 0 1 2 2v2M5 9h2a2 2 0 0 0 2-2V5"/><path v-else d="M4 8V6a2 2 0 0 1 2-2h2M4 16v2a2 2 0 0 0 2 2h2M16 4h2a2 2 0 0 1 2 2v2M16 20h2a2 2 0 0 0 2-2v-2"/></svg></button><button title="关闭" aria-label="关闭" @click="closeDetail"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button></div></header>
          <div class="calendar-body">
            <div v-if="tab==='calendar'" class="app-calendar-body">
              <section class="calendar-panel-main"><div class="calendar-toolbar"><input type="number" min="1" max="9998" aria-label="选择年份" :value="selected.getFullYear()" @change="chooseYear"><button aria-label="上一个月" title="上一个月" @click="moveMonth(-1)">‹</button><select aria-label="选择月份" :value="dateKey(selected).slice(0,7)" @change="chooseMonth"><option v-for="month in 12" :value="String(selected.getFullYear()).padStart(4,'0')+'-'+String(month).padStart(2,'0')">{{String(month).padStart(2,'0')}}</option></select><button aria-label="下一个月" title="下一个月" @click="moveMonth(1)">›</button><select aria-label="跳转节假日" @change="jumpFestival"><option value="">节假日</option><option value="yuandan">元旦</option><option value="chunjie">春节</option><option value="qingming">清明节</option><option value="laodong">劳动节</option><option value="duanwu">端午节</option><option value="zhongqiu">中秋节</option><option value="guoqing">国庆节</option></select><button :class="['today-btn',{active:current.key!==todayKey}]" title="回到今天" @click="goToday">今</button><button class="week-start" title="切换一周开始日" @click="saveWeekStart">周{{weekBegin1?'一':'日'}}起</button></div>
                <div class="calendar-panel-grid" @wheel.prevent="wheel"><div class="d-calendar widget-calendar"><ul class="d-calendar-week"><li v-for="day in weekdays" :class="{weekend:day==='日'||day==='六'}">{{day}}</li></ul><ul class="d-calendar-body"><li v-for="cell in cells" :key="cell.key"><button class="calendar-day" :aria-label="cell.key+' '+cell.label" :aria-pressed="cell.key===current.key" :class="{isSelect:cell.key===current.key,otherMonth:cell.date.getMonth()!==selected.getMonth(),weekend:cell.weekday===0||cell.weekday===6,dayHoliday:cell.isRest,work:cell.isWork}" @click="chooseDate(cell.date)"><span v-if="cell.isWork" class="badge work-badge">班</span><span v-else-if="cell.isRest" class="badge">休</span><span class="app-calendar-body-day">{{cell.number}}</span><span class="app-calendar-body-holiday" :class="{festival:cell.festivals.length}" :title="cell.label">{{cell.label}}</span></button></li></ul></div></div>
              </section>
              <aside class="calendar-panel-aside"><div class="calendar-detail"><div class="detail-head"><p>{{current.key}} 周{{current.day.getWeek().getName()}}</p><p class="calendar-detail-day">{{current.number}}</p><p>{{current.lunarText}}</p><p>{{details.cycle}}</p><p>本年第{{details.week}}周，第{{details.dayOfYear}}天</p></div><div v-if="details.distance" class="detail-row">{{details.distance}}</div><div class="detail-row zodiac"><span class="detail-title">生肖</span><span>{{details.zodiac}}</span></div><div class="detail-row constellation"><span class="detail-title">星座</span><span>{{details.constellation}}</span></div><div v-if="details.festivals.length" class="detail-row festivals"><span class="detail-title">节日</span><span>{{details.festivals.join('，')}}</span></div><div class="detail-row"><span class="detail-title">宜</span><span>{{details.yi}}</span></div><div class="detail-row ji"><span class="detail-title">忌</span><span>{{details.ji}}</span></div><div class="detail-row minor"><span class="detail-title">月相</span><span>{{details.phase}}</span></div><div class="detail-row minor"><span class="detail-title">物候</span><span>{{details.phenology}}</span></div><div class="detail-positions"><p v-for="position in details.positions">{{position}}</p></div></div></aside>
            </div>
            <div v-else class="calendar-tools"><nav class="tools-menu" aria-label="日期工具"><button :class="{active:tool==='dates'}" @click="tool='dates'">日期差计算</button><button :class="{active:tool==='work'}" @click="tool='work'">工作日计算</button><button :class="{active:tool==='holidays'}" @click="tool='holidays'">节日大全</button></nav><div class="tools-content">
              <template v-if="tool!=='holidays'"><div class="date-tools"><section><h3>{{tool==='work'?'工作日间隔计算':'自然日间隔计算'}}：</h3><label>开始时间<input type="date" min="0001-01-01" max="9998-12-31" :value="tool==='work'?workStartDate:startDate" @input="tool==='work'?workStartDate=$event.target.value:startDate=$event.target.value"></label><label>结束时间<input type="date" min="0001-01-01" max="9998-12-31" :value="tool==='work'?workEndDate:endDate" @input="tool==='work'?workEndDate=$event.target.value:endDate=$event.target.value"></label><p class="result">{{tool==='work'?calculations.work:calculations.days}} {{tool==='work'?'个工作日':'天'}}</p><p v-if="tool==='work'" class="holiday-note">调休采用内置历法数据；未收录年份按周一至周五计算。结果不包含开始日。</p><button @click="tool==='work'?resetWork():resetDifference()">重置</button></section><section v-if="tool==='dates'"><h3>日期加减计算：</h3><label>开始时间<input type="date" min="0001-01-01" max="9998-12-31" v-model="addStartDate"></label><label>间隔天数<input type="number" v-model="deltaDays" min="-1000000" max="1000000"></label><p>{{calculations.result}}</p><p v-if="calculations.addError" class="calendar-error" role="alert">{{calculations.addError}}</p><button @click="resetAddition">重置</button></section></div><p v-if="calculations.error" class="calendar-error" role="alert">{{calculations.error}}</p></template>
              <template v-else><label class="holiday-year">年份 <input type="number" min="1" max="9998" v-model="holidayYear"></label><span class="holiday-note"> 选择年份后自动更新节日</span><div class="calendar-holidays"><section class="holiday-month" v-for="group in holidayGroups" :key="group.month"><div class="holiday-month-heading"><b>{{group.month}}</b>月 <span>{{['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][group.month-1]}}</span></div><div class="holiday-list"><div class="holiday-item" v-for="holiday in group.items" :key="holiday.key"><div v-for="festival in holiday.festivals" :key="festival">{{festival}} <small>[{{holiday.lunarText}} {{holiday.key.slice(5)}}] {{holiday.diff < 0 ? '已过' : '还有'}} <b>{{Math.abs(holiday.diff)}}</b> 天</small></div></div></div></section></div></template>
            </div></div>
          </div>
        </div>
      </div>`,
  });
  app.mount(root);
  unwatchLayout = GM_onLayoutChange(layout => { size.value = layout.size; theme.value = layout.theme; });
  unwatchView = GM_onViewChange(value => {
    if (view.value === 'card' && value !== 'card') {
      cardDate = new Date(selected.value);
      selected.value = new Date();
      tab.value = 'calendar';
    } else if (view.value !== 'card' && value === 'card') {
      selected.value = new Date(cardDate);
      fullscreen.value = false;
    }
    view.value = value;
  });
  // 设置只读写本地；统一同步由宿主负责，组件不发起云端请求。
  unwatchStorage = GM_cloudStorage.onChange(event => { if (event.key == null || event.key === 'weekBegin1') void readWeekStart(); });
  void readWeekStart();
  // 跨午夜时更新当前日，用户正在浏览的历史日期保持不变。
  timer = setInterval(() => {
    const next = new Date();
    if (dateKey(next) !== dateKey(today.value)) {
      if (dateKey(selected.value) === dateKey(today.value)) selected.value = next;
      if (dateKey(cardDate) === dateKey(today.value)) cardDate = next;
      today.value = next;
    }
  }, 30000);
})().catch(error => { root.textContent = '日历加载失败：' + error.message; });
