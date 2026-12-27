import { expect, it, vi } from 'vitest'
import { handleAiCommand, type AiCommandDeps } from '../src/ai-commands'
import * as scriptDraftStore from '../src/script-draft-store'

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
  const uploadedIcons: string[] = []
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
    uploadIcon: async (value) => {
      uploadedIcons.push(value)
      return 'https://api.ycwlsoft.com/xtab/icons/' + 'a'.repeat(64)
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
          const requestedId = String(params.id || '')
          const id = requestedId.startsWith('local-') ? requestedId : 'local-' + ++localId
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
            ...(requestedId && !requestedId.startsWith('local-') ? { pluginId: requestedId } : {}),
            status: 0,
            published: false,
            ...(params.openSource === undefined ? {} : { openSource: params.openSource }),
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
          plugins.set(old.id, { ...old, pluginId: plugin.id })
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
    uploadedIcons,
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
  expect('sourceScript' in card.config).toBe(false)
  expect(card.config.pluginId).toBe(result.plugin.id)
  // 本机草稿的脚本草稿键与插件标识一致，避免我的组件出现两份草稿卡。
  expect(card.config.scriptUid).toBe(result.plugin.id)
  expect(card.size).toBe('2x2')
})

it('AI 创建组件默认闭源，草稿与桌面实例均记录闭源状态', async () => {
  const h = harness()
  const saveSpy = vi.spyOn(scriptDraftStore, 'saveScriptDraft').mockImplementation(async () => undefined as any)
  const callSpy = vi.spyOn(h.deps.plugin, 'call')
  try {
    const result = await handleAiCommand(h.deps, 'widget.create', { source })
    expect(callSpy).toHaveBeenCalledWith(expect.objectContaining({ action: 'save', openSource: false }))
    expect(h.snapshot().navConfig[0].children[0].config.pluginOpenSource).toBe(false)
    expect(saveSpy).toHaveBeenLastCalledWith(expect.objectContaining({ openSource: false }))
  } finally {
    saveSpy.mockRestore()
    callSpy.mockRestore()
  }
})

it('用户明确要求开源时 AI 创建组件传 openSource:true 并落盘', async () => {
  const h = harness()
  const saveSpy = vi.spyOn(scriptDraftStore, 'saveScriptDraft').mockImplementation(async () => undefined as any)
  const callSpy = vi.spyOn(h.deps.plugin, 'call')
  try {
    const result = await handleAiCommand(h.deps, 'widget.create', { source, openSource: true })
    expect(callSpy).toHaveBeenCalledWith(expect.objectContaining({ action: 'save', openSource: true }))
    expect(h.snapshot().navConfig[0].children[0].config.pluginOpenSource).toBe(true)
    expect(saveSpy).toHaveBeenLastCalledWith(expect.objectContaining({ openSource: true }))
  } finally {
    saveSpy.mockRestore()
    callSpy.mockRestore()
  }
})

it('AI 创建闭源组件送审后仍保持闭源，修改他人开源组件新建副本默认闭源', async () => {
  const h = harness()
  h.plugins.set('other-author', { id: 'other-author', source, local: false, openSource: true })
  const originalCall = h.deps.plugin.call
  h.deps.plugin.call = (params) => (params.action === 'mine' ? Promise.resolve({ list: [] }) : originalCall(params))
  const callSpy = vi.spyOn(h.deps.plugin, 'call')
  const saveSpy = vi.spyOn(scriptDraftStore, 'saveScriptDraft').mockImplementation(async () => undefined as any)
  try {
    const created = await handleAiCommand(h.deps, 'widget.create', { source })
    const published = await handleAiCommand(h.deps, 'widget.publish', { pluginId: created.plugin.id, confirm: true })
    expect(callSpy).toHaveBeenCalledWith(expect.objectContaining({ action: 'publish', openSource: false }))
    expect(published.plugin.openSource).toBe(false)

    const copied = await handleAiCommand(h.deps, 'widget.update', { pluginId: 'other-author', source: source + '\n// edited' })
    expect(copied.copied).toBe(true)
    expect(copied.plugin.openSource).toBe(false)
    expect(h.snapshot().navConfig[0].children.at(-1).config.pluginOpenSource).toBe(false)
    expect(saveSpy).toHaveBeenLastCalledWith(expect.objectContaining({ openSource: false }))
  } finally {
    saveSpy.mockRestore()
    callSpy.mockRestore()
  }
})

