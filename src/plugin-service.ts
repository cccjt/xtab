import { api, apiForm, ApiError, type Session } from './auth'
import { readPageRules, validatePageRules } from './page-plugins/match'
import { scriptHeaderFields, scriptMetadata, scriptSizes } from '../native/script-model.js'
import { readStore, withStoreLock, writeStore } from './storage'
import { deletePluginPackage, hasPluginPackage } from '../native/plugin-package-store.js'
import { isOfficialCloudPluginId } from './desktop/official-cloud-plugin-ids'
import { readCloudPluginDetail } from './plugin-detail'
import { parseIntroduction, serializeIntroduction } from './plugin-introduction'
import { assertComponentPackageSize } from './component-package-limit'

/** 插件商城记录：市场与详情共用一套白名单字段，源码只在详情/我的插件里返回。 */
export interface PluginView {
  /** 本机草稿关联的公开组件；本机 id 始终独立，提交时才使用该关联。 */
  pluginId?: string
  /** 工作内容是否已成功送审；继续保存恢复 false，不把内部备份当新草稿。 */
  submitted?: boolean
  /** 当前作者未发布的私有记录，不能参与公开版本自动升级。 */
  privateDraft?: boolean
  id: string
  name: string
  description: string
  introduction?: string
  category: string
  author: string
  version: string
  size: string
  /** 作者声明的额外支持尺寸，行x列，最多 9 个；推荐尺寸仍以 size 为准。 */
  sizes: string[]
  installs: number
  rating: number
  published: boolean
  /** 是否已在组件商城展示；审核通过但未上架时为 false。 */
  listed?: boolean
  /** 是否存在已审核通过、可按分享链接直接使用的版本（含待上架状态 5）。 */
  shareable?: boolean
  status: 0 | 1 | 2 | 3 | 4 | 5
  reviewReason: string
  updatedAt: string
  source?: string
  local?: boolean
  /** 需要扩展才能运行；网页版只允许查看，不能安装。 */
  extensionOnly: boolean
  /** 组件声明 @background：可在关闭 xTab 标签页后继续运行，商城展示对应标记。 */
  background: boolean
  /** 是否开源：开源展示源码并允许下载 zip，闭源只允许使用。 */
  openSource: boolean
  /** 是否上传过 zip 插件包；有包时安装后需要缓存资源。 */
  hasPackage: boolean
  /** 插件包大小（字节），仅用于展示。 */
  packageSize: number
  /** 当前已发布的线上版本；有草稿或待审核快照时 version 可能比它新。 */
  liveVersion: string
  /** 已上传运行包的摘要，用于判断本机缓存是否需要刷新。 */
  packageSha256: string
  /** 云端官方插件标识；空串表示普通组件，用于展示官方开源标记。 */
  official: string
  /** 由 AI 桥接创建或更新：源码由 AI 自行保留，界面不再强制本机备份目录。 */
  aiManaged?: boolean
  /** 服务端记录的版本历史（版本、修改时间、发布与审核结果）；旧接口没有该字段。 */
  versions?: PluginVersionRecord[]
}

/** 单个版本记录：只包含展示所需元数据，不含源码。 */
export interface PluginVersionRecord {
  version: string
  modifiedAt: string
  published: boolean
  publishedAt: string
  reviewStatus: 0 | 1 | 2
  reviewTime: string
  reviewReason: string
}

/** 插件保存入参；id 为空表示新建。 */
interface PluginInput {
  id?: string
  name: string
  description: string
  introduction?: string
  category: string
  size: string
  sizes: string[]
  source: string
  version?: string
  author?: string
  extensionOnly: boolean
  openSource: boolean
  /** AI 桥接写入的草稿标记；只在本地保存。 */
  aiManaged?: boolean
}

