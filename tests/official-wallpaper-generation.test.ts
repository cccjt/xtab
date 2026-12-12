import { referencePath } from '../tools/reference-path.mjs'
import { afterEach, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import ts from 'typescript'

const directories: string[] = []
afterEach(async () => {
  for (const dir of directories.splice(0)) await fs.rm(dir, { recursive: true, force: true })
})

/** 执行真实适配源；宿主服务使用隔离响应，不访问线上。 */
async function contentApi(service: ReturnType<typeof vi.fn>) {
  const source = await fs.readFile('native/content-api.js', 'utf8')
  const scope = vm.createContext({ exports: {}, window: { __XTAB_SERVICE: service }, URL, URLSearchParams })
  vm.runInContext(
    ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText,
    scope,
  )
  return scope.exports.b
}

it('生成源的官方壁纸分类与列表实际调用宿主服务，失败时保留可渲染空态', async () => {
  const item = { _id: '0123456789abcdef0123456789abcdef', url: 'https://api.ycwlsoft.com/video', thumb: 'https://api.ycwlsoft.com/cover' }
  const service = vi.fn().mockResolvedValue({ data: [item], count: 9 })
  const api = await contentApi(service)
  expect((await api.get('/wallpaper/category')).data).toContainEqual(expect.objectContaining({ name: '官方壁纸', source: 'video' }))
  await expect(api.get('/wallpaper/video/list', { params: { page: 2, size: 16 } })).resolves.toMatchObject({
    data: [item],
    count: 9,
    status: 'ok',
  })
  expect(service).toHaveBeenCalledWith('wallpaper', { action: 'official', page: 2, size: 16 })
  service.mockRejectedValue(Error('离线'))
  await expect(api.get('/wallpaper/video/list')).resolves.toMatchObject({ data: [], count: 0, status: 'unavailable' })
})

it('生成流程包含官方维护组件补丁，旧组件与已生成资源均可重复处理', async () => {
  const prepare = await fs.readFile('tools/prepare-xtab.mjs', 'utf8')
  expect(prepare).toContain('await patchOfficialWallpaper(target)')
  // @ts-expect-error 适配生成工具使用 JavaScript。
  const { patchOfficialWallpaper } = await import('../tools/patch-official-wallpaper.mjs')
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'xtab-official-'))
  directories.push(directory)
  await fs.mkdir(path.join(directory, 'chunks'))
  const target = path.join(directory, 'chunks/index-CnFXHz1c.js')
  for (const source of ['tests/fixtures/official-wallpaper-legacy.js', referencePath('public/xtab/chunks/index-CnFXHz1c.js')]) {
    await fs.copyFile(source, target)
    await patchOfficialWallpaper(directory)
    const first = await fs.readFile(target, 'utf8')
    expect(first).toContain('createOfficialWallpaper(')
    const component = await fs.readFile(path.join(directory, 'chunks/official-wallpaper.js'), 'utf8')
    for (const capability of ['officialPermission', 'officialDelete', '__XTAB_UPLOAD', 'createTime'])
      expect(component).toContain(capability)
    expect(component).toBe(await fs.readFile('native/official-wallpaper.js', 'utf8'))
    await patchOfficialWallpaper(directory)
    expect(await fs.readFile(target, 'utf8')).toBe(first)
  }
})