it('AI 创建与重复添加本机草稿沿用同一脚本草稿，不新增第二份草稿', async () => {
  const h = harness()
  const drafts: any[] = []
  const listSpy = vi.spyOn(scriptDraftStore, 'listScriptDrafts').mockImplementation(async () => drafts as any)
  const saveSpy = vi.spyOn(scriptDraftStore, 'saveScriptDraft').mockImplementation(async (input: any) => {
    const record = { ...input, createdAt: 1, updatedAt: 2 }
    const existing = drafts.findIndex((item) => item.id === record.id)
    if (existing >= 0) drafts[existing] = record
    else drafts.unshift(record)
    return record
  })
  try {
    const created = await handleAiCommand(h.deps, 'widget.create', { source })
    expect(h.snapshot().navConfig[0].children[0].config.scriptUid).toBe(created.plugin.id)
    expect(saveSpy).toHaveBeenLastCalledWith(expect.objectContaining({ id: created.plugin.id, pluginId: created.plugin.id }))
    await handleAiCommand(h.deps, 'desktop.add', { pluginId: created.plugin.id })
    expect(h.snapshot().navConfig[0].children.at(-1).config.scriptUid).toBe(created.plugin.id)
    expect(drafts).toHaveLength(1)
    expect(saveSpy).toHaveBeenLastCalledWith(expect.objectContaining({ id: created.plugin.id }))
  } finally {
    listSpy.mockRestore()
    saveSpy.mockRestore()
  }
})

it('AI 修改未发布的草稿继续写同一草稿键，不创建新草稿', async () => {
  const h = harness()
  const drafts: any[] = []
  const listSpy = vi.spyOn(scriptDraftStore, 'listScriptDrafts').mockImplementation(async () => drafts as any)
  const saveSpy = vi.spyOn(scriptDraftStore, 'saveScriptDraft').mockImplementation(async (input: any) => {
    const record = { ...input, createdAt: 1, updatedAt: 2 }
    const existing = drafts.findIndex((item) => item.id === record.id)
    if (existing >= 0) drafts[existing] = record
    else drafts.unshift(record)
    return record
  })
  try {
    const created = await handleAiCommand(h.deps, 'widget.create', { source })
    const cardId = created.item.id
    await handleAiCommand(h.deps, 'widget.update', { itemId: cardId, source: source + '\n// first edit' })
    await handleAiCommand(h.deps, 'widget.update', { itemId: cardId, source: source + '\n// second edit' })
    expect(drafts).toHaveLength(1)
    expect(drafts[0].id).toBe(created.plugin.id)
    expect(drafts[0].source).toContain('// second edit')
    expect(h.snapshot().navConfig[0].children).toHaveLength(1)
    expect(h.snapshot().navConfig[0].children[0].config.pluginId).toBe(created.plugin.id)
    expect(saveSpy).toHaveBeenCalled()
  } finally {
    listSpy.mockRestore()
    saveSpy.mockRestore()
  }
})

it('创建时只保存草稿不添加桌面', async () => {
  const h = harness()
  const result = await handleAiCommand(h.deps, 'widget.create', { source, addToDesktop: false })
  expect(result.plugin.id).toMatch(/^local-/)
  expect(h.snapshot().navConfig[0].children).toHaveLength(0)
})

it('AI 创建及添加本机草稿接入预览保护，普通云组件保持同步规则', async () => {
  const h = harness()
  const created = await handleAiCommand(h.deps, 'widget.create', { source })
  expect(h.snapshot().navConfig[0].children[0].config.localDraft).toBe(true)
  await handleAiCommand(h.deps, 'desktop.add', { pluginId: created.plugin.id })
  expect(h.snapshot().navConfig[0].children.at(-1).config.localDraft).toBe(true)
  h.plugins.set('cloud-readonly', { id: 'cloud-readonly', source, local: false })
  await handleAiCommand(h.deps, 'desktop.add', { pluginId: 'cloud-readonly' })
  expect(h.snapshot().navConfig[0].children.at(-1).config.localDraft).toBeUndefined()
})

