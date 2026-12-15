import { describe, expect, it } from 'vitest'
import {
  SCRIPT_UID,
  decodeShare,
  encodeShare,
  newScriptUid,
  pageHash,
  pageUrl,
  parsePageUrl,
  shareLink,
  validScriptRoute,
} from '../native/script-share.js'

const source = '// ==UserScript==\n// @name 订单\n// @description 处理订单\n// ==/UserScript==\nroot.textContent="ok";'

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
    expect(parsed).toEqual({ instance: 'i-1', uid, route: 'orders/2026 01', share: '' })
    expect(href).toContain('#/p/' + uid + '/')
    expect(pageHash(uid)).toBe('#/p/' + uid)
  })

  it('解析分享链接时区分载荷与路由', () => {
    const uid = newScriptUid()
    const href = shareLink('zPAYLOAD', 'settings')
    const parsed = parsePageUrl(href)
    expect(parsed).toEqual({ instance: '', uid: '', route: 'settings', share: 'zPAYLOAD' })
    expect(href).toBe('https://xtab.ycwlsoft.com/plugin.html#s=zPAYLOAD&r=settings')
    expect(() => parsePageUrl('plugin.html#/p/bad*uid')).toThrow('组件标识无效')
  })

  it('路由限制长度与不可见字符，空白视为首页', () => {
    expect(validScriptRoute('  ')).toBe('')
    expect(() => validScriptRoute('a'.repeat(201))).toThrow('页面路由过长')
    expect(() => validScriptRoute('a\u0000b')).toThrow('页面路由包含无效字符')
  })
})

describe('分享载荷', () => {
  it('压缩后往返得到同样的组件，未知字段被丢弃', async () => {
    const uid = newScriptUid()
    const input = {
      uid,
      name: '订单',
      description: '处理订单',
      source,
      category: '工具',
      size: '2x3',
      author: '我',
      version: '1.0.0',
      extra: 'ignored',
    }
    const payload = await encodeShare(input as unknown as Parameters<typeof encodeShare>[0])
    expect(payload[0]).toBe('z')
    expect(await decodeShare(payload)).toEqual({
      v: 1,
      uid,
      name: '订单',
      description: '处理订单',
      source,
      category: '工具',
      size: '2x3',
      author: '我',
      version: '1.0.0',
      openSource: true,
    })
  })

  it('闭源分享往返保留可运行源码和闭源状态', async () => {
    const payload = await encodeShare({ uid: 'closed123', name: '闭源组件', source, openSource: false })
    expect(await decodeShare(payload)).toMatchObject({ uid: 'closed123', source, openSource: false })
  })

  it('拒绝损坏、超长与缺少源码的载荷，名称可以为空', async () => {
    await expect(decodeShare('')).rejects.toThrow('缺少组件数据')
    await expect(decodeShare('x123')).rejects.toThrow('格式无效')
    await expect(decodeShare('u***')).rejects.toThrow('格式无效')
    await expect(decodeShare('u' + Buffer.from('not json').toString('base64url'))).rejects.toThrow('已损坏')
    await expect(encodeShare({ uid: 'bad*', name: 'a', source })).rejects.toThrow('组件标识无效')
    expect(await decodeShare(await encodeShare({ uid: newScriptUid(), name: '', source }))).toMatchObject({ name: '' })
    await expect(encodeShare({ uid: newScriptUid(), name: '名'.repeat(81), source })).rejects.toThrow('组件名称过长')
    await expect(encodeShare({ uid: newScriptUid(), name: 'a', source: '' })).rejects.toThrow('缺少组件源码')
  })

  it('不支持压缩的旧浏览器仍能解码普通载荷', async () => {
    const uid = newScriptUid()
    const data = { v: 1, uid, name: 'a', description: '', source, category: '', size: '', author: '', version: '' }
    const text = 'u' + Buffer.from(JSON.stringify(data), 'utf8').toString('base64url')
    expect(await decodeShare(text)).toMatchObject({ uid, name: 'a', source, openSource: true })
  })
})
