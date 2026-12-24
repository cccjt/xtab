import { expect, it } from 'vitest'
import fs from 'node:fs'
import vm from 'node:vm'

// 执行弹窗保存逻辑，替代 DOM 渲染和最终桌面持久化边界。
function dialog(
  item?: any,
  fetchIcon = async () => ({
    src: 'data:image/png;base64,AQ==',
    name: '网站标题',
    icons: ['data:image/png;base64,AQ==', 'data:image/png;base64,Ag=='],
  }),
) {
  const saved: any[] = [],
    closes: boolean[] = [],
    listeners: Record<string, Function> = {}
  const ctx = vm.createContext({
    h: (type: any, props: any, children: any) => ({ type, props: props || {}, children }),
    ref: (value: any) => ({ value }),
    nextTick: async () => {},
    mounted: () => {},
    unmounted: () => {},
    Teleport: 'teleport',
    nav: () => ({ value: [{ id: 'main', name: '主页', children: [] }] }),
    active: { value: 'main' },
    window: { addEventListener: (name: string, fn: Function) => (listeners[name] = fn), removeEventListener() {} },
    document: { activeElement: null },
    URL,
    crypto,
    AbortController,
    IconX: 'x',
    IconLink: 'link',
    IconPencil: 'pencil',
    IconPlus: 'plus',
    IconCheck: 'check',
    TextIcon: 'text-icon',
    prepareIconImage: async () => 'data:image/png;base64,AQ==',
    readIconBackground: async (src: string) => (src.endsWith('Ag==') ? '#ffffff' : '#000000'),
    fetchWebsiteIcon: fetchIcon,
    loadModule: async (path: string) =>
      path.includes('addToDesk') ? { default: (value: any) => saved.push(value) } : { SAVE_CONFIG: async () => saved.push(item) },
  })
  const model = fs.readFileSync('native/script-model.js', 'utf8').replaceAll('export ', '')
  // 图标弹窗读取尺寸协议时复用真实解析函数，避免测试里再复制一套换算。
  const iconSize = fs.readFileSync('native/icon-size.js', 'utf8').replaceAll('export ', '')
  const source = fs
    .readFileSync('native/url-icon-dialog.js', 'utf8')
    .replace(/^import .*;\r?\n/gm, '')
    .replace('export default', 'globalThis.Dialog=')
    .replaceAll('import(', 'loadModule(')
  vm.runInContext(model + '\n' + iconSize + '\n' + source, ctx)
  const render = ctx.Dialog.setup({ item }, { emit: () => closes.push(true) })
  const nodes = () => {
    const out: any[] = []
    const walk = (n: any) => {
      if (Array.isArray(n)) n.forEach(walk)
      else if (n && typeof n === 'object') {
        out.push(n)
        walk(n.children)
      }
    }
    walk(render())
    return out
  }
  const field = (name: string, value: string) =>
    nodes()
      .find((n) => n.props['aria-label'] === name)
      .props.onInput({ target: { value } })
  const click = async (name: string) =>
    nodes()
      .find((n) => n.type === 'button' && (n.children === name || n.props['aria-label'] === name))
      .props.onClick()
  return { nodes, field, click, saved, closes, listeners }
}

it('网址图标保存规范网址及一格尺寸，连续保存重置表单且不关闭', async () => {
  const d = dialog()
  d.field('网址', 'example.com')
  d.field('名称', '示例')
  d.field('图标文字', '例')
  await d.click('保存并继续')
  expect(d.saved[0]).toMatchObject({ url: 'https://example.com/', name: '示例', type: 'text', iconText: '例', size: '1x1' })
  expect(d.saved[0].layoutBounds).toBeUndefined()
  expect(d.closes).toHaveLength(0)
  expect(d.nodes().find((n) => n.props['aria-label'] === '网址').props.value).toBe('')
  d.field('网址', 'https://second.example')
  d.field('名称', '第二个')
  await d.click('保存')
  expect(d.saved).toHaveLength(2)
  expect(d.closes).toHaveLength(1)
})

