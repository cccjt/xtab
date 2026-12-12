import { referencePath } from './reference-path.mjs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { assetGroup } from './asset-externalization.mjs'

// 外置资源在扩展内没有本地文件，引用处统一改为查询本机资源库；
// 网页版解析器原样返回路径，因此同一份代码两端都能运行。
const STORE_HELPER = 'const __xtabAsset=p=>window.__XTAB_ASSET_URL__?window.__XTAB_ASSET_URL__(p):p;'

/** 收集 原版离线目录中需要外置的大图路径，供生成补丁与打包排除共用。 */
export async function externalOfflinePaths(root = referencePath('public/xtab/offline')) {
  const result = []
  for (const name of (await fs.readdir(root)).sort()) {
    const file = path.join(root, name)
    const stat = await fs.stat(file)
    if (stat.isFile() && assetGroup('xtab/offline/' + name, stat.size) === 'xtab-offline') result.push('/xtab/offline/' + name)
  }
  return result
}

/** 月相贴图与恐龙卡片改为资源库解析；缺少解析器时保持原地址。 */
export async function patchBuiltinWidgets(file) {
  let text = await fs.readFile(file, 'utf8')
  const dino = 'var rE=`/builtin/assets/dino-card-Bpz1Pt1b.png`;'
  const dinoPatched =
    'var rE=window.__XTAB_ASSET_URL__?.(`/builtin/assets/dino-card-Bpz1Pt1b.png`)||`/builtin/assets/dino-card-Bpz1Pt1b.png`;'
  const moon = 'r.src=Ln(`/builtin/calendar/${e}`)'
  const moonLegacy =
    'r.src=Ln(`/builtin/calendar/${e}`),(window.__XTAB_ASSET_URL_ASYNC__?.(r.src)||Promise.resolve()).then(u=>{u&&u!==r.src&&(r.src=u)}).catch(()=>{})'
  // 先解析再赋 src：扩展包内已没有该文件，提前赋原地址会先触发 404 的 onerror。
  const moonPatched =
    '(()=>{const p=Ln(`/builtin/calendar/${e}`);(window.__XTAB_ASSET_URL_ASYNC__?.(p)||Promise.resolve(p)).then(u=>{r.src=u||p}).catch(()=>{r.src=p})})()'
  if (!text.includes(dinoPatched)) {
    if (!text.includes(dino)) throw Error('内置组件版本不匹配：缺少恐龙图片常量 ' + file)
    text = text.replace(dino, dinoPatched)
  }
  if (!text.includes(moonPatched)) {
    if (text.includes(moonLegacy)) text = text.replace(moonLegacy, moonPatched)
    else if (text.includes(moon)) text = text.replace(moon, moonPatched)
    else throw Error('内置组件版本不匹配：缺少月相加载入口 ' + file)
  }
  await fs.writeFile(file, text)
  return { dino: text.includes(dinoPatched), moon: text.includes(moonPatched) }
}

/** 把普通字符串引用包成解析调用；CSS url() 需要保留外层字符串。 */
function wrapReference(text, assetPath) {
  const plain = JSON.stringify(assetPath)
  const wrapped = '__xtabAsset(' + plain + ')'
  if (text.includes(wrapped)) return { text, changed: false }
  const urlForm = '"url(' + assetPath + ')"'
  if (text.includes(urlForm)) {
    return { text: text.split(urlForm).join('"url("+__xtabAsset(' + plain + ')+")"'), changed: true }
  }
  if (!text.includes(plain)) return { text, changed: false }
  return { text: text.split(plain).join(wrapped), changed: true }
}

/** 扫描 原版分块，把外置大图的引用改为资源库解析。 */
export async function patchXtabChunks(xtabDir, paths) {
  const chunks = path.join(xtabDir, 'chunks')
  let patched = 0
  for (const name of (await fs.readdir(chunks)).sort()) {
    if (!name.endsWith('.js')) continue
    const file = path.join(chunks, name)
    let text = await fs.readFile(file, 'utf8')
    let changed = false
    for (const assetPath of paths) {
      const result = wrapReference(text, assetPath)
      if (result.changed) {
        text = result.text
        changed = true
        patched++
      }
    }
    if (!changed) continue
    if (!text.startsWith(STORE_HELPER)) text = STORE_HELPER + text
    await fs.writeFile(file, text)
  }
  return patched
}

/** 对已提交的 public 交付目录应用全部资源解析补丁，重复执行保持幂等。 */
export async function patchAssetExternalization({
  builtinDir = referencePath('public/builtin'),
  xtabDir = referencePath('public/xtab'),
} = {}) {
  const widgets = path.join(builtinDir, 'assets/widgets-board-DoOa9tEK.js')
  const paths = await externalOfflinePaths(path.join(xtabDir, 'offline'))
  const builtin = await patchBuiltinWidgets(widgets)
  const store = await patchXtabChunks(xtabDir, paths)
  return { ...builtin, store, paths: paths.length }
}
