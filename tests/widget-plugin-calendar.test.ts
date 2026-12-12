import fs from 'node:fs'
import vm from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import * as Vue from 'vue'

const source = fs.readFileSync(new URL('../plugins/calendar/main.js', import.meta.url), 'utf8')
const calendarLibrary = fs.readFileSync(new URL('../plugins/calendar/assets/tyme.js', import.meta.url), 'utf8')

/** 执行真实插件入口与打包历法库，仅替换宿主 SDK 和 DOM 挂载。 */
async function calendarPlugin() {
  let state: Record<string, any> | undefined
  let dispose: () => void = () => {}
  let changeView: (view: string) => void = () => {}
  const compileErrors: string[] = []
  const clearInterval = vi.fn()
  const unmount = vi.fn()
  const unwatchView = vi.fn()
  const unwatchStorage = vi.fn()
  const setItem = vi.fn(async () => {})
  const root = { textContent: '' }
  const context = vm.createContext({
    console,
    Date,
    root,
    setInterval: () => 11,
    clearInterval,
    GM_info: { view: 'card' },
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
        return null
      },
      setItem,
      onChange: () => unwatchStorage,
    },
    GM_openDetail: async () => {},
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
  await new Promise((resolve) => setImmediate(resolve))
  expect(root.textContent).not.toContain('加载失败')
  expect(state).toBeDefined()
  expect(compileErrors).toEqual([])
  return { state: state!, dispose, changeView, clearInterval, unmount, unwatchView, unwatchStorage, setItem }
}

describe('日历 ZIP 插件离线回归', () => {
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
    expect(plugin.state.cells.value[0].weekday).toBe(0)
    await plugin.state.saveWeekStart()
    expect(plugin.state.cells.value[0].weekday).toBe(1)
    expect(plugin.setItem).toHaveBeenCalledWith('weekBegin1', true)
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
    plugin.state.startDate.value = '2026-02-16'
    plugin.state.endDate.value = '2026-02-18'
    expect(plugin.state.calculations.value.work).toBe(0)
    plugin.dispose()
  })

  it('详情切换保持日期选择，回今天恢复本机当前日期', async () => {
    const plugin = await calendarPlugin()
    plugin.state.chooseDate(new Date(2024, 1, 29))
    plugin.changeView('detail')
    expect(plugin.state.view.value).toBe('detail')
    expect(plugin.state.dateKey(plugin.state.selected.value)).toBe('2024-02-29')
    plugin.state.goToday()
    expect(plugin.state.dateKey(plugin.state.selected.value)).toBe(plugin.state.dateKey(new Date()))
    plugin.dispose()
  })

  it('销毁时清理跨日定时器、SDK 监听与 Vue 实例', async () => {
    const plugin = await calendarPlugin()
    plugin.dispose()
    expect(plugin.clearInterval).toHaveBeenCalledWith(11)
    expect(plugin.unwatchView).toHaveBeenCalledOnce()
    expect(plugin.unwatchStorage).toHaveBeenCalledOnce()
    expect(plugin.unmount).toHaveBeenCalledOnce()
  })
})