const ACTIONS = new Set([
  'list', 'detail', 'mine', 'save', 'publish', 'install', 'uninstall',
  'visibility', 'delete', 'cancelAudit', 'applyPublish', 'applyUnpublish',
])
const CATEGORIES = new Set(['效率', '生活', '资讯', '工具', '开发', '娱乐'])
const SIZE = /^\d{1,2}x\d{1,2}$/
const KEY = /^[A-Za-z0-9_-]{1,40}$/
const VERSION = /^\d{1,3}(?:\.\d{1,3}){0,2}$/
const DRAFT_KEY = 'pluginDrafts'
/** 本机草稿总量足以容纳 20 MB 组件包及其工作副本。 */
const DRAFT_BYTES = 64 * 1024 * 1024

/** 只接受有界文本；超长或类型错误直接拒绝，不做静默截断。 */
function text(value: unknown, max: number, required = false): string {
  if (typeof value !== 'string') throw Error('插件字段格式无效')
  const result = value.trim()
  if (required && !result) throw Error('插件名称、简介和代码不能为空')
  if (result.length > max) throw Error('插件字段超过长度限制')
  return result
}

/** 源码保留原始空白与末尾换行；限制的是组件包总大小（源码与内置资源合计 20 MB），不按字符数截断。 */
function source(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw Error('插件代码不能为空')
  assertComponentPackageSize(value)
  return value
}

/** 源码头部声明 @background 时视为支持后台常驻；解析失败按不支持处理。 */
function supportsBackground(sourceText: string): boolean {
  try {
    return scriptMetadata(sourceText).background === true
  } catch {
    return false
  }
}

/** 声明支持尺寸：数组或逗号/空格字符串都接受，统一为行x列并去重。 */
function sizesOf(value: unknown): string[] {
  if (Array.isArray(value)) return scriptSizes(value.filter((item) => typeof item === 'string').join(' '))
  return typeof value === 'string' ? scriptSizes(value) : []
}

/** 服务端或本机记录统一白名单化，避免异常字段进入界面。 */
/** 版本记录中的可选时间/原因允许为 null，空值按空串处理，不能让一条记录毁掉整份作者组件列表。 */
function optionalText(value: unknown, max: number): string {
  return value === null || value === undefined ? '' : text(value, max)
}

/** 规范化服务端版本记录；缺少有效版本的条目直接丢弃，不编造历史。 */
function versionRecords(value: unknown[]): PluginVersionRecord[] {
  const out: PluginVersionRecord[] = []
  for (const item of value.slice(0, 100)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const row = item as Record<string, unknown>
    if (typeof row.version !== 'string') continue
    const version = text(row.version, 20)
    if (!VERSION.test(version)) continue
    const reviewStatus = [0, 1, 2].includes(row.reviewStatus as number) ? (row.reviewStatus as 0 | 1 | 2) : 0
    out.push({
      version,
      modifiedAt: optionalText(row.modifiedAt, 40),
      published: row.published === true,
      publishedAt: optionalText(row.publishedAt, 40),
      reviewStatus,
      reviewTime: optionalText(row.reviewTime, 40),
      reviewReason: reviewStatus === 2 ? optionalText(row.reviewReason, 500) : '',
    })
  }
  return out
}

