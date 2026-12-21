import { collectInstalledComponents } from './installed-components'
import { comparePluginVersions } from './cloud-plugin-updates'
import { readCachedPluginRuntime, fetchPluginRuntimeDirect } from './plugin-package-service'
import { readStore, writeStore, watchStore } from './storage'
import { reconcileDesktopPagePlugins } from './page-plugins/store'
import { syncRegistrations } from './page-plugins/register'

export const PREPARATION_KEY = 'componentPreparation'
export interface PreparationStatus {
  errors: Array<{ id: string; name: string; message: string }>
  reason: string
}
let task: Promise<PreparationStatus> | undefined
let rerun = false
let retryRequested = false

/** 只比较运行所需字段，偏好和业务数据变化不触发重复下载。 */
async function inventory() {
  const document = await readStore<{ snapshot?: unknown }>('guest')
  const errors: PreparationStatus['errors'] = []
  const components = await collectInstalledComponents(document?.snapshot, (id, name, message) => errors.push({ id, name, message }))
  return { components, errors, signature: JSON.stringify({ components, errors }) }
}

/** 已安装即准备，准备不执行源码；失败保留原数据并由宿主给出可重试的状态。 */
export function prepareInstalledComponents(options: { web?: boolean; retry?: boolean } = {}): Promise<PreparationStatus> {
  retryRequested ||= options.retry === true
  if (task) {
    rerun = true
    return task
  }
  task = (async () => {
    let result: PreparationStatus = { errors: [], reason: '' }
    do {
      rerun = false
      // 准备期间点击重试也必须带到下一轮，不能丢失解除下载冷却的意图。
      const retry = retryRequested
      retryRequested = false
      result = { errors: [], reason: '' }
      try {
        const { components, errors, signature } = await inventory()
        result.errors = errors
        const current = async () => signature === (await inventory()).signature
        const failed = (id: string, name: string, message: string) => {
          if (!result.errors.some((error) => error.id === id && error.message === message)) result.errors.push({ id, name, message })
        }
        // 本地源码先就绪，不让无关组件的网络下载拖住入口；缺源码项仍保留原运行记录。
        if (!options.web) {
          const local = components
            .filter((item) => item.source)
            .map((item) => ({ ...item, active: item.enabled, version: item.version || '1.0.0' }))
          if (
            !(await reconcileDesktopPagePlugins(
              local,
              components.map((item) => item.id),
              current,
              failed,
            ))
          ) {
            rerun = true
            continue
          }
          result.reason = (await syncRegistrations()).reason
        }
        const inputs: Array<{ id: string; name: string; version: string; source: string; active: boolean; instanceIds: string[] }> = []
        for (const component of components) {
          let { source, version } = component
          try {
            if (component.packaged || !source) {
              let runtime = await readCachedPluginRuntime(component.id)
              if (!runtime || (version && comparePluginVersions(runtime.version, version) < 0)) {
                if (component.local) throw Error('本机组件资源缺失，请重新导入原组件包')
                runtime = await fetchPluginRuntimeDirect(component.id, version, component.openSource, '', retry)
              }
              // 包与源码同版时保留实例中的编辑；缺源码或明确新版才采用包内入口。
              if (!source || comparePluginVersions(runtime.version, version) > 0) {
                source = runtime.source
                version = runtime.version
              }
            }
            if (!source) throw Error('组件代码尚未准备好')
          } catch (error) {
            result.errors.push({ id: component.id, name: component.name, message: error instanceof Error ? error.message : '组件准备失败' })
          }
          if (!(await current())) {
            rerun = true
            break
          }
          if (source)
            inputs.push({
              id: component.id,
              name: component.name,
              version: version || '1.0.0',
              source,
              active: component.enabled,
              instanceIds: component.instanceIds,
            })
        }
        if (rerun) continue
        if (!options.web) {
          if (
            !(await reconcileDesktopPagePlugins(
              inputs,
              components.map((item) => item.id),
              current,
              failed,
            ))
          ) {
            rerun = true
            continue
          }
          const registered = await syncRegistrations()
          result.reason = registered.reason
        }
      } catch (error) {
        result.errors.push({ id: '', name: '组件准备', message: error instanceof Error ? error.message : '无法读取组件，请重试' })
      }
      // 状态属于宿主运行信息，不进入配置文档；不变时不制造落盘通知。
      try {
        if (JSON.stringify(await readStore(PREPARATION_KEY)) !== JSON.stringify(result)) await writeStore(PREPARATION_KEY, result)
      } catch {
        /* 存储故障仍通过调用返回值提示，不覆盖原文档。 */
      }
    } while (rerun)
    return result
  })().finally(() => {
    task = undefined
  })
  return task
}

/** 成功落盘后重新核对当前桌面；先监听再恢复，覆盖同步/导入/首次默认数据到达。 */
export function startComponentPreparation(web = false): () => void {
  let last = ''
  let disposed = false
  const run = () => {
    void inventory()
      .then(({ signature }) => {
        if (disposed || signature === last) return
        last = signature
        return prepareInstalledComponents({ web })
      })
      .catch(() => {
        if (!disposed) void prepareInstalledComponents({ web })
      })
  }
  const unwatch = watchStore((key) => {
    if (key === 'guest') run()
  })
  run()
  return () => {
    disposed = true
    unwatch()
  }
}
