import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { expect, it } from 'vitest'

const scope = vm.createContext({})
vm.runInContext(
  readFileSync('native/url-icon-image.js', 'utf8')
    .replace(/^import .*;\r?\n/gm, '')
    .replaceAll('export ', ''),
  scope,
)

/** 构造归一化颜色与透明度指纹，覆盖相似图案和明显不同的配色/轮廓。 */
function pixels(color: number[], shift = 0) {
  const data = new Uint8ClampedArray(32 * 32 * 4)
  for (let y = 0; y < 32; y++)
    for (let x = 0; x < 32; x++) {
      const foreground = x >= 10 + shift && x < 22 + shift && y >= 8 && y < 24
      data.set(foreground ? [255, 255, 255, 255] : [...color, 255], (y * 32 + x) * 4)
    }
  return data
}

it('不同编码和清晰度的同图案合并，保留分辨率较高者并保持候选顺序', () => {
  const low = { src: 'low.png', pixels: pixels([255, 0, 0]), quality: 16 * 16 }
  const high = { src: 'high.png', pixels: pixels([250, 0, 0], 1), quality: 256 * 256 }
  const blue = { src: 'blue.png', pixels: pixels([0, 100, 255]), quality: 128 * 128 }
  expect(scope.uniqueIconImages([low, blue, high])).toEqual(['high.png', 'blue.png'])
})

it('保留颜色、图案或透明底明显不同的图标', () => {
  const red = { src: 'red', pixels: pixels([255, 0, 0]), quality: 100 }
  const other = { src: 'other', pixels: pixels([255, 0, 0], 9), quality: 100 }
  const transparent = { src: 'transparent', pixels: pixels([255, 0, 0]), quality: 100 }
  for (let i = 0; i < transparent.pixels.length; i += 4) {
    if (transparent.pixels[i + 1] === 0) transparent.pixels.fill(0, i, i + 4)
  }
  expect(scope.uniqueIconImages([red, other, transparent])).toEqual(['red', 'other', 'transparent'])
})

it('不同图案也按真实分辨率优先展示，避免默认选中最早声明的小 favicon', () => {
  const low = { src: 'favicon-16', pixels: pixels([255, 0, 0]), quality: 16 * 16 }
  const high = { src: 'touch-192', pixels: pixels([0, 100, 255]), quality: 192 * 192 }
  expect(scope.uniqueIconImages([low, high])).toEqual(['touch-192', 'favicon-16'])
})

it('低清版本之间误差较大时，仍统一用后到的高清版本合并', () => {
  const candidates = [
    { src: 'low-1', pixels: pixels([180, 0, 0]), quality: 256 },
    { src: 'low-2', pixels: pixels([255, 0, 0]), quality: 256 },
    { src: 'high', pixels: pixels([217, 0, 0]), quality: 65536 },
  ]
  expect(scope.uniqueIconImages(candidates)).toEqual(['high'])
})

it('先完成视觉去重再截取二十四张，后到的清晰版本仍可替换首张', () => {
  const candidates = Array.from({ length: 25 }, (_, i) => ({ src: String(i), quality: 1 }))
  candidates.push({ src: '0', quality: 100 })
  expect(scope.uniqueIconImages(candidates)).toEqual(Array.from({ length: 24 }, (_, i) => String(i)))
})
