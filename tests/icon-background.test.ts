import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { expect, it } from 'vitest'

/** 使用真实取色与旧数据修复逻辑，仅替换图片解码边界。 */
function runtime() {
  const scope = vm.createContext({})
  vm.runInContext(
    readFileSync('native/url-icon-image.js', 'utf8')
      .replace(/^import .*;\r?\n/gm, '')
      .replaceAll('export ', ''),
    scope,
  )
  return scope
}

/** 构造带中间标志的方形图片，背景不应被标志的颜色污染。 */
function pixels(background: number[]) {
  const data = new Uint8ClampedArray(32 * 32 * 4)
  for (let y = 0; y < 32; y++)
    for (let x = 0; x < 32; x++) data.set(x > 7 && x < 24 && y > 7 && y < 24 ? [255, 0, 90, 255] : background, (y * 32 + x) * 4)
  return data
}

it.each([
  [[0, 0, 0, 255], '#000000'],
  [[250, 250, 250, 255], '#fafafa'],
  [[255, 0, 0, 0], '#ffffff'],
] as const)('依据边缘底色延展卡片，透明底使用白色：%s', (rgba, expected) => {
  expect(runtime().iconBackground(pixels([...rgba]), 32, 32)).toBe(expected)
})

it('旧默认蓝底自动修复，保留手动颜色、文字图标和文件夹层级', async () => {
  const scope = runtime()
  vm.runInContext("readIconBackground=async()=> '#000000';", scope)
  const legacy = { type: 'icon', customIcon: true, src: 'data:image/png;base64,old', backgroundColor: '#1890ff' }
  const manual = { ...legacy, iconBackgroundMode: 'manual' }
  const pink = { ...legacy, backgroundColor: '#ff5599' }
  const text = { ...legacy, type: 'text' }
  expect(await scope.repairLegacyIconBackgrounds([{ children: [legacy, { children: [manual, pink, text] }] }])).toBe(true)
  expect(legacy).toMatchObject({ backgroundColor: '#000000', iconBackgroundMode: 'auto' })
  expect(manual.backgroundColor).toBe('#1890ff')
  expect(pink.backgroundColor).toBe('#ff5599')
  expect(text.backgroundColor).toBe('#1890ff')
  expect(await scope.repairLegacyIconBackgrounds([{ children: [legacy] }])).toBe(false)
})

it('后台取色期间换图或手动选色时，不用旧结果覆盖编辑', async () => {
  const scope = runtime()
  let finish!: (color: string) => void
  scope.readIconBackground = () =>
    new Promise<string>((resolve) => {
      finish = resolve
    })
  const item = { type: 'icon', customIcon: true, src: 'data:image/png;base64,old', backgroundColor: '#1890ff' }
  const pending = scope.repairLegacyIconBackgrounds([item])
  item.backgroundColor = '#ff5599'
  finish('#000000')
  expect(await pending).toBe(false)
  expect(item.backgroundColor).toBe('#ff5599')
})
