import { describe, expect, it } from 'vitest'
import { SCRIPT_UID, newScriptUid, pageHash, pageUrl, parsePageUrl, validScriptRoute } from '../native/script-share.js'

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
})
