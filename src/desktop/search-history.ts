import { computed, onBeforeUnmount, ref, type Ref } from 'vue'

/** 原版 indexdb 适配器实际使用 db: 前缀；兼容旧版无前缀数据和 TTL 包装。 */
export function readSearchHistory(storage: Pick<Storage, 'getItem'>): string[] {
  const read = (key: string) => {
    try {
      let value = JSON.parse(storage.getItem(key) || 'null')
      if (value?.exp) value = value.exp < Date.now() ? null : value.data
      return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : null
    } catch {
      return null
    }
  }
  return read('db:searchHistory') || read('searchHistory') || []
}

/** 新词置顶、去重并限制十条；不写桌面快照或认证存储。 */
export function addSearchHistory(history: string[], keyword: string): string[] {
  return keyword ? [...new Set([keyword, ...history])].slice(0, 10) : history
}

/** 保留原版“输入文本”和“键盘选中词”两个状态，关闭历史仅影响展示。 */
export function useSearchHistory(enabled: Ref<boolean>) {
  const query = ref(''),
    inputKeyword = ref(''),
    history = ref<string[]>([])
  const visible = ref(false),
    ready = ref(false),
    keyIndex = ref(-1),
    composing = ref(false)
  let composedAt = 0
  let suggestionTimer: ReturnType<typeof setTimeout> | undefined
  let resetTimer: ReturnType<typeof setTimeout> | undefined
  const items = computed(() => (enabled.value && !inputKeyword.value ? history.value : []))
  function load() {
    try {
      history.value = readSearchHistory(localStorage)
    } catch {
      history.value = []
    }
  }
  function persist() {
    try {
      localStorage.setItem('db:searchHistory', JSON.stringify(history.value))
    } catch {
      /* 存储不可用时保留本次会话历史。 */
    }
  }
  function open() {
    if (!ready.value) load()
    ready.value = true
    visible.value = true
  }
  function input() {
    if (!ready.value) load()
    inputKeyword.value = query.value.trim()
    keyIndex.value = -1
    ready.value = true
    clearTimeout(suggestionTimer)
    // 当前参考产物不请求联网联想，非空输入在原版100ms防抖后隐藏面板。
    if (inputKeyword.value)
      suggestionTimer = setTimeout(() => {
        visible.value = false
      }, 100)
  }
  function compositionEnd() {
    composing.value = false
    composedAt = Date.now()
    input()
  }
  function canSubmit() {
    return !composing.value && Date.now() - composedAt >= 30
  }
  function select(direction: number) {
    open()
    keyIndex.value += direction
    if (keyIndex.value >= items.value.length) keyIndex.value = -1
    else if (keyIndex.value < -1) keyIndex.value = items.value.length - 1
    query.value = keyIndex.value < 0 ? inputKeyword.value : items.value[keyIndex.value]
  }
  function save(keyword: string) {
    if (!keyword) return
    load()
    history.value = addSearchHistory(history.value, keyword)
    persist()
  }
  function remove(index: number) {
    history.value.splice(index, 1)
    persist()
  }
  function clear() {
    clearTimeout(suggestionTimer)
    query.value = ''
    inputKeyword.value = ''
    keyIndex.value = -1
    visible.value = false
  }
  function afterSearch() {
    visible.value = false
    clearTimeout(resetTimer)
    resetTimer = setTimeout(clear, 500)
  }
  onBeforeUnmount(() => {
    clearTimeout(suggestionTimer)
    clearTimeout(resetTimer)
  })
  return {
    query,
    inputKeyword,
    items,
    visible,
    ready,
    keyIndex,
    composing,
    open,
    input,
    compositionEnd,
    canSubmit,
    select,
    save,
    remove,
    clear,
    afterSearch,
  }
}