it('编辑现有图标保留 ID、位置与尺寸，非法网址不能保存', async () => {
  const item = {
    id: 'existing',
    name: '旧名',
    url: 'https://old.example/',
    type: 'icon',
    src: 'data:image/png;base64,AQ==',
    size: '2x2',
    pos: { x: 3, y: 4 },
  }
  const d = dialog(item)
  d.field('网址', 'javascript:alert(1)')
  await d.click('保存')
  expect(d.saved).toHaveLength(0)
  d.field('网址', 'new.example')
  d.field('名称', '新名')
  await d.click('保存')
  expect(item).toMatchObject({ id: 'existing', name: '新名', url: 'https://new.example/', size: '2x2', pos: { x: 3, y: 4 }, type: 'icon' })
  expect(d.saved).toHaveLength(1)
})

it('卡片尺寸按宽×高输入，保存时换算为桌面行x列', async () => {
  const item = { id: 'sized', name: '尺寸', url: 'https://size.example/', type: 'text', size: '2x2' }
  const d = dialog(item)
  const value = (label: string) => d.nodes().find((node) => node.props['aria-label'] === label)!.props.value
  // 已有尺寸按宽×高回填，编辑可继续修改。
  expect([value('卡片尺寸宽'), value('卡片尺寸高')]).toEqual(['2', '2'])
  d.field('卡片尺寸宽', '3')
  d.field('卡片尺寸高', '1')
  await d.click('保存')
  expect(item.size).toBe('1x3')
  expect(item).toMatchObject({ name: '尺寸', url: 'https://size.example/' })
})

it('空卡片尺寸不能保存，错误提示使用卡片尺寸并保留表单', async () => {
  const d = dialog()
  expect(d.nodes().find((node) => node.props['aria-label'] === '卡片尺寸宽')!.props.value).toBe('1')
  d.field('网址', 'example.com')
  d.field('卡片尺寸高', '')
  await d.click('保存')
  expect(d.saved).toHaveLength(0)
  expect(d.nodes().some((node) => node.children === '卡片尺寸请填写 1-9 之间的宽和高')).toBe(true)
  expect(d.nodes().find((node) => node.props['aria-label'] === '网址')!.props.value).toBe('example.com')
})

it.each(['http://163.com', 'https://163.com', 'HTTPS://163.com', 'https://http://163.com'])(
  '网址框去除输入的协议并用固定 HTTPS 前缀保存：%s',
  async (value) => {
    const d = dialog()
    d.field('网址', value)
    expect(d.nodes().find((n) => n.props['aria-label'] === '网址').props.value).toBe('163.com')
    expect(d.nodes().some((n) => n.type === 'span' && n.children === 'https://')).toBe(true)
    d.field('名称', '网易')
    await d.click('保存')
    expect(d.saved[0].url).toBe('https://163.com/')
  },
)

it('编辑已有网址时输入框不重复显示协议，获取图标后可保存', async () => {
  const d = dialog({ url: 'https://163.com/', name: '' })
  expect(d.nodes().find((n) => n.props['aria-label'] === '网址').props.value).toBe('163.com/')
  await d.click('获取图标')
  await d.click('保存')
  expect(d.saved[0]).toMatchObject({ url: 'https://163.com/', type: 'icon', name: '网站标题' })
})

it('名称可留空保存，图标文字保留已抓取内容', async () => {
  const d = dialog({ url: 'https://163.com/', name: '' })
  await d.click('获取图标')
  expect(d.nodes().find((n) => n.props['aria-label'] === '图标文字').props.value).toBe('网站标题')
  d.field('名称', '')
  await d.click('保存')
  expect(d.saved[0]).toMatchObject({ url: 'https://163.com/', name: '', type: 'icon', iconText: '网站标题', iconTextMode: 'auto' })
})

it('手填图标文字后清空名称仍保留文字，不回填名称', async () => {
  const d = dialog({ url: 'https://163.com/', name: '旧名称', iconText: '自定义', iconTextMode: 'manual' })
  d.field('名称', '')
  await d.click('保存')
  expect(d.saved[0]).toMatchObject({ name: '', iconText: '自定义', iconTextMode: 'manual' })
})

