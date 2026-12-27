import { describe, expect, it } from 'vitest'
import {
  SCRIPT_UID,
  detailHash,
  detailUrl,
  newScriptUid,
  pageHash,
  pageUrl,
  parseDetailUrl,
  parsePageUrl,
  shareablePluginId,
  validScriptRoute,
} from '../native/script-share.js'

describe('组件唯一 ID 与页面路由', () => {
  it('生成的 ID 满足存储命名空间限制且互不相同', () => {
    const ids = Array.from({ length: 20 }, () => newScriptUid())
    ids.forEach((id) => expect(SCRIPT_UID.test(id)).toBe(true))
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('页面地址保留实例、唯一 ID 与内部路由', () => {
    const uid = newScriptUid()
    const href = pageUrl({ base: 'https://xtab.ycwlsoft.com/', instance: 'i-1', uid, route: 'orders/2026 01' })
    const parsed = parsePageUrl(href)
    expect(parsed).toEqual({ instance: 'i-1', uid, route: 'orders/2026 01' })
    expect(href).toContain('#/p/' + uid + '/')
    expect(pageHash(uid)).toBe('#/p/' + uid)
  })

  it('拒绝非法组件标识与非页面地址', () => {
    expect(() => parsePageUrl('plugin.html#/p/bad*uid')).toThrow('组件标识无效')
    expect(() => parsePageUrl('plugin.html#s=zPAYLOAD')).not.toThrow()
    expect(parsePageUrl('plugin.html#s=zPAYLOAD')).toEqual({ instance: '', uid: '', route: '' })
  })

  it('路由限制长度与不可见字符，空白视为首页', () => {
    expect(validScriptRoute('  ')).toBe('')
    expect(() => validScriptRoute('a'.repeat(201))).toThrow('页面路由过长')
    expect(() => validScriptRoute('a\u0000b')).toThrow('页面路由包含无效字符')
  })

  it('分享详情地址固定指向官网 plugin.html 的短详情哈希并可还原公开组件标识', () => {
    const href = detailUrl({ pluginId: 'p-7b98e5524bd64d52bbcb80bb' })
    expect(href).toBe('https://xtab.ycwlsoft.com/plugin.html#/d/p-7b98e5524bd64d52bbcb80bb')
    expect(detailHash('p-demo_1')).toBe('#/d/p-demo_1')
    expect(parseDetailUrl(href)).toEqual({ pluginId: 'p-7b98e5524bd64d52bbcb80bb' })
    expect(parseDetailUrl('https://xtab.ycwlsoft.com/plugin.html#/d/p-demo_1')).toEqual({ pluginId: 'p-demo_1' })
    expect(parseDetailUrl('https://xtab.ycwlsoft.com/plugin.html#/detail/p-demo_1')).toEqual({ pluginId: 'p-demo_1' })
    expect(parseDetailUrl('https://xtab.ycwlsoft.com/plugin.html#/p/uid')).toEqual({ pluginId: '' })
  })

  it('拒绝本机草稿标识、非法分享标识与损坏的详情哈希', () => {
    expect(shareablePluginId('p-demo_1')).toBe('p-demo_1')
    expect(shareablePluginId('local-abc')).toBe('')
    expect(shareablePluginId(' p-demo_1 ')).toBe('p-demo_1')
    expect(shareablePluginId('bad*id')).toBe('')
    expect(() => detailUrl({ pluginId: 'local-abc' })).toThrow('组件标识无效')
    expect(() => detailUrl({ pluginId: '' })).toThrow('组件标识无效')
    expect(() => parseDetailUrl('https://xtab.ycwlsoft.com/plugin.html#/detail/')).toThrow('组件标识无效')
    expect(() => parseDetailUrl('https://xtab.ycwlsoft.com/plugin.html#/d/')).toThrow('组件标识无效')
    expect(() => parseDetailUrl('https://xtab.ycwlsoft.com/plugin.html#/detail/local-abc')).toThrow('组件标识无效')
    expect(() => parseDetailUrl('https://xtab.ycwlsoft.com/plugin.html#/d/%E0%A4%A')).toThrow('组件标识无效')
  })

  it('邀请码分享使用短参数 c，其他 JSON 仍用 data，并在接收端还原', () => {
    const data = { inviteCode: 'AB12CD' }
    const href = detailUrl({ pluginId: 'p-demo_1', data })
    expect(href).toBe('https://xtab.ycwlsoft.com/plugin.html?c=AB12CD#/d/p-demo_1')
    expect(parseDetailUrl(href)).toEqual({ pluginId: 'p-demo_1', data })
    expect(parseDetailUrl('plugin.html?c=AB12CD#/detail/p-demo_1')).toEqual({ pluginId: 'p-demo_1', data })
    expect(parseDetailUrl('plugin.html?data=%7B%22inviteCode%22%3A%22AB12CD%22%7D#/detail/p-demo_1')).toEqual({ pluginId: 'p-demo_1', data })
    const extra = { inviteCode: 'AB12CD', from: 'room' }
    const longHref = detailUrl({ pluginId: 'p-demo_1', data: extra })
    expect(new URL(longHref).searchParams.get('data')).toBe(JSON.stringify(extra))
    expect(parseDetailUrl(longHref)).toEqual({ pluginId: 'p-demo_1', data: extra })
    // 非邀请码格式不进入短参数，避免丢失原值
    const raw = { inviteCode: 'bad code' }
    expect(new URL(detailUrl({ pluginId: 'p-demo_1', data: raw })).searchParams.get('data')).toBe(JSON.stringify(raw))
    expect(parseDetailUrl(detailUrl({ pluginId: 'p-demo_1', data: raw }))).toEqual({ pluginId: 'p-demo_1', data: raw })
  })

  it('拒绝损坏、非对象、重复、混用和过长分享参数', () => {
    for (const data of ['{', 'null', '[]', '123', JSON.stringify({ text: '中'.repeat(2000) })]) {
      expect(() => parseDetailUrl('plugin.html?data=' + encodeURIComponent(data) + '#/detail/p-demo_1')).toThrow('分享参数')
    }
    expect(() => parseDetailUrl('plugin.html?data=%7B%7D&data=%7B%7D#/detail/p-demo_1')).toThrow('分享参数')
    expect(() => parseDetailUrl('plugin.html?c=AB12CD&c=AB12CD#/d/p-demo_1')).toThrow('分享参数')
    expect(() => parseDetailUrl('plugin.html?c=AB12CD&data=%7B%7D#/d/p-demo_1')).toThrow('分享参数')
    expect(() => parseDetailUrl('plugin.html?c=AB%2012#/d/p-demo_1')).toThrow('分享参数')
    expect(() => parseDetailUrl('plugin.html?c=#/d/p-demo_1')).toThrow('分享参数')
    expect(() => detailUrl({ pluginId: 'p-demo_1', data: { text: 'x'.repeat(4096) } })).toThrow('分享参数')
  })
})
