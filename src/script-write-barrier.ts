/** 跨桌面实例追踪已送往可信服务的写入，恢复备份前等待实际持久化结束。 */
export function createScriptWriteBarrier() {
  const pending = new Set<Promise<unknown>>()
  return {
    /** 调用开始时登记，不能等后台完成会话读取或取得存储锁后才登记。 */
    track(task: Promise<unknown>) {
      pending.add(task)
      void task.then(
        () => pending.delete(task),
        () => pending.delete(task),
      )
    },
    /** 旧脚本停止后排空在途写入；失败由原调用报告，不阻止备份恢复。 */
    async drain() {
      while (pending.size) await Promise.allSettled([...pending])
    },
  }
}