function normalize(value: unknown): PluginView {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('插件数据无效')
  const row = value as Record<string, unknown>
  const id = text(row.id, 40, true)
  if (!KEY.test(id)) throw Error('插件标识无效')
  const sourceText = row.source === undefined ? undefined : source(row.source)
  const updatedAt = typeof row.updatedAt === 'string' && row.updatedAt.length <= 40 ? row.updatedAt : ''
  // 新接口状态优先，旧接口按 published 兼容；本机草稿从未真正上架。
  const status = (
    row.local === true ? 0 : [0, 1, 2, 3, 4, 5].includes(row.status as number) ? row.status : row.published === true ? 1 : 0
  ) as PluginView['status']
  const version = text(row.version, 20) || '1.0.0'
  const liveVersion = typeof row.liveVersion === 'string' && VERSION.test(row.liveVersion.trim()) ? row.liveVersion.trim() : version
  const packageSha256 = typeof row.packageSha256 === 'string' && /^[a-f0-9]{64}$/.test(row.packageSha256) ? row.packageSha256 : ''
  const versions = Array.isArray(row.versions) ? versionRecords(row.versions) : undefined
  return {
    ...(versions && versions.length ? { versions } : {}),
    ...(row.local === true && typeof row.pluginId === 'string' && KEY.test(row.pluginId) ? { pluginId: row.pluginId } : {}),
    ...(row.privateDraft === true ? { privateDraft: true } : {}),
    ...(row.aiManaged === true ? { aiManaged: true } : {}),
    ...(row.local === true && typeof row.submitted === 'boolean' ? { submitted: row.submitted } : {}),
    id,
    name: text(row.name, 60, true),
    description: text(row.description, 500),
    ...(row.introduction == null ? {} : { introduction: serializeIntroduction(parseIntroduction(row.introduction)) }),
    category: text(row.category, 20) || '工具',
    author: text(row.author, 40) || '匿名作者',
    version,
    liveVersion,
    size: typeof row.size === 'string' && SIZE.test(row.size) ? row.size : '1x1',
    sizes: sizesOf(row.sizes).length ? sizesOf(row.sizes) : sizesOf(scriptHeaderFields(sourceText || '')?.sizes || ''),
    installs: Number.isFinite(Number(row.installs)) ? Math.max(0, Math.trunc(Number(row.installs))) : 0,
    rating: Number.isFinite(Number(row.rating)) ? Math.min(5, Math.max(0, Number(row.rating))) : 0,
    published: status === 1 || status === 4,
    listed: row.listed === true || status === 1 || status === 4,
    shareable: row.shareable === true || status === 1 || status === 4 || status === 5,
    status,
    reviewReason: status === 3 && typeof row.reviewReason === 'string' ? row.reviewReason.slice(0, 500) : '',
    updatedAt,
    // 服务端字段优先；源码可用时按匹配规则兜底，兼容尚未补字段的历史记录。
    extensionOnly: row.extensionOnly === true || (sourceText !== undefined && readPageRules(sourceText).extensionOnly),
    background: row.background === true || (sourceText !== undefined && supportsBackground(sourceText)),
    openSource: row.openSource !== false,
    hasPackage: row.hasPackage === true || Number(row.packageSize) > 0,
    packageSize: Number.isFinite(Number(row.packageSize)) ? Math.max(0, Math.trunc(Number(row.packageSize))) : 0,
    packageSha256,
    official: isOfficialCloudPluginId(id) ? id : '',
    ...(sourceText === undefined ? {} : { source: sourceText }),
    ...(row.local === true ? { local: true } : {}),
  }
}

/** 兼容服务端返回数组或单条记录，其他结构一律视为无效。 */
function listOf(value: unknown): PluginView[] {
  if (!value || typeof value !== 'object' || !Array.isArray((value as { list?: unknown }).list)) throw Error('插件列表响应无效')
  return (value as { list: unknown[] }).list.map(normalize)
}

/** 保存 / 发布前统一校验，和创建编辑器同一套限制。 */
function input(value: Record<string, unknown>): PluginInput {
  const sourceText = source(value.source)
  if (!sourceText.replace(/\r\n/g, '\n').startsWith('// ==UserScript==') || !sourceText.includes('\n// ==/UserScript=='))
    throw Error('插件代码必须包含完整 UserScript 头部')
  // 匹配规则在这里统一校验，非法规则不能进入草稿或提交审核。
  const pageRules = validatePageRules(sourceText)
  const name = text(value.name, 60, true)
  const description = text(value.description, 500, true)
  const category = text(value.category, 20) || '工具'
  if (!CATEGORIES.has(category)) throw Error('插件分类无效')
  const size = text(value.size, 10) || '1x1'
  if (!SIZE.test(size)) throw Error('插件推荐尺寸无效')
  const declaredSizes = Array.isArray(value.sizes) && value.sizes.length ? value.sizes : scriptHeaderFields(sourceText)?.sizes || ''
  const sizes = sizesOf(declaredSizes)
  const id = value.id === undefined || value.id === null || value.id === '' ? undefined : text(value.id, 40, true)
  if (id !== undefined && !KEY.test(id)) throw Error('插件标识无效')
  const version = text(value.version ?? '', 20)
  if (version && !VERSION.test(version)) throw Error('插件版本号无效')
  const author = text(value.author ?? '', 40)
  return {
    ...(id === undefined ? {} : { id }),
    name,
    description,
    ...(value.introduction == null ? {} : { introduction: serializeIntroduction(parseIntroduction(value.introduction)) }),
    category,
    size,
    sizes,
    source: sourceText,
    version,
    author,
    extensionOnly: pageRules.extensionOnly,
    // 开源状态只是可见性开关，不进入审核；新建缺省闭源，仅显式 openSource:true 开放源码，存量读取兼容在 normalize 中保留。
    openSource: value.openSource === true,
    ...(value.aiManaged === true ? { aiManaged: true } : {}),
  }
}

