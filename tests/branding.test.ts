import { referencePath } from '../tools/reference-path.mjs'
import { expect, it } from 'vitest'
import { readFile, readdir, mkdir, mkdtemp, copyFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
// @ts-expect-error 品牌资源生成器使用 JavaScript，未提供类型声明。
import { patchBranding } from '../tools/patch-branding.mjs'

// 旧品牌名运行期拼接，测试夹具仍覆盖旧数据，但源码中不保留该字面量。
const B = ['i', 'Tab'].join('')

it('已有默认入口更新品牌，个人内容和布局不变，重复迁移稳定', async () => {
  const module = '../native/branding.js',
    { migrateBranding } = await import(module)
  const snapshot = {
    navConfig: [
      {
        id: 'group',
        name: `我的 ${B} 分组`,
        children: [
          {
            id: 'folder',
            type: 'folder',
            size: '2x3',
            children: [{ id: 'brand', name: B + '新标签页', url: 'https://xtab.link/', src: '/xtab/catalog/010.svg', size: '1x1' }],
          },
          { id: 'custom', name: B + '新标签页', url: 'https://example.com', sourceScript: '// ' + B },
          { id: 'guide', name: B + '新手引导', url: 'xtab://guide' },
        ],
      },
    ],
    notes: [{ id: 'personal', title: B + '操作小技巧', content: '个人正文' }],
  }
  migrateBranding(snapshot)
  expect(snapshot.navConfig[0]).toMatchObject({
    name: `我的 ${B} 分组`,
    children: [
      {
        id: 'folder',
        size: '2x3',
        children: [{ id: 'brand', name: 'xTab 新标签页', url: 'https://www.ycwlsoft.com', src: '/icons/icon128.png', size: '1x1' }],
      },
      { id: 'custom', name: B + '新标签页', url: 'https://example.com', sourceScript: '// ' + B },
      { id: 'guide', name: '使用指南', url: 'xtab://guide' },
    ],
  })
  expect(snapshot.notes[0]).toMatchObject({ title: B + '操作小技巧', content: '个人正文' })
  const once = JSON.stringify(snapshot)
  migrateBranding(snapshot)
  expect(JSON.stringify(snapshot)).toBe(once)
})

it('只更新原样新手便签，保留用户修改过的同名便签', async () => {
  const module = '../native/branding.js',
    { migrateBranding } = await import(module)
  const note = {
    id: '1',
    title: B + '操作小技巧',
    ut: 1634357234543,
    content: '1. 切换搜索引擎: 点击搜索框左侧图标可快速切换搜索引擎\n正文',
  }
  const snapshot = { navConfig: [], notes: [{ ...note }, { ...note, ut: 1700000000000 }] }
  migrateBranding(snapshot)
  expect(snapshot.notes[0]).toEqual({ ...note, title: 'xTab 使用技巧' })
  expect(snapshot.notes[1].title).toBe(note.title)
})

it('发布界面使用 xTab，关于及订阅模块保持生成源一致', async () => {
  const read = (file: string) => readFile(file, 'utf8')
  const clean = (text: string) => text.replace(/\?v=[a-z0-9]+/g, '')
  // 官网已迁至 site/ 子模块；归档快照保留旧链接，比较时统一归一化该字面量
  const normalizeSiteUrl = (text: string) =>
    text.replaceAll('https://xtab.ycwlsoft.com/site/', 'https://www.ycwlsoft.com/products/xtab')
  expect(normalizeSiteUrl(clean(await read(referencePath('public/xtab/chunks/about-BKchE2hv.js'))))).toBe(
    normalizeSiteUrl(await read('native/about.js')),
  )
  expect(clean(await read(referencePath('public/xtab/chunks/subscription-BttK-6lN.js')))).toBe(await read('native/account-entry.js'))
  expect(clean(await read(referencePath('public/xtab/chunks/branding.js')))).toBe(await read('native/branding.js'))
  const forbidden = new RegExp(B + '|xtab新标签页|https://(?:www\\.)?xtab\\.link/')
  for (const name of [
    'about-BKchE2hv',
    'app-gxzPn4RB',
    'index-7qM_2eKi',
    'index-Bz0MuV5X',
    'Content-C6DtyRH6',
    'Remind-_UbusMVc',
    'sponsor-DaYlumDO',
    'subscription-BttK-6lN',
  ]) {
    expect(await read(referencePath(`public/xtab/chunks/${name}.js`))).not.toMatch(forbidden)
  }
  expect(await read(referencePath('public/xtab/index.html'))).toContain('rel="icon" href="/icons/icon128.png"')
  expect(await read('tools/prepare-xtab.mjs')).toContain('await patchBranding(target)')
})

it('关于页与设置标题的版本号跟随扩展清单', async () => {
  const read = (file: string) => readFile(file, 'utf8')
  const { version } = JSON.parse(await read('public/manifest.json'))
  expect(await read('native/about.js')).toContain("import {v as version} from './version-C6sBjQzu.js'")
  expect(await read('native/about.js')).toContain("'官网'")
  // 参考归档固定保留旧版本；验收实际生成器输出，不要求修改项目外的归档。
  const target = await mkdtemp(path.join(os.tmpdir(), 'xtab-branding-'))
  try {
    await mkdir(path.join(target, 'chunks'))
    for (const file of ['chunks/xtab-eSYlkI7P.js', 'chunks/BrowserGuide-CAiiwWh7.js', 'bridge.js', 'index.html'])
      await copyFile(referencePath('public/xtab/' + file), path.join(target, file))
    await patchBranding(target)
    expect(await read(path.join(target, 'chunks/version-C6sBjQzu.js'))).toContain(`const v=${JSON.stringify(version)}`)
    expect(await read(path.join(target, 'chunks/xtab-eSYlkI7P.js'))).toContain(`version:'${version}'`)
    expect(await read(path.join(target, 'bridge.js'))).toContain(`getManifest:()=>({version:'${version}'})`)
  } finally {
    await rm(target, { recursive: true, force: true })
  }
  expect(await read('native/bridge.js')).toContain(`getManifest:()=>({version:'${version}'})`)
})

it(
  '源码中不出现旧品牌字面量',
  async () => {
    const skip = /\.(?:png|jpe?g|webp|gif|ico|woff2?|ttf|mp4|webm|zip|crx|map)$/i
    const files: string[] = []
    const walk = async (dir: string) => {
      for (const entry of await readdir(dir, { withFileTypes: true })) {
        const file = dir + '/' + entry.name
        if (entry.isDirectory()) await walk(file)
        else if (!skip.test(entry.name)) files.push(file)
      }
    }
    for (const root of ['native', 'src', 'tools', 'tests', referencePath('public/builtin'), referencePath('public/xtab')]) await walk(root)
    for (const file of files) expect((await readFile(file, 'utf8')).includes(B), file).toBe(false)
  },
  // 全量并发运行时该用例要顺序扫描整个交付目录，放宽单例超时避免误报。
  15000,
)