it.each([true, false])('更新作者作品转本机草稿时保留绑定和实例数据，指定实例=%s', async (byItem) => {
  const h = harness()
  h.plugins.set('cloud-owned', { id: 'cloud-owned', source, local: false })
  const added = await handleAiCommand(h.deps, 'desktop.add', { pluginId: 'cloud-owned' })
  const original = h.snapshot().navConfig[0].children[0]
  original.config.scriptStorage = { legacy: '旧业务数据' }
  const uid = original.config.scriptUid
  const call = h.deps.plugin.call
  // 真正的插件服务将云作品保存为 local 草稿，不能用原云 ID 的模拟回执掩盖迁移。
  h.deps.plugin.call = (params) => call(params.action === 'save' ? { ...params, id: 'local-edited' } : params)
  const result = await handleAiCommand(h.deps, 'widget.update', {
    ...(byItem ? { itemId: added.item.id } : {}),
    pluginId: 'cloud-owned',
    source: source + '\n// edited',
  })
  expect(result.updatedItems).toBe(1)
  const item = h.snapshot().navConfig[0].children[0]
  expect(item.config).toMatchObject({
    pluginId: 'local-edited',
    localDraft: true,
    scriptUid: uid,
  })
  expect('scriptStorage' in item.config).toBe(false)
  expect('scriptData' in item.config).toBe(false)
  expect('sourceScript' in item.config).toBe(false)
  expect(h.plugins.get(item.config.pluginId)?.source).toContain('// edited')
  expect(item.size).toBe('2x2')
})

it.each([undefined, '重命名'])('修改他人组件先建立带副本后缀的独立组件（名称覆盖：%s），不继承身份和数据', async (name) => {
  const h = harness()
  h.plugins.set('other-author', { id: 'other-author', source, local: false, openSource: true })
  const original = await handleAiCommand(h.deps, 'desktop.add', { pluginId: 'other-author' })
  const before = structuredClone(h.snapshot())
  const call = h.deps.plugin.call
  h.deps.plugin.call = (params) => (params.action === 'mine' ? Promise.resolve({ list: [] }) : call(params))
  const result = await handleAiCommand(h.deps, 'widget.update', { itemId: original.item.id, source: source + '\n// my edit', name })
  expect(result.copied).toBe(true)
  expect(result.plugin.name).toMatch(/（副本）$/)
  expect(result.plugin.id).toMatch(/^local-/)
  expect(result.plugin.pluginId).toBeUndefined()
  expect(h.snapshot().navConfig[0].children[0]).toEqual(before.navConfig[0].children[0])
  const copy = h.snapshot().navConfig[0].children[1]
  expect(copy.id).not.toBe(original.item.id)
  expect(copy.config.scriptUid).not.toBe(before.navConfig[0].children[0].config.scriptUid)
  expect('scriptStorage' in copy.config).toBe(false)
  expect('scriptData' in copy.config).toBe(false)
  expect('sourceScript' in copy.config).toBe(false)
  expect(copy.config.localDraft).toBe(true)
})

it('携带修改源码添加他人组件同样建立自己的副本，不能继承原作品标识', async () => {
  const h = harness()
  h.plugins.set('other-author', { id: 'other-author', source, local: false, openSource: true })
  const call = h.deps.plugin.call
  h.deps.plugin.call = (params) => (params.action === 'mine' ? Promise.resolve({ list: [] }) : call(params))
  const result = await handleAiCommand(h.deps, 'desktop.add', { pluginId: 'other-author', source: source + '\n// my edit' })
  expect(result.plugin.id).toMatch(/^local-/)
  expect(result.plugin.pluginId).toBeUndefined()
  expect(h.snapshot().navConfig[0].children[0].config).toMatchObject({ pluginId: result.plugin.id, localDraft: true })
  expect(h.plugins.get('other-author').source).toBe(source)
})

it.each(['closed', 'unknown'])('他人组件 %s 时不能原地修改或复制源码', async (mode) => {
  const h = harness()
  h.plugins.set('other-author', { id: 'other-author', source, local: false, openSource: mode !== 'closed' })
  const original = await handleAiCommand(h.deps, 'desktop.add', { pluginId: 'other-author' })
  const before = structuredClone(h.snapshot())
  const call = h.deps.plugin.call
  h.deps.plugin.call = (params) =>
    params.action === 'mine' ? (mode === 'unknown' ? Promise.reject(Error('offline')) : Promise.resolve({ list: [] })) : call(params)
  await expect(handleAiCommand(h.deps, 'widget.update', { itemId: original.item.id, source })).rejects.toThrow()
  expect(h.snapshot()).toEqual(before)
  expect(h.plugins.size).toBe(1)
})