it('获取多张候选后可切换并保存指定图片，保留原有图标', async () => {
  const d = dialog({ url: 'https://example.com', name: '示例', type: 'icon', src: 'data:image/png;base64,Aw==' })
  await d.click('获取图标')
  expect(d.nodes().filter((n) => n.type === 'img')).toHaveLength(3)
  expect(d.nodes().some((n) => n.type === 'button' && n.props['aria-label'] === '文字图标')).toBe(true)
  await d.click('候选图标 2')
  const selected = d.nodes().filter((n) => n.type === 'button' && n.props['aria-pressed'] && n.props.class?.includes('xtab-url-tile'))
  expect(selected).toHaveLength(1)
  expect(selected[0].props['aria-label']).toBe('候选图标 2')
  await d.click('保存')
  expect(d.saved[0].src).toBe('data:image/png;base64,Ag==')
  expect(d.saved[0]).toMatchObject({ backgroundColor: '#ffffff', iconBackgroundMode: 'auto' })
})

it('文字图标使用完整网站名称替代旧占位 A，选中后保存为文字类型', async () => {
  const d = dialog({ url: 'https://www.bilibili.com/', name: '哔哩哔哩', type: 'icon', iconText: 'A', src: 'data:image/png;base64,Aw==' })
  expect(d.nodes().find((n) => n.props['aria-label'] === '图标文字').props.value).toBe('哔哩哔哩')
  await d.click('获取图标')
  await d.click('文字图标')
  await d.click('保存')
  expect(d.saved[0]).toMatchObject({ type: 'text', iconText: '哔哩哔哩', src: '', backgroundColor: '#1890ff', iconTextMode: 'auto' })
})

it('抓取标题和修改名称会同步生成文字，手动改字后不再覆盖', async () => {
  const d = dialog()
  d.field('网址', 'example.com')
  await d.click('获取图标')
  expect(d.nodes().find((n) => n.props['aria-label'] === '图标文字').props.value).toBe('网站标题')
  d.field('名称', '完整网站名称')
  expect(d.nodes().find((n) => n.props['aria-label'] === '图标文字').props.value).toBe('完整网站名称')
  d.field('图标文字', '自定义')
  d.field('名称', '新名称')
  await d.click('文字图标')
  await d.click('保存')
  expect(d.saved[0]).toMatchObject({ iconText: '自定义', iconTextMode: 'manual' })
})

it('图片都不达标时仍用已读取的网站标题生成可保存的文字图标', async () => {
  const d = dialog(undefined, async () => {
    throw Object.assign(Error('未找到清晰图标'), { siteName: '网站标题' })
  })
  d.field('网址', 'example.com')
  await d.click('获取图标')
  await d.click('文字图标')
  await d.click('保存')
  expect(d.saved[0]).toMatchObject({ name: '网站标题', iconText: '网站标题', type: 'text' })
})

it('当前图标固定保留，和新候选地址相同时不重复展示', async () => {
  const d = dialog({ url: 'https://example.com', name: '示例', type: 'icon', src: 'data:image/png;base64,AQ==' })
  await d.click('获取图标')
  expect(d.nodes().filter((n) => n.type === 'img')).toHaveLength(2)
  await d.click('候选图标 2')
  await d.click('获取图标')
  await d.click('当前图标')
  await d.click('保存')
  expect(d.saved[0].src).toBe('data:image/png;base64,AQ==')
})

it('自动匹配图标底色，手动颜色保留且可切回自动', async () => {
  const d = dialog({
    url: 'https://example.com',
    name: '示例',
    type: 'icon',
    src: 'data:image/png;base64,AQ==',
    backgroundColor: '#1890ff',
  })
  await d.click('获取图标')
  await d.click('保存')
  expect(d.saved[0]).toMatchObject({ backgroundColor: '#000000', iconBackgroundMode: 'auto' })
  const edited = dialog(d.saved[0])
  await edited.click('背景颜色 #1890ff')
  await edited.click('获取图标')
  await edited.click('候选图标 2')
  await edited.click('保存')
  expect(edited.saved[0]).toMatchObject({ backgroundColor: '#1890ff', iconBackgroundMode: 'manual' })
  const automatic = dialog(edited.saved[0])
  await automatic.click('自动匹配背景')
  await automatic.click('保存')
  expect(automatic.saved[0]).toMatchObject({ backgroundColor: '#ffffff', iconBackgroundMode: 'auto' })
})

