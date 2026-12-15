import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { expect, it } from 'vitest'

/** 运行真实内容脚本，保留 DOM 事件处理和后台设置回执。 */
async function setup(menus: any[] = [{ command: 1, label: '✓ 弹窗播放' }]) {
  const requests: any[] = []
  const nodes: any[] = []
  const saved: any[] = []
  class Node {
    className = ''
    dataset: Record<string, string> = {}
    style: Record<string, any> = {
      setProperty(name: string, value: string) {
        this[name] = value
      },
    }
    children: any[] = []
    events: Record<string, (event: any) => void> = {}
    attributes: Record<string, string> = {}
    classList = { toggle() {} }
    removed = false
    append(...children: any[]) {
      this.children.push(...children)
    }
    setAttribute(name: string, value: string) {
      this.attributes[name] = value
    }
    addEventListener(type: string, fn: (event: any) => void) {
      this.events[type] = fn
    }
    remove() {
      this.removed = true
    }
    replaceWith() {
      this.remove()
    }
    checkValidity() {
      return true
    }
    reportValidity() {}
    setPointerCapture() {}
    hasPointerCapture() {
      return true
    }
    releasePointerCapture() {}
    attachShadow() {
      return new Node()
    }
  }
  const settings = { side: 'right', offsetY: 50, size: 48, opacity: 1, expand: 'hover', theme: 'light', badge: true }
  const document = {
    createElement: () => {
      const node = new Node()
      nodes.push(node)
      return node
    },
    documentElement: new Node(),
    addEventListener() {},
  }
  const context = vm.createContext({
    document,
    console,
    setTimeout,
    clearTimeout,
    exports: {},
    window: { innerHeight: 800, addEventListener() {} },
    history: { pushState() {}, replaceState() {} },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    chrome: {
      runtime: {
        id: 'test',
        onMessage: { addListener() {} },
        sendMessage: async (message: any) => {
          requests.push(message)
          if (message.action === 'settings') {
            saved.push(message.params.settings)
            Object.assign(settings, message.params.settings)
            return { ok: true, data: settings }
          }
          return {
            ok: true,
            data: {
              settings,
              host: 'bilibili.com',
              capability: { available: true },
              plugins: [{ id: 'p', name: 'B站平铺', version: '1', menus, errors: [] }],
            },
          }
        },
      },
    },
  })
  const source = ts
    .transpileModule(readFileSync(new URL('../src/content/page-ball.ts', import.meta.url), 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
    })
    .outputText.replace(/export\s*\{\s*\};?/, '')
  vm.runInContext(source, context)
  await new Promise((resolve) => setTimeout(resolve, 0))
  const ball = nodes.find((n) => n.className === 'ball')
  const fire = (type: string, props: any = {}) =>
    ball.events[type]?.({ type, pointerId: 1, button: 0, clientY: 400, preventDefault() {}, stopPropagation() {}, ...props })
  return { ball, fire, nodes, saved, requests }
}

it('球默认贴边隐藏一半，悬停展开，面板没有管理入口', async () => {
  const { ball, fire, nodes } = await setup()
  expect(ball.style.right).toBe('0px')
  expect(ball.style['--peek']).toBe('50%')
  fire('mouseenter')
  expect(ball.dataset.open).toBe('true')
  expect(nodes.some((n) => n.textContent === '管理')).toBe(false)
  fire('mouseenter')
  expect(nodes.filter((n) => n.className === 'panel').at(-1).style.right).toBe('12px')
})

it('上下拖动会夹紧球的位置并保存，松手不误触发点击展开', async () => {
  const { ball, fire, saved } = await setup()
  fire('pointerdown')
  fire('pointermove', { clientY: 2000 })
  fire('pointerup', { clientY: 2000 })
  fire('click')
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(saved).toHaveLength(1)
  expect(saved[0].offsetY).toBeGreaterThan(80)
  expect(saved[0].offsetY).toBeLessThanOrEqual(96)
  expect(parseFloat(ball.style.top) + 48).toBeLessThanOrEqual(800)
  expect(ball.dataset.open).toBe('false')
})

it('取消拖动恢复原位且不保存设置', async () => {
  const { ball, fire, saved } = await setup()
  const top = ball.style.top
  fire('pointerdown')
  fire('pointermove', { clientY: 100 })
  fire('pointercancel', { clientY: 100 })
  expect(ball.style.top).toBe(top)
  expect(ball.dataset.dragging).toBe('false')
  expect(saved).toHaveLength(0)
})

it('点击组件名称展开自定义菜单，重新渲染保留展开状态，再次点击收起', async () => {
  const { fire, nodes } = await setup()
  fire('mouseenter')
  const title = nodes.filter((node) => node.className === 'item-title').at(-1)
  const menu = nodes.filter((node) => node.className === 'menu').at(-1)
  expect(menu.hidden).toBe(true)
  expect(title.attributes['aria-expanded']).toBe('false')
  title.events.click()
  expect(menu.hidden).toBe(false)
  expect(title.attributes['aria-expanded']).toBe('true')
  expect(menu.children[0].textContent).toBe('✓ 弹窗播放')
  fire('mouseenter')
  const nextTitle = nodes.filter((node) => node.className === 'item-title').at(-1)
  const nextMenu = nodes.filter((node) => node.className === 'menu').at(-1)
  expect(nextMenu.hidden).toBe(false)
  nextTitle.events.click()
  expect(nextMenu.hidden).toBe(true)
})

it('组件选项以单行 select 和数字 input 呈现，变更值传给组件命令', async () => {
  const { fire, nodes, requests } = await setup([
    {
      command: 1,
      label: '播放页打开方式',
      control: {
        type: 'select',
        value: 'popup',
        options: [
          { value: 'page', label: '新页面' },
          { value: 'popup', label: '窗口' },
        ],
      },
    },
    { command: 2, label: '列表卡片宽度', control: { type: 'number', value: 360, min: 200, max: 800, step: 1, unit: 'px' } },
  ])
  fire('mouseenter')
  const rows = nodes.filter((n) => n.className === 'setting-row')
  expect(rows.map((n) => n.children[0].textContent)).toEqual(['播放页打开方式', '列表卡片宽度'])
  const select = rows[0].children[1]
  expect(select.value).toBe('popup')
  select.value = 'page'
  select.events.change()
  const input = rows[1].children[1].children[0]
  expect(input.type).toBe('number')
  expect(input.value).toBe('360')
  input.value = '420'
  input.events.change()
  expect(requests.filter((n) => n.action === 'command').map((n) => n.params)).toEqual([
    { pluginId: 'p', command: 1, value: 'page' },
    { pluginId: 'p', command: 2, value: 420 },
  ])
})
