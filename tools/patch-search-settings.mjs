import { referencePath } from './reference-path.mjs'
import fs from 'node:fs/promises'
import path from 'node:path'

/**
 * 移除搜索设置里的翻译与全局页签搜索分组，并去掉搜索栏的翻译入口。
 * 这两个在线能力在自建后端下都没有可用接口：翻译依赖原版 /translate/*，
 * 全站覆盖搜索已在 overlay 适配层停用；保留设置只会让用户误以为可以开启。
 */
export async function patchSearchSettings(target = referencePath('public/xtab')) {
  const settings = path.join(target, 'chunks/search-CVdFS_gd.js')
  let code = await fs.readFile(settings, 'utf8')
  // 搜索设置只保留“显示搜索栏/尺寸/搜索历史”，移除关闭翻译、全局页签搜索与默认翻译。
  const start = code.indexOf(',c(e,{class:"setting-panel lh24 mt10",async:"",title:"关闭翻译"')
  if (start >= 0) {
    const end = code.indexOf('],64)):g("",!0)]))}};export{B as default};', start)
    if (end < 0) throw Error('搜索设置面板结构已变化')
    code = code.slice(0, start) + code.slice(end)
    await fs.writeFile(settings, code)
  }
  // 搜索建议不再展示“翻译：关键词”一行。
  const suggest = path.join(target, 'chunks/SuggestPanel-0YgyQZR7.js')
  let suggestCode = await fs.readFile(suggest, 'utf8')
  const rowStart = suggestCode.indexOf('r(b).showTranslateRow?(e(),a("li",{key:1')
  if (rowStart >= 0) {
    const rowEnd = suggestCode.indexOf('(e(!0),a(f,null,y(r(b).wList', rowStart)
    if (rowEnd < 0) throw Error('搜索建议面板结构已变化')
    suggestCode = suggestCode.slice(0, rowStart) + suggestCode.slice(rowEnd)
    await fs.writeFile(suggest, suggestCode)
  }
  // 搜索行为不再生成翻译行，Alt+Enter 只按普通搜索处理。
  const main = path.join(target, 'chunks/main-Cup55hnY.js')
  let mainCode = await fs.readFile(main, 'utf8'),
    changed = false
  const replacements = [
    [
      'm=S(()=>!n.value.search.translateHide&&!!e.inputKeyword.value),f=S(()=>{let e=v.value.length;return m.value&&e++,e});',
      'f=S(()=>v.value.length);',
    ],
    ['m=S(()=>!1),f=S(()=>v.value.length);', 'f=S(()=>v.value.length);'],
    ['s=S(()=>n.showTranslateRow.value?0:-1),u=S(()=>n.showTranslateRow.value?{translate:0}:{})', 's=S(()=>-1),u=S(()=>({}))'],
    ['rowCount:f,showTranslateRow:m,', 'rowCount:f,'],
    ['如果想开启搜索建议, 在空白处右键-设置-搜索栏-开启全局页签搜索 即可', '搜索联想词暂未接入'],
    [
      'r&&(r.preventDefault(),(null==(_=null==(p=t.value)?void 0:p.search)?void 0:_.translateHide)||!r.altKey||"Enter"!=r.code||s||(s="fanyi")),n.saveSearchHistory(a);const m=a;e.panel.keyIndex!=u.value.translate&&"fanyi"!=s?',
      'r&&r.preventDefault(),n.saveSearchHistory(a);const m=a;!0?',
    ],
  ]
  for (const [from, to] of replacements) {
    if (mainCode.includes(from)) {
      mainCode = mainCode.split(from).join(to)
      changed = true
    }
  }
  // 去掉 !0? 之后永远走不到的翻译分支，连同其中的 /translate 弹窗调用一起移除。
  const branchStart = mainCode.indexOf('!0?c.value&&')
  if (branchStart >= 0) {
    const split = mainCode.indexOf(':function(n){if("link"===e.showSearchType.value){', branchStart)
    const tail = mainCode.indexOf('}(e.inputKeyword.value||m)},onKeydown', branchStart)
    if (split < 0 || tail < 0) throw Error('搜索翻译分支结构已变化')
    const branchEnd = tail + '}(e.inputKeyword.value||m)'.length
    mainCode = mainCode.slice(0, branchStart) + mainCode.slice(branchStart + 3, split) + mainCode.slice(branchEnd)
    changed = true
  }
  // 无论上游是原始包还是已打补丁的产物，最终都必须落到这几个标记上。
  const done =
    mainCode.includes('f=S(()=>v.value.length);') &&
    mainCode.includes('s=S(()=>-1),u=S(()=>({}))') &&
    mainCode.includes('rowCount:f,') &&
    mainCode.includes('r&&r.preventDefault(),n.saveSearchHistory(a);const m=a;c.value&&') &&
    !mainCode.includes('translateHide') &&
    !mainCode.includes('showTranslateRow') &&
    !mainCode.includes('开启全局页签搜索')
  if (!done) throw Error('搜索行为模块结构已变化')
  if (changed) await fs.writeFile(main, mainCode)
  // 搜索引擎图标改为本地资源；缺失时回退到通用图标，避免出现破图。
  const picker = path.join(target, 'chunks/SearchEnginePicker-KGlHNtGr.js')
  let pickerCode = await fs.readFile(picker, 'utf8')
  if (pickerCode.includes('xtab/search/')) {
    pickerCode = pickerCode.split('${y(o)}xtab/search/').join('${y(o)}search/')
    pickerCode = pickerCode.replace(
      'src:y(r)(e).icon||`${y(o)}search/${e.key}.svg`}',
      'src:y(r)(e).icon||`${y(o)}search/${e.key}.svg`,onError:e=>{e.target.onerror=null,e.target.src="/xtab/search/custom.svg"}}',
    )
    pickerCode = pickerCode.replace(
      'src:`${y(o)}search/custom.svg`}',
      'src:`${y(o)}search/custom.svg`,onError:e=>{e.target.onerror=null,e.target.src="/xtab/search/custom.svg"}}',
    )
    await fs.writeFile(picker, pickerCode)
  }
  // 服务端搜索列表接口未接入时也要显示已添加项，支持取消与重新添加。
  const listFile = path.join(target, 'chunks/searchList-BtdDivFn.js')
  let listCode = await fs.readFile(listFile, 'utf8')
  if (!listCode.includes('searchListDefaults')) {
    const initStart = listCode.indexOf('!async function(){let e=await s.get("searchList");')
    if (initStart < 0) throw Error('搜索列表初始化结构已变化')
    const initEnd = listCode.indexOf('}();const I=()=>', initStart)
    if (initEnd < 0) throw Error('搜索列表初始化结束结构已变化')
    const localList =
      'const searchListDefaults=[' +
      '{key:"baidu",title:"百度",href:"https://www.baidu.com/s?wd="},' +
      '{key:"bing",title:"必应",href:"https://www.bing.com/search?q="},' +
      '{key:"360",title:"360搜索",href:"https://www.so.com/s?q="}],' +
      'searchListCurrent=(i.value.searchEngine||[]).filter(e=>e&&e.key&&"custom"!=e.key);' +
      'b.searchList=[...searchListCurrent,...searchListDefaults.filter(e=>!searchListCurrent.some(t=>t.key===e.key))];'
    listCode = listCode.slice(0, initStart) + '(function(){' + localList + '})();' + listCode.slice(initEnd + 4)
    await fs.writeFile(listFile, listCode)
  }
  // 搜索栏的引擎选择同样使用本地清单，避免自建后端下弹窗只剩自定义输入框。
  const barListFile = path.join(target, 'chunks/SearchEngineList-C8zXxUNM.js')
  let barListCode = await fs.readFile(barListFile, 'utf8')
  if (!barListCode.includes('searchListDefaults')) {
    const initStart = barListCode.indexOf('!async function(){const e=await b();')
    if (initStart < 0) throw Error('搜索栏列表初始化结构已变化')
    const initEnd = barListCode.indexOf('}();const I=()=>', initStart)
    if (initEnd < 0) throw Error('搜索栏列表初始化结束结构已变化')
    const localList =
      'const searchListDefaults=[' +
      '{key:"baidu",title:"百度",href:"https://www.baidu.com/s?wd="},' +
      '{key:"bing",title:"必应",href:"https://www.bing.com/search?q="},' +
      '{key:"360",title:"360搜索",href:"https://www.so.com/s?q="}],' +
      'searchListCurrent=(g.value.searchEngine||[]).filter(e=>e&&e.key&&"custom"!=e.key);' +
      'k.searchList=[...searchListCurrent,...searchListDefaults.filter(e=>!searchListCurrent.some(t=>t.key===e.key))];'
    barListCode = barListCode.slice(0, initStart) + '(function(){' + localList + '})();' + barListCode.slice(initEnd + 4)
    await fs.writeFile(barListFile, barListCode)
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve('tools/patch-search-settings.mjs')) await patchSearchSettings()
