import fs from 'node:fs'
import vm from 'node:vm'
import { setImmediate as realSetImmediate } from 'node:timers'
import { describe, expect, it, vi } from 'vitest'
import * as Vue from 'vue'

const source = fs.readFileSync(new URL('../plugins/calendar/main.js', import.meta.url), 'utf8')
const calendarLibrary = fs.readFileSync(new URL('../plugins/calendar/assets/tyme.js', import.meta.url), 'utf8')

/** 执行真实插件入口与打包历法库，仅替换宿主 SDK 和 DOM 挂载。 */
async function calendarPlugin(storedWeekStart: boolean | null = null, readError = false) {
  let changed = (_event: { key: string }) => {}
  let state: Record<string, any> | undefined
  let dispose: () => void = () => {}
  let changeView: (view: string) => void = () => {}
  let changeLayout: (layout: { size: string; theme: string }) => void = () => {}
  const compileErrors: string[] = []
  const clearInterval = vi.fn()
  const unmount = vi.fn()
  const unwatchView = vi.fn()
  const unwatchStorage = vi.fn()
  const setItem = vi.fn(async () => {})
  const openDetail = vi.fn(async () => {})
  const root = { textContent: '' }
  const context = vm.createContext({
    console,
    Date,
    root,
    setInterval: () => 11,
    clearInterval,
    setTimeout,
    clearTimeout,
    GM_info: { view: 'card', size: '2x2', theme: 'light' },
    GM_onLayoutChange(callback: typeof changeLayout) {
      changeLayout = callback
      return () => {}
    },
    GM_closeDetail: async () => {},
    GM_setDetailFullscreen: async () => {},
    GM_addStyle() {},
    GM_onDispose(callback: () => void) {
      dispose = callback
    },
    GM_onViewChange(callback: (view: string) => void) {
      changeView = callback
      return unwatchView
    },
    GM_cloudStorage: {
      async getItem() {
        if (readError) throw Error('读取中断')
        return storedWeekStart
      },
      setItem,
      onChange: (callback: typeof changed) => {
        changed = callback
        return unwatchStorage
      },
    },
    GM_openDetail: openDetail,
    Vue: {
      ...Vue,
      createApp(config: { template: string; setup: () => Record<string, any> }) {
        Vue.compile(config.template, { onError: (error) => compileErrors.push(error.message) })
        state = config.setup()
        return { mount() {}, unmount }
      },
    },
  })
  // 明确只允许加载包内历法库，不提供 fetch 等网络方法。
  context.GM_loadLibrary = async (path: string) => {
    expect(path).toBe('assets/tyme.js')
    vm.runInContext(calendarLibrary, context)
  }
  vm.runInContext(source, context)
  await new Promise((resolve) => realSetImmediate(resolve))
  expect(root.textContent).not.toContain('加载失败')
  expect(state).toBeDefined()
  expect(compileErrors).toEqual([])
  return {
    state: state!,
    dispose,
    changeView,
    changeLayout,
    clearInterval,
    unmount,
    unwatchView,
    unwatchStorage,
    setItem,
    openDetail,
    change: (value: boolean) => {
      storedWeekStart = value
      changed({ key: 'weekBegin1' })
    },
  }
}

