import { expect, it } from 'vitest'
import { handleAiCommand, type AiCommandDeps } from '../src/ai-commands'

it('浏览器开发命令路由到独立端口，缺少端口时说明需要扩展', async () => {
  const deps: any = { mode: 'web' }
  await expect(handleAiCommand(deps, 'page.evaluate', { tabId: 9, expression: 'document.title' })).rejects.toThrow('扩展')
  deps.browserTools = {
    execute: async (method: string, params: any) => ({ method, value: params.expression, tabId: params.tabId }),
  }
  await expect(handleAiCommand(deps, 'page.evaluate', { tabId: 9, expression: 'document.title' })).resolves.toEqual({
    method: 'page.evaluate',
    value: 'document.title',
    tabId: 9,
  })
})

const source = `// ==UserScript==
// @name 测试组件
// @description 用于测试的组件
// @version 1.0.0
// @category 工具
// @size 2x2
// ==/UserScript==

root.textContent = 'ok'
`

function desktop(): any {
  return {
    schemaVersion: 2,
    baseConfig: {},
    navConfig: [
      { id: 'g1', name: '主页', children: [] },
      { id: 'g2', name: '工作', children: [] },
    ],
    storage: {},
    notes: [],
  }
}

function harness() {
  let snapshot = desktop()
  let version = 1
  let conflicts = 0
  let localId = 0
  const plugins = new Map<string, any>()
  const deps: AiCommandDeps = {
    mode: 'extension',
    browser: {
      id: 'b1',
      label: 'Chrome',
      browser: 'chrome',
      version: '131',
      platform: 'Windows',
      kind: 'extension',
      extensionVersion: '1.1.26',
    },
    desktop: {
      async load() {
        return { key: 'guest', version, snapshot: JSON.parse(JSON.stringify(snapshot)) }
      },
      async save(next) {
        if (conflicts > 0) {
          conflicts--
          throw Error('桌面已在另一标签页更新，已保留你的编辑，请刷新后重试')
        }
        snapshot = next
        version++
      },
    },
    plugin: {
      async call(params) {
        if (params.action === 'save') {
          const id = String(params.id || 'local-' + ++localId)
          const previous = plugins.get(id)
          const plugin = {
            ...(previous || {}),
            id,
            name: params.name,
            description: params.description,
            category: params.category,
            size: params.size,
            source: params.source,
            version: String(params.version || previous?.version || '1.0.0'),
            local: id.startsWith('local-'),
            status: 0,
            published: false,
            ...(params.aiManaged === true || previous?.aiManaged === true ? { aiManaged: true } : {}),
          }
          plugins.set(id, plugin)
          return { plugin }
        }
        if (params.action === 'detail') {
          const plugin = plugins.get(String(params.id))
          if (!plugin) throw Error('插件不存在')
          return { plugin }
        }
        if (params.action === 'mine') return { list: [...plugins.values()] }
        if (params.action === 'publish') {
          const old = plugins.get(String(params.id))
          if (!old) throw Error('插件不存在')
          const plugin = { ...old, ...params, id: 'server-1', local: false, status: 2, published: true }
          plugins.delete(String(params.id))
          plugins.set(plugin.id, plugin)
          return { plugin, previousLocalId: String(params.id).startsWith('local-') ? String(params.id) : undefined }
        }
        throw Error('未知插件操作')
      },
      async deleteLocalDraft(id) {
        return plugins.delete(id)
      },
    },
  }
  return {
    deps,
    plugins,
    snapshot: () => snapshot,
    setConflict: (count: number) => {
      conflicts = count
    },
    version: () => version,
  }
}

it('创建组件：保存草稿并按分组顺序添加桌面卡片', async () => {
  const h = harness()
  h.setConflict(1)
  const result = await handleAiCommand(h.deps, 'widget.create', { source, groupId: 'g2', addToDesktop: true })
  expect(result.plugin.id).toMatch(/^local-/)
  expect(result.item.index).toBe(0)
  expect(result.group).toEqual({ id: 'g2', name: '工作' })
  expect(h.snapshot().navConfig[1].children).toHaveLength(1)
  expect(h.version()).toBe(2)
  const card = h.snapshot().navConfig[1].children[0]
  expect(card.config.sourceScript).toBe(source)
  expect(card.config.pluginId).toBe(result.plugin.id)
  expect(card.size).toBe('2x2')
})

it('创建时只保存草稿不添加桌面', async () => {
  const h = harness()
  const result = await handleAiCommand(h.deps, 'widget.create', { source, addToDesktop: false })
  expect(result.plugin.id).toMatch(/^local-/)
  expect(h.snapshot().navConfig[0].children).toHaveLength(0)
})

it('AI 创建或更新的组件带 aiManaged 标记，编辑器保存时跳过本机目录提示', async () => {
  const h = harness()
  const created = await handleAiCommand(h.deps, 'widget.create', { source, groupId: 'g1' })
  expect(created.plugin.aiManaged).toBe(true)
  const card = h.snapshot().navConfig[0].children[0]
  expect(card.config.aiManaged).toBe(true)
  await handleAiCommand(h.deps, 'widget.update', { itemId: card.id, source: source + '\n// 更新' })
  expect(h.snapshot().navConfig[0].children[0].config.aiManaged).toBe(true)
  // 直接带源码加入桌面的本机卡片同样由 AI 创建；添加已有插件不额外标记。
  const added = await handleAiCommand(h.deps, 'desktop.add', { source, groupId: 'g1' })
  expect(added.plugin).toBeNull()
  expect(h.snapshot().navConfig[0].children.at(-1).config.aiManaged).toBe(true)
})

