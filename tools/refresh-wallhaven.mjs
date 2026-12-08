import fs from 'node:fs/promises'
import path from 'node:path'

/** 刷新 Wallhaven 榜单快照：写入 ycwlsoft-java 的 xtab 资源，供服务端在上游不可达时回落。 */
const target = path.resolve(process.argv[2] || '../ycwlsoft-java/xtab/src/main/resources/xtab/wallhaven.json')
const url = 'https://wallhaven.cc/api/v1/search?categories=111&atleast=1920x1080&purity=100&page=1&sorting=toplist'
const response = await fetch(url, { credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(20000) })
if (!response.ok) throw Error('Wallhaven 榜单刷新失败：' + response.status)
const body = await response.json()
const items = (Array.isArray(body.data) ? body.data : [])
  .map((item) => ({
    _id: item.id,
    raw: String(item.path || ''),
    thumb: String(item.thumbs?.large || item.thumbs?.original || ''),
    name: String(item.resolution || 'Wallhaven'),
    type: 1,
  }))
  .filter((item) => item.raw.startsWith('https://w.wallhaven.cc/full/') && item.thumb.startsWith('https://th.wallhaven.cc/'))
if (!items.length) throw Error('Wallhaven 榜单没有可用图片')
const snapshot = { status: 'ok', source: 'snapshot', updatedAt: new Date().toISOString(), count: items.length, data: items }
await fs.mkdir(path.dirname(target), { recursive: true })
await fs.writeFile(target, JSON.stringify(snapshot, null, 2) + '\n')
console.log('Wallhaven 快照已更新：' + items.length + ' 张 → ' + target)
