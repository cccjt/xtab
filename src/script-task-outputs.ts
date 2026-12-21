/** 仅受信 offscreen 宿主可调用；状态查询限当前实例创建的下载，不能读取浏览器下载历史。 */
export function createTaskFileOutputs(api: Pick<typeof chrome.downloads, 'download' | 'search'>, extensionURL: string) {
  const owners = new Map<number, string>()
  return {
    async start(itemId: string, url: unknown, filename: unknown) {
      if (typeof url !== 'string' || !url.startsWith('blob:' + extensionURL) || url.length > 512) throw Error('下载地址无效')
      if (typeof filename !== 'string' || !filename.trim() || filename.length > 240 || /[\\/:*?"<>|\x00-\x1f]/.test(filename) || filename === '.' || filename === '..') throw Error('下载文件名无效')
      const id = await api.download({ url, filename, saveAs: false, conflictAction: 'uniquify' })
      owners.set(id, itemId)
      return id
    },
    async status(itemId: string, id: unknown) {
      if (typeof id !== 'number' || owners.get(id) !== itemId) throw Error('下载任务不属于当前组件')
      const [item] = await api.search({ id })
      if (!item || item.state !== 'in_progress') owners.delete(id)
      return { state: item?.state || 'interrupted', error: item?.error || '', bytesReceived: item?.bytesReceived || 0, totalBytes: item?.totalBytes || 0 }
    },
  }
}