describe('日历 ZIP 插件离线回归', () => {
  it('配置通知更新一周开始日，读取失败阻止默认偏好写入', async () => {
    const plugin = await calendarPlugin()
    plugin.change(false)
    await new Promise((resolve) => realSetImmediate(resolve))
    expect(plugin.state.weekBegin1.value).toBe(false)
    plugin.dispose()
    expect(plugin.unwatchStorage).toHaveBeenCalled()
    const failed = await calendarPlugin(null, true)
    await failed.state.saveWeekStart()
    expect(failed.setItem).not.toHaveBeenCalled()
    failed.dispose()
  })
  it('闰日显示正确农历、年内天数及完整月历网格', async () => {
    const plugin = await calendarPlugin()
    plugin.state.chooseDate(new Date(2024, 1, 29))
    expect(plugin.state.current.value.number).toBe(29)
    expect(plugin.state.details.value.dayOfYear).toBe(60)
    expect(plugin.state.current.value.lunarText).toBe('正月二十')
    expect(plugin.state.cells.value).toHaveLength(42)
    plugin.dispose()
  })

  it('前后月份定位到一日，年末正确切换到次年', async () => {
    const plugin = await calendarPlugin()
    const state = plugin.state
    state.chooseDate(new Date(2024, 1, 29))
    state.moveMonth(1)
    expect(state.dateKey(state.selected.value)).toBe('2024-03-01')
    state.moveMonth(-1)
    expect(state.dateKey(state.selected.value)).toBe('2024-02-01')
    state.chooseDate(new Date(2026, 11, 31))
    state.moveMonth(1)
    expect(state.dateKey(state.selected.value)).toBe('2027-01-01')
    plugin.dispose()
  })

  it('春节、中秋及法定休息日来自包内历法数据', async () => {
    const plugin = await calendarPlugin()
    plugin.state.chooseDate(new Date(2026, 1, 17))
    expect(plugin.state.current.value.festivals).toContain('春节')
    expect(plugin.state.current.value.isRest).toBe(true)
    plugin.state.chooseDate(new Date(2026, 8, 25))
    expect(plugin.state.current.value.festivals).toContain('中秋节')
    plugin.dispose()
  })

  it('周起始日改变月历首列并通过 SDK 持久化', async () => {
    const plugin = await calendarPlugin()
    expect(plugin.state.cells.value[0].weekday).toBe(1)
    await plugin.state.saveWeekStart()
    expect(plugin.state.cells.value[0].weekday).toBe(0)
    expect(plugin.setItem).toHaveBeenCalledWith('weekBegin1', false)
    plugin.dispose()
  })

  it('节日跳转使用当前年份且不将农历日期当公历', async () => {
    const plugin = await calendarPlugin()
    plugin.state.chooseDate(new Date(2026, 0, 1))
    const event = { target: { value: 'chunjie' } }
    plugin.state.jumpFestival(event)
    expect(plugin.state.dateKey(plugin.state.selected.value)).toBe('2026-02-17')
    expect(event.target.value).toBe('')
    plugin.dispose()
  })

  it('日期差和日期加减跨越闰日，空日期显示错误', async () => {
    const plugin = await calendarPlugin()
    plugin.state.startDate.value = '2024-02-28'
    plugin.state.endDate.value = '2024-03-01'
    plugin.state.addStartDate.value = '2024-02-28'
    plugin.state.deltaDays.value = 1
    expect(plugin.state.calculations.value.days).toBe(2)
    expect(plugin.state.calculations.value.result).toMatch(/^2024年2月29日/)
    plugin.state.startDate.value = ''
    expect(plugin.state.calculations.value.error).toBeTruthy()
    plugin.dispose()
  })

  it('全年节日包含春节，工作日计算排除春节假期', async () => {
    const plugin = await calendarPlugin()
    plugin.state.tab.value = 'tools'
    plugin.state.tool.value = 'holidays'
    plugin.state.holidayYear.value = 2026
    expect(plugin.state.holidays.value.some((day: any) => day.key === '2026-02-17' && day.festivals.includes('春节'))).toBe(true)
    plugin.state.tool.value = 'work'
    plugin.state.workStartDate.value = '2026-02-16'
    plugin.state.workEndDate.value = '2026-02-18'
    expect(plugin.state.calculations.value.work).toBe(0)
    plugin.dispose()
  })

  it('详情打开默认今天，关闭后恢复卡片浏览月份', async () => {
    const plugin = await calendarPlugin()
    plugin.state.chooseDate(new Date(2024, 1, 29))
    plugin.changeView('detail')
    expect(plugin.state.view.value).toBe('detail')
    expect(plugin.state.dateKey(plugin.state.selected.value)).toBe(plugin.state.dateKey(new Date()))
    plugin.changeView('card')
    expect(plugin.state.dateKey(plugin.state.selected.value)).toBe('2024-02-29')
    plugin.state.goToday()
    expect(plugin.state.dateKey(plugin.state.selected.value)).toBe(plugin.state.dateKey(new Date()))
    plugin.dispose()
  })

  it('详情弹窗宽高在原 850×610 上增加 10% 且保留无标题栏圆角', async () => {
    const plugin = await calendarPlugin()
    plugin.state.openDetail()
    expect(plugin.openDetail).toHaveBeenCalledWith({ width: 935, height: 671, header: false, radius: 20 })
    plugin.dispose()
  })

  it('销毁时清理跨日定时器、视图监听与 Vue 实例', async () => {
    const plugin = await calendarPlugin()
    plugin.dispose()
    expect(plugin.clearInterval).toHaveBeenCalledWith(11)
    expect(plugin.unwatchView).toHaveBeenCalledOnce()
    expect(plugin.unmount).toHaveBeenCalledOnce()
  })
  it('尺寸和主题变化实时切换五种卡片模板', async () => {
    const plugin = await calendarPlugin()
    for (const size of ['1x1', '1x2', '2x1', '2x2', '2x4']) {
      plugin.changeLayout({ size, theme: 'dark' })
      expect(plugin.state.cardSize.value).toBe(size)
      expect(plugin.state.theme.value).toBe('dark')
    }
    plugin.dispose()
  })

  it('日期加减与日期差使用独立开始日期并分别重置', async () => {
    const { state, dispose } = await calendarPlugin()
    state.startDate.value = '2024-02-28'
    state.addStartDate.value = '2025-01-01'
    state.deltaDays.value = 2
    expect(state.calculations.value.result).toContain('2025年1月3日')
    state.resetDifference()
    expect(state.addStartDate.value).toBe('2025-01-01')
    state.resetAddition()
    expect(state.deltaDays.value).toBe(1)
    dispose()
  })

  it('节日按月份分组并包含距今天数', async () => {
    const { state, dispose } = await calendarPlugin()
    state.tab.value = 'tools'
    state.tool.value = 'holidays'
    state.holidayYear.value = 2026
    const groups = state.holidayGroups.value
    expect(groups.find((group: any) => group.month === 2).items.some((item: any) => item.festivals.includes('春节'))).toBe(true)
    expect(typeof groups[0].items[0].diff).toBe('number')
    dispose()
  })

  it('公历改革跳过十日并按历史历法计算日期差', async () => {
    const { state, dispose } = await calendarPlugin()
    state.startDate.value = '1582-10-04'
    state.endDate.value = '1582-10-15'
    state.addStartDate.value = '1582-10-04'
    expect(state.calculations.value.days).toBe(1)
    expect(state.calculations.value.result).toContain('1582年10月15日')
    dispose()
  })

  it('日期详情包含距今、星座符号、数九和三伏', async () => {
    const { state, dispose } = await calendarPlugin()
    state.chooseDate(new Date(2026, 0, 1))
    expect(state.details.value.distance).toContain('天')
    expect(state.details.value.constellation).toMatch(/[♈-♓]/u)
    expect(state.details.value.festivals.some((name: string) => name.includes('九'))).toBe(true)
    state.chooseDate(new Date(2026, 6, 20))
    expect(state.details.value.festivals.some((name: string) => name.includes('伏'))).toBe(true)
    dispose()
  })

  it('宽卡切月后 60 秒回到今天并在销毁时取消计时', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 13))
    try {
      const { state, dispose } = await calendarPlugin()
      state.moveCardMonth(1)
      expect(state.dateKey(state.selected.value)).toBe('2027-01-01')
      vi.advanceTimersByTime(60000)
      expect(state.dateKey(state.selected.value)).toBe('2026-12-13')
      dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('月份选择保留原日，目标月份无该日期时落到月底', async () => {
    const { state, dispose } = await calendarPlugin()
    state.chooseDate(new Date(2024, 0, 31))
    state.chooseMonth({ target: { value: '2024-02' } })
    expect(state.dateKey(state.selected.value)).toBe('2024-02-29')
    dispose()
  })

  it('卡片定时回今天不会改写详情中选择的日期', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 13))
    try {
      const { state, changeView, dispose } = await calendarPlugin()
      state.moveCardMonth(1)
      changeView('detail')
      state.chooseDate(new Date(2024, 1, 29))
      vi.advanceTimersByTime(60000)
      expect(state.dateKey(state.selected.value)).toBe('2024-02-29')
      changeView('card')
      expect(state.dateKey(state.selected.value)).toBe('2026-12-13')
      dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('日期加减输入有误时不影响自然日间隔结果', async () => {
    const { state, dispose } = await calendarPlugin()
    state.startDate.value = '2024-02-28'
    state.endDate.value = '2024-03-01'
    state.addStartDate.value = ''
    expect(state.calculations.value.days).toBe(2)
    expect(state.calculations.value.addError).toBeTruthy()
    dispose()
  })

  it('默认周一起算，与旧版 2026 年 12 月 13 日第 50 周一致，且保留周日起算偏好', async () => {
    const original = await calendarPlugin()
    original.state.chooseDate(new Date(2026, 11, 13))
    expect(original.state.details.value.week).toBe(50)
    original.dispose()
    const sunday = await calendarPlugin(false)
    sunday.state.chooseDate(new Date(2026, 11, 13))
    expect(sunday.state.details.value.week).toBe(51)
    sunday.dispose()
  })
})
