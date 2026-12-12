import { version as ownVersion } from '../../package.json'
// 官网更新检查：设置页打开时按需请求，6 小时内存缓存并合并并发请求。
const UPDATE_URL = 'https://www.ycwlsoft.com/api/xtab/latest-version'
const PRODUCT_PAGE = 'https://www.ycwlsoft.com/products/xtab'
const CACHE_MS = 6 * 60 * 60 * 1000
const TIMEOUT_MS = 5000

let cached = null
let cachedAt = 0
let pending = null

/** 比较三段式版本号，避免字符串比较在 1.1.9 与 1.1.16 之间判断错误。 */
function compareVersion(a, b) {
  const left = String(a).split('.').map(Number)
  const right = String(b).split('.').map(Number)
  for (let i = 0; i < 3; i += 1) {
    const diff = (left[i] || 0) - (right[i] || 0)
    if (diff) return diff
  }
  return 0
}

/** 读取当前扩展/网页版本；网页版由 bridge 模拟 chrome.runtime.getManifest。 */
function currentVersion() {
  try {
    return String(globalThis.chrome?.runtime?.getManifest?.().version || ownVersion)
  } catch {
    return ownVersion
  }
}

/** 请求官网最新版本；网络或格式异常统一抛出，由调用方降级为“暂时无法检查”。 */
async function requestLatest() {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const response = await fetch(UPDATE_URL, {
      cache: 'no-store',
      credentials: 'omit',
      signal: controller.signal,
    })
    if (!response.ok) throw Error('HTTP ' + response.status)
    const data = await response.json()
    const version = String(data?.version || '')
    if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('版本格式无效')
    return version
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 对外唯一入口：返回 {current, version, updateAvailable, page, failed}。
 * 失败结果不写缓存，下次打开设置页会重新尝试；成功结果缓存 6 小时。
 */
export async function checkExtensionUpdate() {
  const current = currentVersion()
  if (!/^\d+\.\d+\.\d+$/.test(current)) {
    return { current, version: current, updateAvailable: false, page: PRODUCT_PAGE, failed: true }
  }
  if (cached && Date.now() - cachedAt < CACHE_MS) return cached
  if (!pending) {
    pending = requestLatest()
      .then((version) => ({
        current,
        version,
        updateAvailable: compareVersion(version, current) > 0,
        page: PRODUCT_PAGE,
        failed: false,
      }))
      .catch(() => ({
        current,
        version: current,
        updateAvailable: false,
        page: PRODUCT_PAGE,
        failed: true,
      }))
      .then((value) => {
        if (!value.failed) {
          cached = value
          cachedAt = Date.now()
        }
        return value
      })
      .finally(() => {
        pending = null
      })
  }
  return pending
}
