// 真实浏览器回归：PLAYWRIGHT_MODULE 指向现有 Playwright ESM，未设置时从当前环境解析。
/* global XtabWidgetUI, ui, Vue, state, app, events, nativeEvents, loading, otherUI */
import fs from 'node:fs/promises'
import assert from 'node:assert/strict'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const script = await fs.readFile('public/sandbox/ui.js', 'utf8')
const vue = await fs.readFile('node_modules/vue/dist/vue.global.prod.js', 'utf8')
const results = []
try {
  for (const [width, height, theme] of [[1000, 760, 'light'], [1000, 760, 'dark'], [320, 240, 'light'], [320, 240, 'dark'], [280, 480, 'light'], [180, 160, 'light'], [180, 160, 'dark']]) {
    const page = await browser.newPage({ viewport: { width, height } })
    const errors = []; page.on('pageerror', e => errors.push(e.message))
    await page.setContent('<style>body{margin:12px;font:13px system-ui}label{display:block}xt-select{max-width:260px}</style><main id="root"></main>')
    await page.addScriptTag({ content: script })
    await page.evaluate(theme => {
      window.ui = XtabWidgetUI.createWidgetUI({ theme }); ui.register()
      document.querySelector('#root').innerHTML = `<xt-input value="initial" label="名称"></xt-input><xt-switch label="开启"></xt-switch><xt-button variant="primary">打开</xt-button><xt-select label="视图"><option value="a">Alpha</option><option value="b" disabled>Beta</option><option value="c">中文</option></xt-select><xt-dialog title="设置"><xt-select label="长列表"></xt-select><p>${'长内容'.repeat(800)}</p><div slot="footer"><xt-button>保存</xt-button></div></xt-dialog>`
      document.querySelector('xt-dialog xt-select').options = Array.from({ length: 60 }, (_, i) => ({ value: String(i), label: '存储空间 ' + i + '很长的名称'.repeat(8) }))
      window.events = []; document.querySelector('xt-select').addEventListener('change', e => events.push(e.detail.value))
    }, theme)
    assert.equal(await page.evaluate(() => typeof window.Vue), 'undefined')
    const input = page.locator('xt-input input'); await input.fill('edited')
    await page.evaluate(() => document.querySelector('xt-input').disabled = true)
    assert.equal(await input.inputValue(), 'edited', '修改禁用状态不能回滚输入')
    await page.locator('xt-switch input').check(); assert.equal(await page.evaluate(() => document.querySelector('xt-switch').checked), true)
    const select = page.locator('main > xt-select'); await select.locator('button').click(); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter')
    assert.deepEqual(await page.evaluate(() => events), ['c'])
    await select.locator('button').click(); await page.keyboard.press('Home'); await page.keyboard.press('Enter')
    assert.equal(await select.evaluate(e => e.value), 'a')
    await page.locator('xt-button').first().click()
    await page.evaluate(() => document.querySelector('xt-dialog').showModal())
    const checkBox = async locator => { const r = await locator.boundingBox(); assert(r && r.x >= 0 && r.y >= 0 && r.x + r.width <= width + 1 && r.y + r.height <= height + 1, JSON.stringify(r)) }
    await checkBox(page.locator('xt-dialog dialog'))
    // 超大目标尺寸仍受当前 iframe 视口限制，相当于最大化后的边界。
    await page.locator('xt-dialog').evaluate(e => e.setAttribute('width', '10000'))
    await checkBox(page.locator('xt-dialog dialog'))
    await page.locator('xt-dialog xt-select button').click(); await checkBox(page.locator('xt-dialog .popup'))
    await page.keyboard.press('Escape'); assert.equal(await page.locator('xt-dialog').evaluate(e => e.open), true)
    await page.keyboard.press('Escape'); assert.equal(await page.locator('xt-dialog').evaluate(e => e.open), false)
    await page.evaluate(() => {
      const section = document.createElement('section'); section.innerHTML = '<label for="legacy">类型</label><select id="legacy"><option value="x">腾讯云</option><option value="y">阿里云</option></select>'; document.querySelector('#root').append(section)
      window.stop = ui.enhance(section); window.nativeEvents = 0; document.querySelector('#legacy').addEventListener('change', () => window.nativeEvents++)
    })
    await page.locator('section xt-select button').click(); await page.locator('section xt-select [role=option]').nth(1).click()
    assert.deepEqual(await page.evaluate(() => [document.querySelector('#legacy').value, nativeEvents]), ['y', 1])
    await page.evaluate(() => document.querySelector('#legacy').value = 'x')
    assert.equal(await page.locator('section xt-select').evaluate(e => e.value), 'x')
    await page.evaluate(() => document.querySelector('#legacy').add(new Option('百度', 'z')))
    await page.waitForFunction(() => document.querySelector('section xt-select').options.length === 3)
    await page.evaluate(() => stop()); assert.equal(await page.locator('section xt-select').count(), 0)
    assert.equal(await page.locator('#legacy').getAttribute('aria-hidden'), null)
    await page.evaluate(() => {
      const fieldset = document.createElement('fieldset'); fieldset.disabled = true; fieldset.innerHTML = '<select><option>a</option></select>'
      document.querySelector('#root').append(fieldset); ui.enhance(fieldset)
    })
    assert.equal(await page.locator('fieldset xt-select').evaluate(e => e.disabled), true, '继承 fieldset 的禁用状态')
    await page.evaluate(() => document.querySelector('fieldset').disabled = false)
    await page.waitForFunction(() => document.querySelector('fieldset xt-select').disabled === false)
    await page.evaluate(() => {
      window.otherUI = XtabWidgetUI.createWidgetUI({ theme: 'light' }); otherUI.register()
      document.querySelector('main > xt-select').show(); otherUI.dispose()
    })
    assert.equal(await select.evaluate(e => e.opened), true, '独立库销毁不影响其他控件')
    assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-xt-ui-theme')), theme)
    await page.keyboard.press('Escape')
    await page.addScriptTag({ content: vue })
    await page.evaluate(() => {
      document.querySelector('#root').innerHTML = '<div id="app"></div>'
      window.state = Vue.reactive({ choice: 1, text: '', enabled: false, open: false, choices: [{ value: 1, label: 'One' }, { value: 2, label: 'Two' }] })
      window.app = Vue.createApp({ setup: () => state, template: '<XSelect v-model="choice" :options="choices"/><XInput v-model="text"/><XSwitch v-model="enabled"/><XDialog v-model="open" title="Vue 弹窗">内容</XDialog>' })
      app.use({ install(app) { ui.install(app, Vue) } }); app.mount('#app')
    })
    await page.locator('xt-select button').click(); await page.locator('xt-select [role=option]').nth(1).click()
    await page.locator('xt-input input').fill('Vue input'); await page.locator('xt-switch input').check()
    assert.deepEqual(await page.evaluate(() => [state.choice, state.text, state.enabled]), [2, 'Vue input', true])
    await page.evaluate(() => state.open = true); await page.locator('xt-dialog dialog[open]').waitFor(); await page.keyboard.press('Escape')
    await page.waitForFunction(() => state.open === false)
    await page.evaluate(() => {
      app.unmount()
      document.querySelector('#root').innerHTML = '<xt-dialog id="a" title="顶层"></xt-dialog><xt-dialog id="b" title="底层"></xt-dialog>'
      document.querySelector('#b').showModal(); document.querySelector('#a').showModal()
      const button = document.createElement('button'); document.querySelector('#a').append(button); button.focus(); button.remove()
      window.topNotice = ui.message({ message: '顶层通知', duration: 0 })
    })
    assert.equal(await page.locator('#a [data-xt-ui-feedback]').count(), 1, '焦点移除后通知仍属于顶层模态框')
    await page.locator('#a [data-xt-ui-feedback] button').click()
    await page.evaluate(() => {
      document.querySelector('#a').close(); document.querySelector('#b').close()
      window.loading = ui.loading('正在加载'); loading.update('读取完成')
      ui.notification({ title: '通知', message: '<img src=x onerror=alert(1)>', duration: 0 })
      ui.message.success('保存成功', { duration: 100 })
    })
    assert.equal(await page.locator('[data-xt-ui-feedback] img').count(), 0)
    await page.locator('[data-xt-ui-feedback="message"]').waitFor({ state: 'detached' })
    assert.equal(await page.locator('[data-xt-ui-feedback="loading"]').count(), 1)
    assert.equal(await page.locator('[data-xt-ui-feedback="notification"]').count(), 1)
    await page.evaluate(() => ui.message({ message: '持续提示', duration: 0 }))
    const loadingBox = await page.locator('[data-xt-ui-feedback="loading"]').boundingBox()
    const messageBox = await page.locator('[data-xt-ui-feedback="message"]').boundingBox()
    assert(messageBox.y >= loadingBox.y + loadingBox.height, '消息和加载提示不得重叠')
    await page.evaluate(() => {
      window.otherUI = XtabWidgetUI.createWidgetUI()
      otherUI.notification({ title: '长通知'.repeat(50), message: '消息正文'.repeat(500), duration: 0 })
    })
    await checkBox(page.locator('[data-xt-ui-feedback-hub] .stack'))
    await page.locator('[data-xt-ui-feedback="notification"]').last().locator('button').click()
    await page.evaluate(() => otherUI.dispose())
    assert.equal(await page.locator('[data-xt-ui-feedback="loading"]').count(), 1, '销毁其他库不清理当前加载提示')
    await page.evaluate(() => { loading.close(); ui.dispose() })
    assert.equal(await page.locator('[data-xt-ui-feedback]').count(), 0)
    assert.deepEqual(errors, [])
    results.push({ width, height, theme, passed: true }); await page.close()
  }
  console.log(JSON.stringify(results))
} finally { await browser.close() }
