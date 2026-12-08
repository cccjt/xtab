import { api, type Session } from './auth'
import { readStore } from './storage'

/** 仅接收固定只读监控路由，不提供参考站的会话及 Grafana 代理。 */
export function isNativeMonitorPath(path: unknown): path is string {
  return typeof path === 'string' && /^\/api\/monitor\/(?:status|summary)(?:\?target=node-[0-7])?$/.test(path)
}
const percent = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : null)
/** 自有服务器数据只输出参考卡片必需字段，不转发地址、凭据或运维配置。 */
export async function nativeMonitorService(path: unknown, key: string): Promise<unknown> {
  if (!isNativeMonitorPath(path)) throw Error('不支持此监控操作')
  const route = new URL(path, 'https://internal.invalid'),
    session = await readStore<Session | null>('session')
  if (session && key !== 'user:' + session.profile.userId) throw Error('账号已切换，请重新打开组件')
  if (route.pathname.endsWith('/status')) return { enabled: true, authenticated: !!session, grafanaAvailable: false }
  if (!session) throw Error('登录账号后查看服务器监控')
  const rows = await api<unknown>('/app/server/nodes', session.token)
  const current = await readStore<Session | null>('session')
  if (current?.token !== session.token || current?.profile.userId !== session.profile.userId) throw Error('账号已切换，已丢弃旧监控结果')
  if (!Array.isArray(rows)) throw Error('监控服务返回格式无效')
  const nodes = rows.slice(0, 8).map((value, index) => {
    const row = value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
    return {
      id: 'node-' + index,
      name: String(row.name ?? '服务器').slice(0, 80) || '服务器',
      online: row.online === true,
      cpu: percent(row.lastCpu),
      memory: percent(row.lastMem),
      disk: percent(row.lastDisk),
      reportedAt: typeof row.lastReportAt === 'string' ? row.lastReportAt : '',
    }
  })
  const selected = route.searchParams.get('target'),
    node = selected ? nodes.find((row) => row.id === selected) : nodes[0]
  if (selected && !node) throw Error('监控节点已更新，请刷新组件')
  const target = node ? { id: node.id, name: node.name, online: node.online } : { id: 'no-target', name: '尚未配置服务器', online: false }
  // 现有接口仅提供利用率；缺少的字节、吞吐量、负载及历史值明确返回 null/空数组。
  const reported = node?.reportedAt ?? '',
    time = Date.parse(reported.includes('T') ? reported : reported.replace(' ', 'T') + '+08:00')
  return {
    status: node ? (node.online ? 'partial' : 'stale') : 'unavailable',
    message: node ? '当前提供 CPU、内存和磁盘利用率；历史及吞吐量尚未提供' : '请先在自有服务配置监控节点',
    updatedAt: Number.isFinite(time) ? new Date(time).toISOString() : new Date().toISOString(),
    targets: nodes.length ? nodes.map(({ id, name }) => ({ id, name })) : [{ id: target.id, name: target.name }],
    target,
    cpu: { usage: node?.cpu ?? null, cores: null },
    memory: { usage: node?.memory ?? null, usedBytes: null, totalBytes: null },
    disk: { usage: node?.disk ?? null, usedBytes: null, totalBytes: null, readBytesPerSecond: null, writeBytesPerSecond: null },
    network: { receiveBytesPerSecond: null, transmitBytesPerSecond: null },
    load: { one: null, five: null, fifteen: null },
    uptimeSeconds: null,
    history: [],
    grafanaUrl: null,
  }
}