it('读取桌面结构和组件时返回摘要与源码', async () => {
  const h = harness()
  await handleAiCommand(h.deps, 'widget.create', { source, groupId: 'g1' })
  const groups = await handleAiCommand(h.deps, 'desktop.groups', {})
  expect(groups.groups[0]).toMatchObject({ id: 'g1', name: '主页', count: 1 })
  const list = await handleAiCommand(h.deps, 'desktop.list', {})
  expect(list.groups[0].children[0]).toMatchObject({ name: '测试组件', size: '2x2' })
  const itemId = list.groups[0].children[0].id
  const got = await handleAiCommand(h.deps, 'widget.get', { itemId })
  expect(got.source).toBe(source)
  expect(got.item.name).toBe('测试组件')
})

it('修改组件会同步桌面同款卡片', async () => {
  const h = harness()
  const created = await handleAiCommand(h.deps, 'widget.create', { source, groupId: 'g1' })
  const changed = source.replace('用于测试的组件', '修改后的简介') + '\n// changed'
  const result = await handleAiCommand(h.deps, 'widget.update', {
    itemId: created.item.id,
    source: changed,
    name: '新名字',
    size: '2x3',
  })
  expect(result.updatedItems).toBe(1)
  const card = h.snapshot().navConfig[0].children[0]
  expect(card.name).toBe('新名字')
  expect(card.size).toBe('2x3')
  expect(card.config.sourceScript).toContain('// changed')
  expect(h.plugins.get(card.config.pluginId).source).toContain('// changed')
})

it('仅更新源码保留每张桌面卡片的宽高，显式尺寸才覆盖', async () => {
  const h = harness()
  const created = await handleAiCommand(h.deps, 'widget.create', { source, groupId: 'g1' })
  const card = h.snapshot().navConfig[0].children[0]
  card.size = '1x3'
  h.snapshot().navConfig[0].children.push({ ...card, id: 'second', size: '3x1' })
  await handleAiCommand(h.deps, 'widget.update', { pluginId: created.plugin.id, source: source + '\n// update' })
  expect(h.snapshot().navConfig[0].children.map((item: any) => item.size)).toEqual(['1x3', '3x1'])
  await handleAiCommand(h.deps, 'widget.update', { itemId: card.id, source: source + '\n// item update' })
  expect(h.snapshot().navConfig[0].children[0].size).toBe('1x3')
  await handleAiCommand(h.deps, 'widget.update', { itemId: card.id, size: '1x1' })
  expect(h.snapshot().navConfig[0].children.map((item: any) => item.size)).toEqual(['1x1', '3x1'])
})

it('发布必须确认，并把本机草稿迁移为服务端记录', async () => {
  const h = harness()
  const created = await handleAiCommand(h.deps, 'widget.create', { source, groupId: 'g1' })
  await expect(handleAiCommand(h.deps, 'widget.publish', { pluginId: created.plugin.id })).rejects.toThrow('确认')
  const result = await handleAiCommand(h.deps, 'widget.publish', { pluginId: created.plugin.id, confirm: true })
  expect(result.plugin.id).toBe('server-1')
  expect(result.migratedItems).toBe(1)
  const card = h.snapshot().navConfig[0].children[0]
  expect(card.config.pluginId).toBe('server-1')
  expect(card.config.pluginVersion).toBe('1.0.0')
})

it('删除必须先确认，删除本机草稿会同时移除桌面实例', async () => {
  const h = harness()
  const created = await handleAiCommand(h.deps, 'widget.create', { source, groupId: 'g1' })
  await expect(handleAiCommand(h.deps, 'widget.delete', { pluginId: created.plugin.id })).rejects.toThrow('确认')
  const result = await handleAiCommand(h.deps, 'widget.delete', {
    pluginId: created.plugin.id,
    deleteDraft: true,
    confirm: true,
  })
  expect(result.removedItems).toBe(1)
  expect(result.draftDeleted).toBe(true)
  expect(h.snapshot().navConfig[0].children).toHaveLength(0)
})

it('网址图标按分组顺序添加，支持 AI 生成图标', async () => {
  const h = harness()
  const result = await handleAiCommand(h.deps, 'url.create', {
    url: 'example.com',
    name: '示例',
    groupId: 'g1',
    iconSrc: 'data:image/png;base64,iVBORw0KGgo=',
    backgroundColor: '#ff0000',
  })
  expect(result.item).toMatchObject({ name: '示例', type: 'icon', size: '1x1' })
  const card = h.snapshot().navConfig[0].children[0]
  expect(card.url).toBe('https://example.com/')
  expect(card.src).toContain('data:image/png')
})

it('截图在网页版明确返回不支持', async () => {
  const h = harness()
  h.deps.mode = 'web'
  await expect(handleAiCommand(h.deps, 'screenshot', { itemId: 'x' })).rejects.toThrow('网页版')
  h.deps.screenshot = async () => ({ dataUrl: 'data:image/png;base64,xxx' })
  await expect(handleAiCommand(h.deps, 'screenshot', { itemId: 'x' })).resolves.toMatchObject({ dataUrl: 'data:image/png;base64,xxx' })
})

it('未知命令和缺少参数会失败', async () => {
  const h = harness()
  await expect(handleAiCommand(h.deps, 'unknown', {})).rejects.toThrow('不支持')
  await expect(handleAiCommand(h.deps, 'widget.create', {})).rejects.toThrow('source')
})
