import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { addSearchHistory, readSearchHistory, useSearchHistory } from './search-history'

/** 独立内存存储验证迁移协议，不接触用户的浏览器历史。 */
function memory(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial))
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value) }
}
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('主搜索历史', () => {
  it('优先读取db前缀，兼容旧格式且空列表不复活已删除历史', () => {
    expect(readSearchHistory(memory({ searchHistory: '["旧词"]' }))).toEqual(['旧词'])
    expect(readSearchHistory(memory({ 'db:searchHistory': '[]', searchHistory: '["旧词"]' }))).toEqual([])
    expect(readSearchHistory(memory({ 'db:searchHistory': JSON.stringify({ exp: Date.now() + 10000, data: ['新词'] }) }))).toEqual(['新词'])
  })
  it('新词置顶去重，最大十条', () => {
    const old = Array.from({ length: 10 }, (_, index) => String(index))
    expect(addSearchHistory(old, '5')).toEqual(['5', '0', '1', '2', '3', '4', '6', '7', '8', '9'])
    expect(addSearchHistory(old, '新增')).toEqual(['新增', '0', '1', '2', '3', '4', '5', '6', '7', '8'])
  })
  it('键盘循环还原输入、关闭开关不展示历史且提交仍按原版保存', async () => {
    const storage = memory({ 'db:searchHistory': '["第一条","第二条"]' })
    vi.stubGlobal('localStorage', storage)
    const enabled = ref(true)
    let state!: ReturnType<typeof useSearchHistory>
    await renderToString(
      h(
        defineComponent({
          setup() {
            state = useSearchHistory(enabled)
            return () => null
          },
        }),
      ),
    )
    state.open()
    state.select(1)
    expect(state.query.value).toBe('第一条')
    state.select(1)
    expect(state.query.value).toBe('第二条')
    state.select(1)
    expect(state.query.value).toBe('')
    enabled.value = false
    expect(state.items.value).toEqual([])
    state.save('隐藏时提交')
    expect(readSearchHistory(storage)[0]).toBe('隐藏时提交')
    enabled.value = true
    state.remove(0)
    expect(readSearchHistory(storage)).toEqual(['第一条', '第二条'])
  })
  it('输入法确认30ms内不提交，非空联想关闭与提交清空遵循原版时序', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('localStorage', memory())
    let state!: ReturnType<typeof useSearchHistory>
    await renderToString(
      h(
        defineComponent({
          setup() {
            state = useSearchHistory(ref(true))
            return () => null
          },
        }),
      ),
    )
    state.open()
    state.composing.value = true
    expect(state.canSubmit()).toBe(false)
    state.query.value = '中文'
    state.compositionEnd()
    expect(state.canSubmit()).toBe(false)
    vi.advanceTimersByTime(30)
    expect(state.canSubmit()).toBe(true)
    vi.advanceTimersByTime(70)
    expect(state.visible.value).toBe(false)
    state.afterSearch()
    vi.advanceTimersByTime(500)
    expect(state.query.value).toBe('')
    expect(state.inputKeyword.value).toBe('')
  })
})