it('作者按原作品读取和再次提交时使用本机最新草稿，预览保持保护标记和尺寸', async () => {
  const h = harness()
  h.plugins.set('cloud-owned', { id: 'cloud-owned', source, local: false })
  const added = await handleAiCommand(h.deps, 'desktop.add', { pluginId: 'cloud-owned' })
  h.snapshot().navConfig[0].children[0].size = '3x1'
  const edited = source + '\n// working copy'
  h.plugins.set('local-working', { id: 'local-working', pluginId: 'cloud-owned', source: edited, local: true })
  const got = await handleAiCommand(h.deps, 'widget.get', { pluginId: 'cloud-owned' })
  expect(got.source).toBe(edited)
  expect(got.plugin.id).toBe('local-working')
  await handleAiCommand(h.deps, 'widget.update', { itemId: added.item.id, pluginId: 'cloud-owned' })
  await handleAiCommand(h.deps, 'widget.publish', { pluginId: 'cloud-owned', confirm: true })
  const card = h.snapshot().navConfig[0].children[0]
  expect('sourceScript' in card.config).toBe(false)
  expect(card.config.localDraft).toBe(true)
  expect(card.size).toBe('3x1')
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
  expect('sourceScript' in card.config).toBe(false)
  expect(h.plugins.get(card.config.pluginId).source).toContain('// changed')
})