/** 当前会话；未登录或本地网页环境返回 null。 */
async function session(): Promise<Session | null> {
  try {
    const value = await readStore<Session | null>('session')
    return value && typeof value.token === 'string' && value.profile ? value : null
  } catch {
    return null
  }
}

/** 本机草稿：未登录或后端不可用时保存，仍可在本机浏览、发布与详情查看。 */
async function drafts(): Promise<PluginView[]> {
  const value = await readStore<unknown>(DRAFT_KEY)
  if (!Array.isArray(value)) return []
  const list = value.flatMap((row) => {
    try {
      return [normalize({ ...(row as Record<string, unknown>), local: true })]
    } catch {
      return []
    }
  })
  // 本机草稿的 zip 存在 IndexedDB，记录本身不重复保存包体。
  return Promise.all(
    list.map(async (item) => ({
      ...item,
      hasPackage: item.hasPackage || (await hasPluginPackage(item.id).catch(() => false)),
    })),
  )
}

/** 草稿总量按 UTF-8 字节限制，避免撑满浏览器存储。 */
function draftBytes(list: PluginView[]): number {
  return new TextEncoder().encode(JSON.stringify(list)).length
}

/** 本机回退只能保存未发布副本，审核与版本递增必须由服务端完成。 */
async function saveLocal(params: PluginInput, author: string, expected?: { source: unknown; updatedAt: unknown }): Promise<PluginView> {
  return withStoreLock(async () => {
    const list = await drafts()
    // 远端插件在本机没有草稿时落地为本地副本，网络恢复后仍可继续编辑。
    const row = params.id ? list.find((item) => item.id === params.id || item.pluginId === params.id) : undefined
    if (expected && (!row || row.source !== expected.source || row.updatedAt !== expected.updatedAt))
      throw Error('草稿已在准备提交期间更新，已保留新编辑，请重新读取后提交')
    const base = row ?? {
      id: 'local-' + crypto.randomUUID().replace(/-/g, '').slice(0, 16),
      name: '',
      description: '',
      category: '',
      author,
      version: params.version || '1.0.0',
      liveVersion: params.version || '1.0.0',
      packageSha256: '',
      size: '1x1',
      sizes: [],
      installs: 0,
      rating: 0,
      published: false,
      updatedAt: '',
      source: '',
      local: true,
      extensionOnly: false,
      background: false,
      openSource: false,
      hasPackage: false,
      packageSize: 0,
      official: '',
    }
    const next: PluginView = {
      ...base,
      ...(params.id && !params.id.startsWith('local-') ? { pluginId: params.id } : {}),
      name: params.name,
      description: params.description,
      ...(params.introduction === undefined ? {} : { introduction: params.introduction }),
      category: params.category,
      size: params.size,
      sizes: params.sizes,
      source: params.source,
      author: row?.author || author,
      version: params.version || base.version,
      liveVersion: params.version || base.version,
      published: false,
      status: 0,
      submitted: false,
      reviewReason: '',
      updatedAt: new Date().toISOString(),
      local: true,
      extensionOnly: params.extensionOnly,
      background: supportsBackground(params.source),
      openSource: params.openSource,
      hasPackage: row?.hasPackage === true,
      packageSize: row?.packageSize || 0,
      packageSha256: row?.packageSha256 || '',
      // 一旦由 AI 桥接写入，后续普通保存也保留标记，避免再次要求本机备份目录。
      ...(row?.aiManaged === true || params.aiManaged === true ? { aiManaged: true } : {}),
    }
    const merged = row ? list.map((item) => (item.id === row!.id ? next : item)) : [next, ...list]
    if (draftBytes(merged) > DRAFT_BYTES) throw Error('本机草稿占用空间过大，请先发布或清理旧草稿')
    await writeStore(DRAFT_KEY, merged)
    return next
  })
}

