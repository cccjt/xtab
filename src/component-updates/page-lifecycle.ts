type Cleanup = () => void | Promise<void>
/** pagehide 暂停，pageshow 恢复；异步初始化与卸载串行，避免 BFCache/快速离开时泄漏。 */
export function bindUpdatePageLifecycle(
  events: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>,
  start: () => Cleanup | Promise<Cleanup>,
): () => Promise<void> {
  let active = true,
    disposed = false
  let cleanup: Cleanup | undefined
  let queue = Promise.resolve()
  /** 以最新页面状态为准，过时的异步启动完成后立即清理。 */
  function reconcile(): Promise<void> {
    queue = queue
      .then(async () => {
        if (disposed || !active) {
          const stop = cleanup
          cleanup = undefined
          await stop?.()
          return
        }
        if (cleanup) return
        const stop = await start()
        if (disposed || !active) await stop()
        else cleanup = stop
      })
      .catch(() => undefined)
    return queue
  }
  const hide = () => {
    active = false
    void reconcile()
  }
  const show = () => {
    active = true
    void reconcile()
  }
  events.addEventListener('pagehide', hide)
  events.addEventListener('pageshow', show)
  void reconcile()
  return async () => {
    disposed = true
    events.removeEventListener('pagehide', hide)
    events.removeEventListener('pageshow', show)
    await reconcile()
  }
}