it('未显式传尺寸时以源码头部 @size 更新工作副本记录，且不改变桌面卡片尺寸', async () => {
  const h = harness()
  h.plugins.set('cloud-owned', { id: 'cloud-owned', source, size: '1x1', local: false })
  const added = await handleAiCommand(h.deps, 'desktop.add', { pluginId: 'cloud-owned' })
  h.snapshot().navConfig[0].children[0].size = '2x2'
  const resized = source.replace('// @size 2x2', '// @size 2x4') + '\n// 改尺寸源码'
  await handleAiCommand(h.deps, 'widget.update', { itemId: added.item.id, source: resized })
  const draft = [...h.plugins.values()].find((plugin) => plugin.local === true && plugin.pluginId === 'cloud-owned')
  expect(draft?.size).toBe('2x4')
  expect(h.snapshot().navConfig[0].children[0].size).toBe('2x2')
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

it('发布必须确认，送审后保留本机工作副本及其资源包键', async () => {
  const h = harness()
  const created = await handleAiCommand(h.deps, 'widget.create', { source, groupId: 'g1' })
  await expect(handleAiCommand(h.deps, 'widget.publish', { pluginId: created.plugin.id })).rejects.toThrow('确认')
  const result = await handleAiCommand(h.deps, 'widget.publish', { pluginId: created.plugin.id, confirm: true })
  expect(result.plugin.id).toBe('server-1')
  expect(result.migratedItems).toBe(1)
  const card = h.snapshot().navConfig[0].children[0]
  expect(card.config.pluginId).toBe(created.plugin.id)
  expect(card.config.pluginVersion).toBe('1.0.0')
})

it('AI 送审后的草稿不算草稿，再次编辑恢复草稿标记', async () => {
  const saved: any[] = []
  const spy = vi.spyOn(scriptDraftStore, 'saveScriptDraft').mockImplementation(async (input: any) => {
    const record = { ...input, createdAt: 1, updatedAt: 2 }
    saved.push(record)
    return record as any
  })
  try {
    const h = harness()
    const created = await handleAiCommand(h.deps, 'widget.create', { source, groupId: 'g1' })
    expect(saved.at(-1)).toMatchObject({ id: h.snapshot().navConfig[0].children[0].config.scriptUid, submitted: false })
    await handleAiCommand(h.deps, 'widget.publish', { pluginId: created.plugin.id, confirm: true })
    expect(saved.at(-1)).toMatchObject({ id: h.snapshot().navConfig[0].children[0].config.scriptUid, submitted: true })
    const itemId = h.snapshot().navConfig[0].children[0].id
    await handleAiCommand(h.deps, 'widget.update', { itemId, source: source + '\n// 再次编辑' })
    expect(saved.at(-1)).toMatchObject({ id: h.snapshot().navConfig[0].children[0].config.scriptUid, submitted: false })
  } finally {
    spy.mockRestore()
  }
})

it('直接送审作者云作品的新源码先保存本机工作副本，后续读取不会倒退', async () => {
  const h = harness()
  h.plugins.set('cloud-owned', { id: 'cloud-owned', source, local: false })
  await handleAiCommand(h.deps, 'desktop.add', { pluginId: 'cloud-owned' })
  const submitted = source + '\n// submitted B'
  await handleAiCommand(h.deps, 'widget.publish', { pluginId: 'cloud-owned', source: submitted, confirm: true })
  const card = h.snapshot().navConfig[0].children[0]
  expect(card.config.pluginId).toMatch(/^local-/)
  expect(h.plugins.get(card.config.pluginId).source).toBe(submitted)
  expect('sourceScript' in card.config).toBe(false)
})

it('送审回执不覆盖请求在途期间的新桌面编辑', async () => {
  const h = harness()
  const created = await handleAiCommand(h.deps, 'widget.create', { source })
  const call = h.deps.plugin.call
  const newer = source + '\n// newer edit'
  h.deps.plugin.call = async (params) => {
    if (params.action === 'publish') await handleAiCommand(h.deps, 'widget.update', { pluginId: created.plugin.id, source: newer })
    return call(params)
  }
  await handleAiCommand(h.deps, 'widget.publish', { pluginId: created.plugin.id, confirm: true })
  expect(h.plugins.get(created.plugin.id).source).toBe(newer)
  expect('sourceScript' in h.snapshot().navConfig[0].children[0].config).toBe(false)
})

it('资源准备失败不留下会跳过资源复制的关联草稿，重试可完整复制', async () => {
  const h = harness()
  h.plugins.set('cloud-owned', { id: 'cloud-owned', source, local: false, hasPackage: true })
  let fail = true
  h.deps.plugin.prepareResources = async () => {
    if (fail) throw Error('资源下载失败')
    return new Map()
  }
  h.deps.plugin.copyResources = async (_original, copy) => {
    h.plugins.get(copy.id).hasPackage = true
  }
  await expect(handleAiCommand(h.deps, 'widget.update', { pluginId: 'cloud-owned', source })).rejects.toThrow('资源下载失败')
  expect([...h.plugins.values()].filter((item) => item.local)).toHaveLength(0)
  fail = false
  const result = await handleAiCommand(h.deps, 'widget.update', { pluginId: 'cloud-owned', source })
  expect(h.plugins.get(result.plugin.id).hasPackage).toBe(true)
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
  expect(card.src).toBe('https://api.ycwlsoft.com/xtab/icons/' + 'a'.repeat(64))
  expect(h.uploadedIcons[0]).toBe('data:image/png;base64,iVBORw0KGgo=')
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

it('AI 列表返回工作稿与云端作品的关联，重复更新沿用原身份', async () => {
  const h = harness()
  const created = await handleAiCommand(h.deps, 'widget.create', { source })
  const uid = h.snapshot().navConfig[0].children[0].config.scriptUid
  await handleAiCommand(h.deps, 'widget.publish', { pluginId: created.plugin.id, confirm: true })
  const listed = await handleAiCommand(h.deps, 'widget.list')
  expect(listed.plugins.find((p: any) => p.id === created.plugin.id)).toMatchObject({
    pluginId: 'server-1', componentId: 'server-1', workingCopyId: created.plugin.id,
  })
  expect(listed.plugins.find((p: any) => p.id === 'server-1').workingCopyId).toBe(created.plugin.id)
  for (const pluginId of ['server-1', created.plugin.id, 'server-1']) {
    const result = await handleAiCommand(h.deps, 'widget.update', { pluginId, source: source + '\n// changed' })
    expect(result.plugin.id).toBe(created.plugin.id)
    expect(result.copied).not.toBe(true)
  }
  expect([...h.plugins.keys()]).toHaveLength(2)
  expect(h.snapshot().navConfig[0].children).toHaveLength(1)
  expect(h.snapshot().navConfig[0].children[0].config.scriptUid).toBe(uid)
})

it.each(['pluginId', 'itemId'])('create 携带已有目标 %s 时拒绝，避免误把更新当新建', async (field) => {
  const h = harness()
  await expect(handleAiCommand(h.deps, 'widget.create', { source, [field]: 'existing' })).rejects.toThrow('widget.update')
  expect(h.plugins.size).toBe(0)
  expect(h.snapshot().navConfig[0].children).toHaveLength(0)
})

it('按工作稿 ID 更新时同步仍引用云端 ID 的实例，保留实例和存储身份', async () => {
  const h = harness()
  const created = await handleAiCommand(h.deps, 'widget.create', { source })
  await handleAiCommand(h.deps, 'widget.publish', { pluginId: created.plugin.id, confirm: true })
  const card = h.snapshot().navConfig[0].children[0]
  card.config.pluginId = 'server-1'
  const uid = card.config.scriptUid
  const result = await handleAiCommand(h.deps, 'widget.update', { pluginId: created.plugin.id, source: source + '\n// new' })
  expect(result.updatedItems).toBe(1)
  expect(h.snapshot().navConfig[0].children).toHaveLength(1)
  expect(h.snapshot().navConfig[0].children[0]).toMatchObject({ id: card.id, config: { scriptUid: uid, pluginId: created.plugin.id } })
})