/** 合并远端与本机记录，按 id 去重；本机同名草稿不覆盖市场记录。 */
function merge(remote: PluginView[], local: PluginView[], publishedOnly: boolean): PluginView[] {
  const seen = new Set(remote.map((item) => item.id))
  const extra = local.filter((item) => !seen.has(item.id) && (!publishedOnly || item.published))
  return [...remote, ...extra]
}

/** 排序口径与后端一致：最热按安装量，最新按更新时间，高分按评分。 */
function sortList(list: PluginView[], sort: string): PluginView[] {
  const next = [...list]
  if (sort === 'new') next.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
  else if (sort === 'rating') next.sort((a, b) => b.rating - a.rating || b.installs - a.installs)
  else next.sort((a, b) => b.installs - a.installs || String(b.updatedAt).localeCompare(String(a.updatedAt)))
  return next
}

/** 远端失败时保留本机可用性；4xx 业务错误必须原样提示。 */
function remoteFailure(reason: unknown): boolean {
  return !(reason instanceof ApiError && reason.status >= 400 && reason.status < 500)
}

/** 插件商城服务入口：动作白名单，所有参数在宿主侧再次校验。 */
export async function pluginService(message: { params?: Record<string, unknown> }): Promise<unknown> {
  const params = message.params ?? {}
  const action = params.action
  if (typeof action !== 'string' || !ACTIONS.has(action)) throw Error('不支持的插件操作')
  const current = await session()
  const token = current?.token

  if (action === 'list') {
    const category = typeof params.category === 'string' ? params.category.slice(0, 20) : ''
    const keyword = typeof params.keyword === 'string' ? params.keyword.slice(0, 40) : ''
    const sort = typeof params.sort === 'string' ? params.sort.slice(0, 10) : 'hot'
    const local = await drafts()
    try {
      const value = await api<unknown>('/xtab/plugin/list', undefined, undefined, {
        ...(category && category !== '全部' ? { category } : {}),
        ...(keyword ? { keyword } : {}),
        sort,
      })
      return { list: sortList(merge(listOf(value), local, true), sort) }
    } catch (reason) {
      if (!remoteFailure(reason)) throw reason
      return {
        list: sortList(
          local.filter((item) => item.published),
          sort,
        ),
      }
    }
  }

  if (action === 'detail') {
    const id = text(params.id, 40, true)
    if (!KEY.test(id)) throw Error('插件标识无效')
    // 本机草稿无公开记录，直接读取本机，避免先产生一次无意义的 404。
    const local = (await drafts()).find((item) => item.id === id)
    if (id.startsWith('local-') && local) return { plugin: local }
    try {
      // 公开快照与作者未发布记录使用各自支持的接口。
      return { plugin: normalize(await readCloudPluginDetail(id, token)) }
    } catch (reason) {
      if (local) return { plugin: local }
      throw reason
    }
  }

  if (action === 'mine') {
    const local = await drafts()
    if (!token) return { list: local }
    try {
      const value = await api<unknown>('/xtab/plugin/mine', token, undefined, undefined, { timeout: 30000 })
      const remote = listOf(value)
      const seen = new Set(remote.map((item) => item.id))
      return { list: [...remote, ...local.filter((item) => !seen.has(item.id))] }
    } catch (reason) {
      if (!remoteFailure(reason)) throw reason
      return { list: local }
    }
  }

  if (action === 'save' || action === 'publish') {
    const publish = action === 'publish'
    const body = input(params)
    const author = current?.profile?.nickname?.slice(0, 40) || '我'
    // 未提交审核的草稿只保存在本机；新建或编辑本机草稿都不访问云端。
    if (!publish) return { plugin: await saveLocal(body, author) }
    const expected =
      params.expectedDraft && typeof params.expectedDraft === 'object'
        ? (params.expectedDraft as { source: unknown; updatedAt: unknown })
        : undefined
    if (!token) return { plugin: await saveLocal(body, author, expected) }
    const existing = body.id ? (await drafts()).find((item) => item.id === body.id) : undefined
    // 显式提交的新源码也属于工作副本；网络请求开始前保存，回执不得恢复旧稿。
    const local = existing || expected ? await saveLocal(body, author, expected) : undefined
    try {
      const submission = {
        // 本机草稿在服务端尚无记录，不能把 local-* 标识当作远端更新请求。
        ...(local?.pluginId ? { id: local.pluginId } : body.id && !local ? { id: body.id } : {}),
        name: body.name,
        description: body.description,
        ...(body.introduction === undefined ? {} : { introduction: body.introduction }),
        category: body.category,
        size: body.size,
        sizes: body.sizes,
        source: body.source,
        author,
        // 服务端据此让网页版拦截安装，审核后台仍可覆盖。
        extensionOnly: body.extensionOnly,
        openSource: body.openSource,
        ...(body.version ? { version: body.version } : {}),
      }
      // 元信息与资源包一次送审，不能先进入审核再修改运行包。
      let value: unknown
      if (params.packageFile instanceof Blob) {
        const form = new FormData()
        form.append('params', new Blob([JSON.stringify(submission)], { type: 'application/json' }))
        form.append('file', params.packageFile, 'plugin.zip')
        value = await apiForm<unknown>('/xtab/plugin/publish', token, form, { timeout: 60000 })
      } else value = await api<unknown>('/xtab/plugin/publish', token, submission, undefined, { timeout: 60000 })
      const plugin = normalize(value)
      // 送审只关联作品，不删除作者工作副本；后续可继续编辑并再次提交。
      if (local)
        await withStoreLock(async () => {
          const currentDrafts = await drafts()
          await writeStore(
            DRAFT_KEY,
            // 在途的新编辑保留源码和版本，只补本次确认的云端关联。
            currentDrafts.map((item) =>
              item.id !== local.id
                ? item
                : {
                    ...item,
                    pluginId: plugin.id,
                    ...(JSON.stringify(item) === JSON.stringify(local) ? { version: plugin.version, submitted: true } : {}),
                  },
            ),
          )
        }).catch(() => undefined)
      return { plugin, ...(local ? { previousLocalId: local.id } : {}) }
    } catch (reason) {
      if (!remoteFailure(reason)) throw reason
      if (local) return { plugin: (await drafts()).find((item) => item.id === local.id) || local }
      return { plugin: await saveLocal(body, author) }
    }
  }

  const id = text(params.id, 40, true)
  if (!KEY.test(id)) throw Error('插件标识无效')
  if (action === 'visibility') {
    if (typeof params.openSource !== 'boolean') throw Error('请选择开源状态')
    const openSource = params.openSource
    if (!token) {
      // 本机草稿直接改记录；找不到草稿时返回请求值，由调用方保留表单状态。
      const value = await withStoreLock(async () => {
        const list = await drafts()
        const row = list.find((item) => item.id === id)
        if (!row) return null
        const next = list.map((item) => (item.id === id ? { ...item, openSource } : item))
        await writeStore(DRAFT_KEY, next)
        return { ...row, openSource }
      })
      return { plugin: value || { id, openSource } }
    }
    try {
      return { plugin: normalize(await api<unknown>('/xtab/plugin/visibility', token, { id, openSource }, undefined, { timeout: 20000 })) }
    } catch (reason) {
      if (!remoteFailure(reason)) throw reason
      const value = await drafts().then((list) => list.find((item) => item.id === id))
      return { plugin: value ? { ...value, openSource } : { id, openSource } }
    }
  }
  // 删除组件：本机草稿只清理本地；服务端记录成功后同步清理草稿与包。
  if (action === 'delete') {
    const local = (await drafts()).find((item) => item.id === id)
    // local-* 草稿从未提交到服务端，已登录时也不能误走远端删除。
    if (!token || (local && id.startsWith('local-'))) {
      if (!local) throw Error('组件不存在或已删除')
      await withStoreLock(async () => {
        await writeStore(
          DRAFT_KEY,
          (await drafts()).filter((item) => item.id !== id),
        )
      })
      await deletePluginPackage(id).catch(() => undefined)
      return { id }
    }
    try {
      await api<unknown>('/xtab/plugin/delete', token, { id }, undefined, { timeout: 20000 })
      await withStoreLock(async () => {
        await writeStore(
          DRAFT_KEY,
          (await drafts()).filter((item) => item.id !== id),
        )
      }).catch(() => undefined)
      await deletePluginPackage(id).catch(() => undefined)
      return { id }
    } catch (reason) {
      if (remoteFailure(reason)) throw Error('删除失败，请检查网络后重试')
      throw reason
    }
  }
  // 取消审核：服务端回执为准，本机草稿同步回到未发布；网络失败保留原审核状态。
  if (action === 'cancelAudit') {
    if (!token) {
      const local = (await drafts()).find((item) => item.id === id)
      if (!local) throw Error('组件不存在')
      return { plugin: local }
    }
    try {
      const value = await api<unknown>('/xtab/plugin/cancel-audit', token, { id }, undefined, { timeout: 20000 })
      // 首次提交撤回后不保留云端草稿，调用方已经先保存本机副本。
      if ((value as { removed?: boolean })?.removed === true) return { id, removed: true }
      const plugin = normalize(value)
      await withStoreLock(async () => {
        const list = await drafts()
        if (list.some((item) => item.id === id))
          await writeStore(
            DRAFT_KEY,
            list.map((item) =>
              item.id === id
                ? { ...item, status: plugin.status, published: plugin.published, reviewReason: '' }
                : item,
            ),
          )
      }).catch(() => undefined)
      return { plugin }
    } catch (reason) {
      if (remoteFailure(reason)) throw Error('取消审核失败，请检查网络后重试')
      throw reason
    }
  }
  // 作者上架：已审核通过但未上架的组件直接展示到商城，失败保留原待上架状态。
  if (action === 'applyPublish') {
    if (!token) throw Error('请登录后再上架')
    try {
      return { plugin: normalize(await api<unknown>('/xtab/plugin/apply-publish', token, { id }, undefined, { timeout: 20000 })) }
    } catch (reason) {
      if (remoteFailure(reason)) throw Error('上架失败，请检查网络后重试')
      throw reason
    }
  }
  // 作者申请下架：服务端回执为准，失败保留原已发布状态。
  if (action === 'applyUnpublish') {
    if (!token) throw Error('请登录后再申请下架')
    try {
      return { plugin: normalize(await api<unknown>('/xtab/plugin/apply-unpublish', token, { id }, undefined, { timeout: 20000 })) }
    } catch (reason) {
      if (remoteFailure(reason)) throw Error('申请下架失败，请检查网络后重试')
      throw reason
    }
  }
  if (!token) return { id, installs: 0 }
  try {
    return await api<unknown>(action === 'install' ? '/xtab/plugin/install' : '/xtab/plugin/uninstall', token, { id }, undefined, {
      timeout: 15000,
    })
  } catch {
    // 安装量只用于展示，网络失败不能阻断桌面安装/卸载。
    return { id, installs: 0 }
  }
}
