import { describe, expect, it, vi } from 'vitest'
import { createDesktop, type Json } from '../src/native-model'
import {
  TAB_GROUP_MENU_ROOT_ID,
  addWebsiteToTabGroup,
  normalizeTabWebsite,
  startTabGroupMenu,
  tabGroupIdFromMenuItem,
  tabGroupMenuItemId,
  tabGroupMenuGroups,
  tabWebsiteFromTab,
  type TabWebsite,
} from '../src/tab-group-menu'

/** 构造只含指定分组的最小桌面，避免内置分组条目影响计数。 */
function desktopWithGroups(groups: { id: string; name: string; children?: Record<string, Json>[] }[]) {
  const desktop = createDesktop()
  desktop.navConfig = groups.map((group) => ({
    id: group.id,
    name: group.name,
    icon: '',
    children: group.children || [],
  }))
  return desktop
}

/** 模拟扩展 API：记录创建的菜单项并支持触发点击与存储变化。 */
function fakeChrome() {
  const items: Record<string, unknown>[] = []
  let created = 0
  const clicked: ((info: chrome.contextMenus.OnClickData, tab?: chrome.tabs.Tab) => void)[] = []
  const storage: ((changes: Record<string, chrome.storage.StorageChange>, area: string) => void)[] = []
  const installed: (() => void)[] = []
  const startup: (() => void)[] = []
  let failContexts = false
  let lastError: { message?: string } | undefined
  const api = {
    runtime: {
      get lastError() {
        return lastError
      },
      onInstalled: {
        addListener: (listener: () => void) => installed.push(listener),
        removeListener: (listener: () => void) => installed.splice(installed.indexOf(listener), 1),
      },
      onStartup: {
        addListener: (listener: () => void) => startup.push(listener),
        removeListener: (listener: () => void) => startup.splice(startup.indexOf(listener), 1),
      },
    },
    storage: {
      onChanged: {
        addListener: (listener: (changes: Record<string, chrome.storage.StorageChange>, area: string) => void) => storage.push(listener),
        removeListener: (listener: (changes: Record<string, chrome.storage.StorageChange>, area: string) => void) =>
          storage.splice(storage.indexOf(listener), 1),
      },
    },
    contextMenus: {
      create: (properties: Record<string, unknown>, callback?: () => void) => {
        if (failContexts && Array.isArray(properties.contexts) && properties.contexts.includes('tab')) {
          lastError = { message: 'Invalid value for contexts' }
          callback?.()
          lastError = undefined
          return properties.id
        }
        items.push(properties)
        created++
        callback?.()
        return properties.id
      },
      removeAll: (callback?: () => void) => {
        items.length = 0
        callback?.()
      },
      onClicked: {
        addListener: (listener: (info: chrome.contextMenus.OnClickData, tab?: chrome.tabs.Tab) => void) => clicked.push(listener),
        removeListener: (listener: (info: chrome.contextMenus.OnClickData, tab?: chrome.tabs.Tab) => void) =>
          clicked.splice(clicked.indexOf(listener), 1),
      },
    },
  }
  return {
    api: api as unknown as Parameters<typeof startTabGroupMenu>[0],
    items,
    created: () => created,
    clicked,
    storage,
    installed,
    startup,
    failTabContext: (value: boolean) => {
      failContexts = value
    },
    emitClick: (info: Partial<chrome.contextMenus.OnClickData>, tab?: Partial<chrome.tabs.Tab>) =>
      clicked.forEach((listener) => listener(info as chrome.contextMenus.OnClickData, tab as chrome.tabs.Tab | undefined)),
    emitStorage: (changes: Record<string, chrome.storage.StorageChange>, area = 'local') =>
      storage.forEach((listener) => listener(changes, area)),
  }
}

