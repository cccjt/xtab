import { afterEach, expect, it } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
// @ts-expect-error 资源生成工具使用 JavaScript，未提供类型声明。
import { versionItabAssets } from '../tools/version-itab-assets.mjs'

const directories: string[] = []
afterEach(async () => {
  for (const dir of directories.splice(0)) await fs.rm(dir, { recursive: true, force: true })
})

// 重复发版必须替换整条依赖链上的旧版本，同时保留功能查询参数与片段。
it('连续版本更新同步静态、动态、预加载和 HTML 引用，并保持幂等', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'xtab-version-'))
  directories.push(dir)
  await fs.mkdir(path.join(dir, 'chunks'))
  const source = [
    'import {a} from "./shared.js";',
    'export {a} from "../shared.js?v=older#module";',
    'const lazy=()=>import("./lazy.js?mode=preview&v=older#lazy");',
    'const deps=["chunks/shared.js?v=older","assets/style.css?v=older#theme"];',
    'const absolute="/itab/adapter.css?v=older&mode=dark#theme";',
    'const remote="https://example.com/remote.js?v=external";',
  ].join('\n')
  await fs.writeFile(path.join(dir, 'chunks/entry.js'), source)
  await fs.writeFile(
    path.join(dir, 'index.html'),
    '<script src="/itab/chunks/entry.js?v=older"></script><link href="./style.css?mode=dark&v=older#theme">',
  )
  await versionItabAssets(dir, 'old')
  await versionItabAssets(dir, 'new')
  const code = await fs.readFile(path.join(dir, 'chunks/entry.js'), 'utf8')
  expect(code).toContain('from "./shared.js?v=new"')
  expect(code).toContain('from "../shared.js?v=new#module"')
  expect(code).toContain('import("./lazy.js?mode=preview&v=new#lazy")')
  expect(code).toContain('"chunks/shared.js?v=new"')
  expect(code).toContain('"assets/style.css?v=new#theme"')
  expect(code).toContain('"/itab/adapter.css?v=new&mode=dark#theme"')
  expect(code).toContain('https://example.com/remote.js?v=external')
  const html = await fs.readFile(path.join(dir, 'index.html'), 'utf8')
  expect(html).toContain('/itab/chunks/entry.js?v=new')
  expect(html).toContain('./style.css?mode=dark&v=new#theme')
  await versionItabAssets(dir, 'new')
  expect(await fs.readFile(path.join(dir, 'chunks/entry.js'), 'utf8')).toBe(code)
  expect(await fs.readFile(path.join(dir, 'index.html'), 'utf8')).toBe(html)
})

// 执行真实交付加载器，捕获生成的 link 与加载事件，防止版本参数使 CSS 被当作脚本。
async function prepareLoader() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'xtab-assets-'))
  directories.push(dir)
  await fs.mkdir(path.join(dir, 'chunks'))
  await fs.copyFile('tests/fixtures/preload-helper.js', path.join(dir, 'chunks/preload-helper.js'))
  await fs.writeFile(path.join(dir, 'chunks/entry.js'), 'const dependencies=["assets/calendar.css","chunks/calendar.js"];')
  await fs.writeFile(path.join(dir, 'index.html'), '<script src="/itab/chunks/entry.js"></script>')
  await versionItabAssets(dir, 'regression')
  const links: any[] = []
  const scope = vm.createContext({
    Promise,
    Event,
    window: { dispatchEvent() {} },
    document: {
      getElementsByTagName: () => links,
      querySelector: () => null,
      createElement: () => ({
        events: {} as Record<string, Function>,
        addEventListener(name: string, handler: Function) {
          this.events[name] = handler
        },
      }),
      head: {
        appendChild(link: unknown) {
          links.push(link)
        },
      },
    },
  })
  const helper = await fs.readFile(path.join(dir, 'chunks/preload-helper.js'), 'utf8')
  vm.runInContext(helper.replace(/export\{t as _\};?\s*$/, 'globalThis.preload=t;'), scope)
  vm.runInContext(await fs.readFile(path.join(dir, 'chunks/entry.js'), 'utf8'), scope)
  return { links, scope }
}

it('版本化 CSS 作为样式加载完成后才初始化组件，JS 仍使用模块预加载', async () => {
  const { links, scope } = await prepareLoader()
  let initialized = false
  const loaded = scope.preload(
    async () => {
      initialized = true
      return 'calendar'
    },
    vm.runInContext('dependencies', scope),
  )
  expect(links.map(({ href, rel }) => ({ href, rel }))).toEqual([
    { href: '/itab/assets/calendar.css?v=regression', rel: 'stylesheet' },
    { href: '/itab/chunks/calendar.js?v=regression', rel: 'modulepreload' },
  ])
  await Promise.resolve()
  expect(initialized).toBe(false)
  links[0].events.load()
  await expect(loaded).resolves.toBe('calendar')
  expect(initialized).toBe(true)
})

it('带版本和片段的 CSS 加载失败时阻止组件以无样式状态初始化', async () => {
  const { links, scope } = await prepareLoader()
  let initialized = false
  const loaded = scope.preload(async () => {
    initialized = true
  }, ['assets/calendar.css?v=regression#theme'])
  expect(links[0].rel).toBe('stylesheet')
  const rejected = expect(loaded).rejects.toThrow('Unable to preload CSS')
  links[0].events.error()
  await rejected
  expect(initialized).toBe(false)
})