it('切换网址后迟到的多图结果不会覆盖选择', async () => {
  let finish!: (value: any) => void
  const d = dialog(
    undefined,
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  )
  d.field('网址', 'example.com')
  d.field('名称', '示例')
  const pending = d.click('获取图标')
  d.field('网址', 'another.example.com')
  finish({ src: 'late', icons: ['late', 'later'], name: '迟到' })
  await pending
  expect(d.nodes().filter((n) => n.type === 'img')).toHaveLength(0)
  await d.click('保存')
  expect(d.saved[0]).toMatchObject({ type: 'text', src: '' })
})

it('获取结果展示清晰候选数量和低清过滤数量', async () => {
  const d = dialog(undefined, async () => ({
    src: 'data:image/png;base64,AQ==',
    icons: ['data:image/png;base64,AQ=='],
    name: '网站',
    filtered: 4,
  }))
  d.field('网址', 'example.com')
  await d.click('获取图标')
  expect(d.nodes().find((n) => n.props.role === 'status')?.children).toBe('已获取 1 张清晰图标，已过滤 4 张小于 16KB 或低清的图片')
})

it('Esc 与点击遮罩可关闭弹窗，点弹窗内部不关闭', () => {
  const d = dialog()
  const prevented = { preventDefault: 0, stopPropagation: 0 }
  d.listeners.keydown({ key: 'Escape', preventDefault: () => prevented.preventDefault++, stopPropagation: () => prevented.stopPropagation++ })
  expect(d.closes).toHaveLength(1)
  expect(prevented).toEqual({ preventDefault: 1, stopPropagation: 1 })

  const overlay = d.nodes().find((node) => node.props.class === 'xtab-library-overlay')!
  const section = d.nodes().find((node) => node.props.class === 'xtab-library xtab-url-dialog')!
  overlay.props.onClick({ target: section, currentTarget: overlay })
  expect(d.closes).toHaveLength(1)
  overlay.props.onClick({ target: overlay, currentTarget: overlay })
  expect(d.closes).toHaveLength(2)
})

it('编辑已有图标时点击遮罩不关闭，Esc 仍可关闭', () => {
  const d = dialog({ id: 'existing', url: 'https://example.com/', name: '示例' })
  const overlay = d.nodes().find((node) => node.props.class === 'xtab-library-overlay')!
  const section = d.nodes().find((node) => node.props.class === 'xtab-library xtab-url-dialog')!
  overlay.props.onClick({ target: section, currentTarget: overlay })
  overlay.props.onClick({ target: overlay, currentTarget: overlay })
  expect(d.closes).toHaveLength(0)
  d.listeners.keydown({ key: 'Escape', preventDefault() {}, stopPropagation() {} })
  expect(d.closes).toHaveLength(1)
})

it('低清候选和当前图标都标注低清，仍可保存；换网址清除旧标记', async () => {
  const d = dialog({ url: 'https://example.com/', name: '示例', type: 'icon', src: 'data:image/png;base64,AQ==' }, async () => ({
    src: 'data:image/png;base64,AQ==',
    icons: ['data:image/png;base64,AQ==', 'data:image/png;base64,Ag=='],
    name: '网站',
    lowQuality: true,
  }))
  await d.click('获取图标')
  expect(d.nodes().find((n) => n.props.role === 'status')?.children).toContain('已保留 2 张低清图标')
  await d.click('候选图标 2 · 低清')
  d.field('网址', 'another.example.com')
  expect(d.nodes().find((n) => n.props['aria-label'] === '当前图标')).toBeDefined()
  await d.click('保存')
  expect(d.saved[0].src).toBe('data:image/png;base64,Ag==')
})