describe('标签栏右键添加到分组', () => {
  it('菜单分组保持侧栏顺序并跳过无效条目', () => {
    const desktop = desktopWithGroups([
      { id: 'home', name: '主页' },
      { id: 'work', name: '  工作  ' },
    ])
    desktop.navConfig.push({ id: '', name: '无效', children: [] }, { id: 'empty', name: '', children: [] })
    expect(tabGroupMenuGroups(desktop)).toEqual([
      { id: 'home', name: '主页' },
      { id: 'work', name: '工作' },
      { id: 'empty', name: '未命名分组' },
    ])
  })

  it('菜单项标识可还原分组 id，根节点与非法输入返回空串', () => {
    const id = tabGroupMenuItemId('group:1')
    expect(tabGroupIdFromMenuItem(id)).toBe('group:1')
    expect(tabGroupIdFromMenuItem(TAB_GROUP_MENU_ROOT_ID)).toBe('')
    expect(tabGroupIdFromMenuItem('other:group')).toBe('')
    expect(tabGroupIdFromMenuItem(123)).toBe('')
  })

  it('标签页网址与图标规范化：拒绝内部页、非法图标与内联数据', () => {
    expect(normalizeTabWebsite({ url: 'https://example.com/a', name: ' 示例\n 页面 ', iconSrc: 'https://example.com/i.png' })).toEqual({
      url: 'https://example.com/a',
      name: '示例 页面',
      iconSrc: 'https://example.com/i.png',
    })
    expect(normalizeTabWebsite({ url: 'http://example.com/', iconSrc: 'data:image/png;base64,AAAA' })).toEqual({
      url: 'http://example.com/',
      name: 'example.com',
      iconSrc: 'http://example.com/favicon.ico',
    })
    expect(() => normalizeTabWebsite({ url: 'chrome://settings' })).toThrow()
    expect(() => normalizeTabWebsite({ url: 'javascript:alert(1)' })).toThrow()
    expect(tabWebsiteFromTab({ url: 'https://example.com/', title: '标题' }, 'https://ignored.example')).toMatchObject({
      url: 'https://example.com/',
      name: '标题',
    })
    expect(tabWebsiteFromTab({ url: 'chrome://extensions' })).toBeNull()
    expect(tabWebsiteFromTab({ url: 'https://example.com/', title: '标签标题' }, 'https://ignored.example')).toMatchObject({
      url: 'https://example.com/',
      name: '标签标题',
    })
    expect(tabWebsiteFromTab(undefined, 'https://page.example/')).toMatchObject({ url: 'https://page.example/', name: 'page.example' })
  })

  it('按网站图标追加到指定分组末尾，相同网址在分组及文件夹内不重复', () => {
    const desktop = desktopWithGroups([
      { id: 'home', name: '主页' },
      {
        id: 'work',
        name: '工作',
        children: [
          {
            id: 'folder-1',
            type: 'folder',
            name: '文件',
            children: [{ id: 'existing', type: 'icon', name: '已有', url: 'https://example.com/' }],
          },
        ],
      },
    ])
    const added = addWebsiteToTabGroup(desktop, 'home', {
      url: 'https://example.com/news',
      name: 'Example 新闻',
      iconSrc: 'https://example.com/favicon.ico',
    })
    expect(added).toMatchObject({ added: true, duplicate: false })
    const home = desktop.navConfig[0].children as Record<string, Json>[]
    expect(home).toHaveLength(1)
    expect(home[0]).toMatchObject({
      id: added.entryId,
      type: 'icon',
      name: 'Example 新闻',
      url: 'https://example.com/news',
      src: 'https://example.com/favicon.ico',
      size: '1x1',
      customIcon: true,
      iconTextMode: 'auto',
    })
    // 同分组再次添加相同网址不新增，即便旧数据缺少尾斜杠。
    const duplicate = addWebsiteToTabGroup(desktop, 'home', { url: 'https://example.com/news', name: '重复' })
    expect(duplicate).toEqual({ added: false, duplicate: true, entryId: '' })
    expect((desktop.navConfig[0].children as Json[]).length).toBe(1)
    // 其他分组内文件夹中已存在相同网址时也不重复；不同网址可以继续追加。
    expect(addWebsiteToTabGroup(desktop, 'work', { url: 'https://example.com', name: '已有' }).duplicate).toBe(true)
    expect(addWebsiteToTabGroup(desktop, 'work', { url: 'https://example.com/other', name: '其他' }).added).toBe(true)
    expect(() => addWebsiteToTabGroup(desktop, 'missing', { url: 'https://example.com/' })).toThrow('目标分组不存在')
  })

  it('分组学满 200 个图标时拒绝继续添加', () => {
    const children = Array.from({ length: 200 }, (_, index) => ({
      id: 'icon-' + index,
      type: 'text' as const,
      name: '图标' + index,
      url: 'https://example.com/' + index,
    }))
    const desktop = desktopWithGroups([{ id: 'home', name: '主页', children }])
    expect(() => addWebsiteToTabGroup(desktop, 'home', { url: 'https://another.example/' })).toThrow('最多添加 200 个图标')
  })

  it('注册标签栏右键菜单并随桌面分组变化刷新，点击子项添加当前网址', async () => {
    const fake = fakeChrome()
    let desktop = desktopWithGroups([
      { id: 'home', name: '主页' },
      { id: 'work', name: '工作' },
    ])
    const added: { groupId: string; site: TabWebsite }[] = []
    const menu = startTabGroupMenu(fake.api, {
      loadDesktop: async () => desktop,
      addWebsite: (groupId, site) => {
        added.push({ groupId, site })
        return Promise.resolve()
      },
    })
    await menu.refresh()
    expect(fake.items).toEqual([
      { id: TAB_GROUP_MENU_ROOT_ID, title: '添加到', contexts: ['tab'] },
      { id: tabGroupMenuItemId('home'), title: '主页', parentId: TAB_GROUP_MENU_ROOT_ID, contexts: ['tab'] },
      { id: tabGroupMenuItemId('work'), title: '工作', parentId: TAB_GROUP_MENU_ROOT_ID, contexts: ['tab'] },
    ])

    // 根菜单点击不处理；归属其他菜单的 id 不被接管。
    fake.emitClick({ menuItemId: TAB_GROUP_MENU_ROOT_ID, pageUrl: 'https://example.com/' })
    fake.emitClick({ menuItemId: 'other:menu', pageUrl: 'https://example.com/' })
    expect(added).toEqual([])

    // 仅接受 http(s) 标签，内部页点击不写入。
    fake.emitClick({ menuItemId: tabGroupMenuItemId('home') }, { url: 'chrome://settings' })
    expect(added).toEqual([])

    fake.emitClick(
      { menuItemId: tabGroupMenuItemId('work'), pageUrl: 'https://page.example/a' },
      {
        url: 'https://page.example/a',
        title: '页面标题',
        favIconUrl: 'https://page.example/favicon.ico',
      },
    )
    expect(added).toEqual([
      {
        groupId: 'work',
        site: { url: 'https://page.example/a', name: '页面标题', iconSrc: 'https://page.example/favicon.ico' },
      },
    ])

    // 普通桌面保存（分组未变）不重建菜单；重命名分组后按新名称重建。
    const createCalls = fake.created()
    fake.emitStorage({ guest: {} })
    await menu.refresh()
    expect(fake.created()).toBe(createCalls)
    desktop = desktopWithGroups([
      { id: 'home', name: '首页' },
      { id: 'work', name: '工作' },
      { id: 'read', name: '阅读' },
    ])
    fake.emitStorage({ guest: {} })
    await menu.refresh()
    expect(fake.items[1]).toMatchObject({ id: tabGroupMenuItemId('home'), title: '首页' })
    expect(fake.items.some((item) => item.id === tabGroupMenuItemId('read'))).toBe(true)
    // 其他存储键与 session 区域不触发重建；onInstalled/onStartup 只注册监听。
    expect(fake.installed).toHaveLength(1)
    expect(fake.startup).toHaveLength(1)

    menu.dispose()
    fake.emitClick({ menuItemId: tabGroupMenuItemId('home') }, { url: 'https://after-dispose.example/' })
    expect(added).toHaveLength(1)
  })

  it('上下文不支持标签栏右键时不创建任何菜单项', async () => {
    const fake = fakeChrome()
    fake.failTabContext(true)
    const menu = startTabGroupMenu(fake.api, {
      loadDesktop: async () => desktopWithGroups([{ id: 'home', name: '主页' }]),
      addWebsite: vi.fn(() => Promise.resolve()),
    })
    await menu.refresh()
    expect(fake.items).toEqual([])
    menu.dispose()
  })
})
