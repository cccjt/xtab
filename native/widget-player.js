/** 组件共享播放器：界面在沙箱中，视频与播放状态由宿主媒体能力提供。 */
export function createPlayer(container, options = {}, sdk) {
  if (!container?.ownerDocument || typeof container.appendChild !== 'function') throw Error('播放器需要一个可见容器')
  if (!sdk?.createMedia || !sdk.storage) throw Error('当前环境不支持组件播放器')
  const doc = container.ownerDocument, win = doc.defaultView
  const root = doc.createElement('section')
  root.className = 'xp-player'
  root.dataset.theme = options.theme === 'light' ? 'light' : 'dark'
  root.tabIndex = 0
  root.setAttribute('aria-label', options.title || '视频播放器')
  const rates = [0.5, 0.75, 1, 1.25, 1.5, 2]
  const svg = (body) => `<svg viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`
  const playIcon = (paused) => svg(paused ? '<path fill="currentColor" d="M7 4 20 12 7 20Z"/>' : '<path fill="currentColor" d="M6 4h4v16H6zm8 0h4v16h-4z"/>')
  const volumeIcon = (muted) => svg(`<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="m11 5-5 4H3v6h3l5 4Z"/>${muted ? '<path d="m16 9 5 6m0-6-5 6"/>' : '<path d="M15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/>'}</g>`)
  const gear = svg('<g fill="none" stroke="currentColor" stroke-width="1.7"><path d="m9 3-.6 2.2-2 .9-2-.5-2 3.4 1.5 1.7v2.6L2.4 15l2 3.4 2-.5 2 .9L9 21h4l.6-2.2 2-.9 2 .5 2-3.4-1.5-1.7v-2.6L19.6 9l-2-3.4-2 .5-2-.9L13 3Z"/><circle cx="11" cy="12" r="3"/></g>')
  root.innerHTML = `<style>${PLAYER_CSS}</style><div class="xp-stage" role="button" tabindex="0" aria-label="播放或暂停视频"></div>
    <div class="xp-controls" aria-label="播放控制"><button data-action="play" aria-label="播放" title="播放 / 暂停（空格）">${playIcon(true)}</button>
    <input class="xp-seek" type="range" min="0" max="1000" step="1" value="0" aria-label="播放进度" />
    <span class="xp-time"><span data-current>0:00</span><span class="xp-total"> / <span data-duration>--:--</span></span></span>
    <div class="xp-volume"><button data-action="volume" aria-label="静音" aria-pressed="false" aria-expanded="false" title="点击静音 · 移入调节音量">${volumeIcon(false)}</button><div class="xp-volume-panel xp-panel" role="group" aria-label="音量控制" hidden><input type="range" min="0" max="1" step="0.01" value="1" aria-label="音量" aria-orientation="vertical" /></div></div>
    <div class="xp-rate"><button data-action="rate" aria-label="播放速度" aria-haspopup="menu" aria-expanded="false">1×</button><div class="xp-rate-panel xp-panel" role="menu" aria-label="播放速度" hidden>${rates.map((rate) => `<button role="menuitemradio" aria-checked="${rate === 1}" data-rate="${rate}" tabindex="-1">${rate}×</button>`).join('')}</div></div>
    <button data-action="settings" aria-label="播放器设置" title="播放器设置" aria-haspopup="dialog">${gear}</button></div>
    <div class="xp-settings" hidden><div class="xp-settings-box" role="dialog" aria-modal="true" aria-label="播放器设置" tabindex="-1"><div class="xp-settings-title"><strong>播放器设置</strong><button data-action="settings-close" aria-label="关闭设置">×</button></div>
    <div class="xp-settings-tabs" role="tablist" aria-label="设置分类"><button role="tab" data-settings-tab="picture" aria-selected="true">画面</button><button role="tab" data-settings-tab="playback" aria-selected="false">播放</button></div>
    <div class="xp-settings-section" data-settings-section="picture" role="tabpanel" aria-label="画面设置">
    <label><span>画幅比例</span><select data-picture="aspect"><option value="auto">自动适配</option><option value="16:9">16:9</option><option value="4:3">4:3</option><option value="1:1">1:1</option></select></label>
    <label><span>画面适应</span><select data-picture="fit"><option value="contain">完整显示</option><option value="cover">填满裁切</option><option value="fill">拉伸铺满</option></select></label>
    <div class="xp-picture-heading"><span>画面调节</span><button data-picture-reset>恢复默认</button></div>
    <div class="xp-presets" aria-label="画面预设"><button data-preset="default" aria-pressed="true">默认</button><button data-preset="soft" aria-pressed="false">柔和</button><button data-preset="vivid" aria-pressed="false">鲜艳</button></div>
    ${[['brightness','亮度'],['contrast','对比度'],['saturation','饱和度'],['temperature','色温']].map(([key,label])=>`<label class="xp-picture-slider"><span>${label}</span><input type="range" data-picture="${key}" min="${key==='temperature'?-100:0}" max="${key==='temperature'?100:200}" step="1" value="${key==='temperature'?0:100}" aria-label="${label}" /><output data-picture-output="${key}">${key==='temperature'?'中性':'100%'}</output></label>`).join('')}
    <div class="xp-temperature-scale"><span>偏冷</span><span>偏暖</span></div>
    </div><div class="xp-settings-section" data-settings-section="playback" role="tabpanel" aria-label="播放设置" hidden>
    <label><span>自动隐藏播放控件</span><input data-setting="autoHide" type="checkbox" /></label>
    <label><span>隐藏延时</span><select data-setting="hideDelay"><option value="2">2 秒</option><option value="3">3 秒</option><option value="5">5 秒</option></select></label>
    <label><span>记住音量和静音状态</span><input data-setting="rememberVolume" type="checkbox" /></label>
    <label><span>记住播放倍速</span><input data-setting="rememberRate" type="checkbox" /></label>
    <p class="xp-settings-note">暂停、操作控件或打开设置时，播放控件保持显示。</p></div><p class="xp-settings-error" role="status"></p></div></div>
    <span class="xp-status" role="status"></span>`
  container.appendChild(root)
  const $ = (selector) => root.querySelector(selector)
  const stage = $('.xp-stage'), controls = $('.xp-controls'), seek = $('.xp-seek'), settings = $('.xp-settings')
  let handle, destroyed = false, scrubbing = false, openPanel = '', panelKeyboard = false, settingsOpen = false, dismissedPanel = ''
  let hideTimer, panelTimer, layoutFrame, mediaRevision = 0, volumeEdited = false, rateEdited = false, keyboardNavigation = false
  const defaultPicture = { aspect: 'auto', fit: 'contain', brightness: 1, contrast: 1, saturation: 1, temperature: 0 }
  const presets = { default: { brightness: 1, contrast: 1, saturation: 1, temperature: 0 }, soft: { brightness: .9, contrast: .95, saturation: .85, temperature: .25 }, vivid: { brightness: 1, contrast: 1.12, saturation: 1.25, temperature: 0 } }
  let preferences = { autoHide: false, hideDelay: 3, rememberVolume: true, rememberRate: true, volume: 1, muted: false, playbackRate: 1, picture: { ...defaultPicture } }
  let preferencesLoaded = false, preferenceRevision = 0, reading = 0, writing = Promise.resolve()
  let state = { paused: true, ended: false, duration: 0, currentTime: 0, volume: 1, muted: false, playbackRate: 1 }
  const removers = []
  const settingsKey = options.settingsKey || 'playerPreferences'
  if (typeof settingsKey !== 'string' || !settingsKey.trim()) { root.remove(); throw Error('播放器配置键无效') }
  const listen = (node, event, fn, opts) => { node.addEventListener(event, fn, opts); removers.push(() => node.removeEventListener(event, fn, opts)) }
  const report = (message) => { if (destroyed) return; $('.xp-status').textContent = message; options.onStatus?.(message) }
  const time = (value) => { const seconds = Math.floor(Math.max(0, Number(value) || 0)); return seconds >= 3600 ? `${Math.floor(seconds / 3600)}:${String(Math.floor(seconds / 60) % 60).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}` : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` }
  function validPreferences(value) {
    const next = { autoHide: false, hideDelay: 3, rememberVolume: true, rememberRate: true, volume: 1, muted: false, playbackRate: 1, picture: { ...defaultPicture } }
    if (!value || typeof value !== 'object' || Array.isArray(value)) return next
    for (const key of ['autoHide', 'rememberVolume', 'rememberRate', 'muted']) if (typeof value[key] === 'boolean') next[key] = value[key]
    if ([2, 3, 5].includes(value.hideDelay)) next.hideDelay = value.hideDelay
    if (Number.isFinite(value.volume) && value.volume >= 0 && value.volume <= 1) next.volume = value.volume
    if (rates.includes(value.playbackRate)) next.playbackRate = value.playbackRate
    const picture = value.picture
    if (picture && typeof picture === 'object' && !Array.isArray(picture)) {
      if (['auto', '16:9', '4:3', '1:1'].includes(picture.aspect)) next.picture.aspect = picture.aspect
      if (['contain', 'cover', 'fill'].includes(picture.fit)) next.picture.fit = picture.fit
      for (const key of ['brightness', 'contrast', 'saturation', 'temperature']) if (Number.isFinite(picture[key]) && picture[key] >= (key === 'temperature' ? -1 : 0) && picture[key] <= (key === 'temperature' ? 1 : 2)) next.picture[key] = picture[key]
    }
    return next
  }
  function renderSettings() {
    for (const input of root.querySelectorAll('[data-setting]')) {
      const key = input.dataset.setting
      if (input.type === 'checkbox') input.checked = preferences[key]
      else input.value = String(preferences[key])
      input.disabled = !preferencesLoaded || (key === 'hideDelay' && !preferences.autoHide)
    }
    for (const input of root.querySelectorAll('[data-picture]')) {
      const key = input.dataset.picture, value = preferences.picture[key]
      input.value = input.type === 'range' ? String(Math.round(value * 100)) : value
      input.disabled = !preferencesLoaded || (key === 'fit' && preferences.picture.aspect !== 'auto')
      const output = $(`[data-picture-output=${key}]`)
      if (output) output.textContent = key === 'temperature' ? (value === 0 ? '中性' : `${value > 0 ? '暖' : '冷'} ${Math.abs(Math.round(value * 100))}%`) : Math.round(value * 100) + '%'
    }
    for (const button of root.querySelectorAll('[data-preset]')) { button.disabled = !preferencesLoaded; button.setAttribute('aria-pressed', String(Object.entries(presets[button.dataset.preset]).every(([key,value])=>preferences.picture[key]===value))) }
    $('[data-picture-reset]').disabled = !preferencesLoaded
  }
  function applyPicture() {
    if (!handle || destroyed) return
    const { aspect, ...picture } = preferences.picture
    if (aspect !== 'auto') picture.fit = 'fill'
    const changed = act((media) => media.setPicture(picture))
    resize()
    return changed
  }
  function changePicture(patch) {
    if (!preferencesLoaded || destroyed) return
    savePreferences({ picture: { ...preferences.picture, ...patch } }); applyPicture()
  }
  async function readPreferences() {
    const read = ++reading, revision = preferenceRevision
    try {
      await writing
      const value = await sdk.storage.getItem(settingsKey)
      if (destroyed || read !== reading || revision !== preferenceRevision) return
      preferences = validPreferences(value)
      preferencesLoaded = true
      $('.xp-settings-error').textContent = ''
      renderSettings(); applyPicture(); showControls()
    } catch {
      if (!destroyed && read === reading) { $('.xp-settings-error').textContent = '设置读取失败，已保留原配置；关闭设置后可重新打开重试。'; renderSettings() }
    }
  }
  function savePreferences(patch) {
    if (!preferencesLoaded || destroyed) return
    preferences = { ...preferences, ...patch }; preferenceRevision++
    const value = { ...preferences }
    renderSettings()
    writing = writing.catch(() => {}).then(() => sdk.storage.setItem(settingsKey, value))
    writing.catch(() => { if (!destroyed) $('.xp-settings-error').textContent = '设置保存失败，请重试。' })
  }
  // 先监听再读取；失败不把默认值写回，远端通知不能覆盖较新的用户修改。
  const unwatch = sdk.storage.onChange(({ key }) => { if (key === null || key === settingsKey) void readPreferences() })
  const preferencesReady = readPreferences()
  function canHide() {
    return preferences.autoHide && handle && !state.paused && !state.ended && !settingsOpen && !openPanel && !scrubbing && !controls.matches(':hover') && !(keyboardNavigation && controls.contains(doc.activeElement))
  }
  function showControls() {
    win.clearTimeout(hideTimer)
    const hidden = root.dataset.controlsHidden === 'true'
    root.dataset.controlsHidden = 'false'
    if (hidden) resize()
    if (canHide()) hideTimer = win.setTimeout(() => { if (!destroyed && canHide()) { root.dataset.controlsHidden = 'true'; resize() } }, preferences.hideDelay * 1000)
  }
  function panel(name, open, focus = false) {
    win.clearTimeout(panelTimer)
    if (!open && focus) dismissedPanel = name
    openPanel = open ? name : ''; panelKeyboard = focus
    for (const key of ['volume', 'rate']) {
      $(`.xp-${key}-panel`).hidden = openPanel !== key
      $(`[data-action=${key}]`).setAttribute('aria-expanded', String(openPanel === key))
    }
    if (focus) (open ? $(name === 'volume' ? '.xp-volume input' : '.xp-rate [aria-checked=true]') : $(`[data-action=${name}]`))?.focus({ preventScroll: true })
    if (open && name === 'rate') $('.xp-rate [aria-checked=true]')?.scrollIntoView({ block: 'nearest' })
    showControls(); resize()
  }
  function setSettings(open) {
    if (openPanel) panel(openPanel, false)
    settingsOpen = open; settings.hidden = !open
    if (open) { $('.xp-settings-box').focus({ preventScroll: true }); if (!preferencesLoaded) void readPreferences() }
    else $('[data-action=settings]').focus({ preventScroll: true })
    showControls(); resize()
  }
  function rectOf(element) { const r = element.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height } }
  function resize() {
    if (destroyed || layoutFrame) return
    layoutFrame = win.requestAnimationFrame(() => {
      layoutFrame = 0
      if (destroyed || !handle) return
      const area = rectOf(stage), cuts = []
      if (area.width <= 0 || area.height <= 0) { handle.setVisible(false).catch(() => {}); return }
      if (preferences.picture.aspect !== 'auto') {
        const [w,h] = preferences.picture.aspect.split(':').map(Number), ratio = w/h
        if (area.width/area.height > ratio) { const width = area.height*ratio; area.x += (area.width-width)/2; area.width = width }
        else { const height = area.width/ratio; area.y += (area.height-height)/2; area.height = height }
      }
      if (openPanel) {
        const element = $(`.xp-${openPanel}-panel`), button = rectOf($(`[data-action=${openPanel}]`)), top = controls.getBoundingClientRect().top
        element.style.maxHeight = Math.max(1, top - 8) + 'px'
        element.style.left = Math.max(4, Math.min(win.innerWidth - element.offsetWidth - 4, button.x + button.width / 2 - element.offsetWidth / 2)) + 'px'
        element.style.top = Math.max(4, top - element.offsetHeight - 4) + 'px'
        cuts.push(rectOf(element))
      }
      if (settingsOpen) cuts.push(rectOf($('.xp-settings-box')))
      Promise.all([handle.setVisible(true), handle.setRect(area), handle.setOverlayRects(cuts)]).catch((error) => report('播放器布局失败：' + error.message))
    })
  }
  function render(value) {
    if (destroyed) return
    const wasPaused = state.paused
    if (value) state = { ...state, ...value }
    $('[data-action=play]').innerHTML = playIcon(state.paused || state.ended)
    $('[data-action=play]').setAttribute('aria-label', state.ended ? '重新播放' : state.paused ? '播放' : '暂停')
    const silent = state.muted || state.volume === 0, volume = $('[data-action=volume]')
    volume.innerHTML = volumeIcon(silent); volume.setAttribute('aria-label', state.muted ? '恢复声音' : '静音'); volume.setAttribute('aria-pressed', String(state.muted))
    $('[data-duration]').textContent = state.duration > 0 ? time(state.duration) : '--:--'
    if (!scrubbing) { seek.value = state.duration > 0 ? String(Math.round(state.currentTime / state.duration * 1000)) : '0'; $('[data-current]').textContent = time(state.currentTime) }
    seek.style.setProperty('--played', Number(seek.value) / 10 + '%')
    seek.setAttribute('aria-valuetext', time(scrubbing ? Number(seek.value) / 1000 * state.duration : state.currentTime) + ' / ' + time(state.duration))
    $('.xp-volume input').value = state.volume
    $('[data-action=rate]').textContent = state.playbackRate + '×'
    for (const button of root.querySelectorAll('[data-rate]')) button.setAttribute('aria-checked', String(Number(button.dataset.rate) === state.playbackRate))
    for (const element of controls.querySelectorAll('button,input')) element.disabled = !handle || (element === seek && !(state.duration > 0))
    if (state.paused || state.ended || wasPaused !== state.paused) showControls()
  }
  async function act(action) {
    const current = handle
    if (!current || destroyed) return
    try {
      await action(current)
      const revision = mediaRevision, value = await current.state()
      if (!destroyed && current === handle && revision === mediaRevision) render(value)
    } catch (error) { report('操作失败：' + error.message) }
  }
  const togglePlay = () => act(async (media) => { if (state.ended) await media.seek(0); if (state.paused || state.ended) await media.play(); else await media.pause() })
  const toggleMute = () => { volumeEdited = true; const muted = !state.muted; if (preferences.rememberVolume) savePreferences({ muted, volume: state.volume }); return act((media) => media.setMuted(muted)) }
  listen(controls, 'click', (event) => {
    const action = event.target.closest('[data-action]')?.dataset.action, rate = event.target.closest('[data-rate]')
    if (action === 'play') void togglePlay()
    if (action === 'volume') void toggleMute()
    if (action === 'rate') panel('rate', true, event.detail === 0)
    if (action === 'settings') setSettings(true)
    if (rate) { const value = Number(rate.dataset.rate); rateEdited = true; if (preferences.rememberRate) savePreferences({ playbackRate: value }); panel('rate', false, event.detail === 0); void act((media) => media.setPlaybackRate(value)) }
  })
  for (const name of ['volume', 'rate']) {
    const wrapper = $(`.xp-${name}`)
    listen(wrapper, 'pointerenter', (event) => { if (event.pointerType !== 'touch' && handle && !settingsOpen && dismissedPanel !== name) panel(name, true) })
    listen(wrapper, 'pointerleave', () => { if (!panelKeyboard) panelTimer = win.setTimeout(() => { if (!destroyed && openPanel === name) panel(name, false) }, 160) })
    listen(wrapper, 'focusout', (event) => { if (openPanel === name && !wrapper.contains(event.relatedTarget)) panel(name, false) })
    listen(wrapper, 'keydown', (event) => {
      if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
      if (name === 'volume' && openPanel === name && event.target.matches('input')) return
      event.preventDefault(); event.stopPropagation()
      if (openPanel !== name) { panel(name, true, true); return }
      if (name === 'rate') { const items = [...wrapper.querySelectorAll('[data-rate]')], index = items.indexOf(doc.activeElement); const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length; items[next].focus() }
    })
  }
  listen(doc, 'pointerdown', (event) => { if (openPanel && !root.querySelector(`.xp-${openPanel}`).contains(event.target)) panel(openPanel, false) })
  listen(doc, 'pointermove', (event) => { if (dismissedPanel && !root.querySelector(`.xp-${dismissedPanel}`).contains(event.target)) dismissedPanel = '' })
  listen(doc, 'pointerdown', () => { keyboardNavigation = false }, true)
  listen(doc, 'keydown', () => { keyboardNavigation = true }, true)
  listen(root, 'pointermove', showControls)
  listen(root, 'focusin', showControls)
  listen(controls, 'pointerleave', showControls)
  listen(seek, 'input', () => { scrubbing = true; seek.style.setProperty('--played', Number(seek.value) / 10 + '%'); $('[data-current]').textContent = time(Number(seek.value) / 1000 * state.duration); showControls() })
  listen(seek, 'change', () => { scrubbing = false; void act((media) => media.seek(Number(seek.value) / 1000 * state.duration)); showControls() })
  listen(seek, 'pointercancel', () => { scrubbing = false; render(); showControls() })
  listen($('.xp-volume input'), 'input', (event) => { const volume = Number(event.target.value); volumeEdited = true; if (preferences.rememberVolume) savePreferences({ volume, muted: volume > 0 ? false : state.muted }); void act(async (media) => { await media.setVolume(volume); if (volume > 0) await media.setMuted(false) }) })
  listen(settings, 'click', (event) => {
    if (event.target === settings || event.target.closest('[data-action=settings-close]')) setSettings(false)
    const tab = event.target.closest('[data-settings-tab]')
    if (tab) {
      for (const button of root.querySelectorAll('[data-settings-tab]')) button.setAttribute('aria-selected', String(button === tab))
      for (const section of root.querySelectorAll('[data-settings-section]')) section.hidden = section.dataset.settingsSection !== tab.dataset.settingsTab
      resize()
    }
    const preset = event.target.closest('[data-preset]')
    if (preset) changePicture(presets[preset.dataset.preset])
    if (event.target.closest('[data-picture-reset]')) changePicture(defaultPicture)
  })
  listen(settings, 'input', (event) => { const input = event.target.closest('input[data-picture]'); if (input) changePicture({ [input.dataset.picture]: Number(input.value)/100 }) })
  listen(settings, 'change', (event) => {
    const picture = event.target.closest('select[data-picture]')
    if (picture) { changePicture({ [picture.dataset.picture]: picture.value }); return }
    const input = event.target.closest('[data-setting]'); if (!input) return
    const key = input.dataset.setting, patch = { [key]: input.type === 'checkbox' ? input.checked : Number(input.value) }
    if (key === 'rememberVolume' && input.checked) Object.assign(patch, { volume: state.volume, muted: state.muted })
    if (key === 'rememberRate' && input.checked) patch.playbackRate = state.playbackRate
    savePreferences(patch); showControls()
  })
  listen(root, 'keydown', (event) => {
    if (settingsOpen) {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setSettings(false) }
      if (event.key === 'Tab') { const items = [...settings.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled)')].filter(item=>!item.closest('[hidden]')), index = items.indexOf(doc.activeElement); event.preventDefault(); items[(index + (event.shiftKey ? items.length - 1 : 1)) % items.length]?.focus() }
      return
    }
    if (event.key === 'Escape' && openPanel) { event.preventDefault(); event.stopPropagation(); panel(openPanel, false, true); return }
    if (event.target.closest('input,button,select,textarea') || event.ctrlKey || event.metaKey || event.altKey) return
    if (event.code === 'Space' || (event.key === 'Enter' && event.target === stage)) { event.preventDefault(); void togglePlay() }
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); void act((media) => media.seek(Math.max(0, Math.min(state.duration, state.currentTime + (event.key === 'ArrowRight' ? 10 : -10))))) }
    else if (event.key.toLowerCase() === 'm') { event.preventDefault(); void toggleMute() }
  })
  listen(stage, 'click', () => { root.focus({ preventScroll: true }); void togglePlay() })
  listen(win, 'resize', resize); listen(doc, 'scroll', resize, true)
  const observer = new win.ResizeObserver(resize); observer.observe(root); observer.observe(stage)
  let unregisterDispose
  async function destroy() {
    if (destroyed) return
    destroyed = true; reading++
    win.clearTimeout(hideTimer); win.clearTimeout(panelTimer); win.cancelAnimationFrame(layoutFrame)
    observer.disconnect(); unwatch(); unregisterDispose?.(); for (const remove of removers) remove()
    root.remove()
    const current = handle; handle = null
    if (current) await current.close()
  }
  unregisterDispose = sdk.onDispose?.(() => { void destroy() })
  render(); renderSettings()
  const ready = (async () => {
    await new Promise((resolve) => win.requestAnimationFrame(resolve))
    if (destroyed) throw Error('播放器已关闭')
    const area = rectOf(stage)
    if (area.width <= 0 || area.height <= 0) throw Error('播放器容器没有可用尺寸')
    const media = await sdk.createMedia({ url: options.url, type: options.type || 'auto', title: String(options.title || '视频').replace(/[\x00-\x1f\x7f]/g, '').slice(0, 120), rect: area, controls: false, autoplay: options.autoplay !== false, muted: false, radius: 0, pauseIndicator: true })
    if (destroyed) { await media.close(); throw Error('播放器已关闭') }
    handle = media
    for (const event of ['loadedmetadata', 'durationchange', 'timeupdate', 'play', 'playing', 'pause', 'ended', 'volumechange', 'ratechange', 'seeked', 'canplay']) removers.push(media.on(event, (value) => { if (destroyed || handle !== media) return; mediaRevision++; render(value); if (['playing', 'pause', 'ended'].includes(event)) report({ playing: '正在播放', pause: '已暂停', ended: '播放结束' }[event]) }))
    removers.push(media.on('waiting', () => report('正在缓冲…')))
    removers.push(media.on('error', (error) => { report(error?.message || '播放失败'); options.onError?.(error) }))
    await media.setInteractive(false)
    const revision = mediaRevision, value = await media.state()
    if (!destroyed && revision === mediaRevision) render(value)
    resize(); showControls()
    await preferencesReady
    if (!destroyed && handle === media && preferencesLoaded) {
      await applyPicture()
      if (!volumeEdited && preferences.rememberVolume) { await media.setVolume(preferences.volume); if (!volumeEdited) await media.setMuted(preferences.muted) }
      if (!rateEdited && preferences.rememberRate) await media.setPlaybackRate(preferences.playbackRate)
    }
    return controller
  })()
  ready.catch((error) => { if (!destroyed) { report(error.message); options.onError?.(error) } })
  const controller = Object.freeze({ ready, resize, destroy, close: destroy, play: () => act((media) => media.play()), pause: () => act((media) => media.pause()), state: () => ({ ...state, ...(state.picture ? { picture: { ...state.picture } } : {}) }), setTheme: (theme) => { root.dataset.theme = theme === 'light' ? 'light' : 'dark' } })
  return controller
}

const PLAYER_CSS = `
.xp-player{--xp-bg:#10151e;--xp-soft:#263145;--xp-text:#e6edf7;--xp-muted:#8e9db2;--xp-accent:#a4c5ff;display:flex;flex-direction:column;width:100%;height:100%;min-width:0;min-height:0;overflow:hidden;background:#000;color:var(--xp-text);font:12px "Segoe UI","Microsoft YaHei",sans-serif;position:relative;box-sizing:border-box}
.xp-player[data-theme=light]{--xp-bg:#fafbfd;--xp-soft:#e6ebf3;--xp-text:#253146;--xp-muted:#65758a;--xp-accent:#376cdd}
.xp-player *{box-sizing:border-box;min-width:0}.xp-player [hidden]{display:none!important}.xp-stage{flex:1 1 0;min-height:1px;outline:none;background:#000;cursor:pointer}
.xp-player button{display:inline-flex;align-items:center;justify-content:center;flex:none;width:28px;height:28px;min-height:28px;padding:4px;margin:0;border:0;border-radius:5px;background:transparent;color:inherit;font:inherit;line-height:1;cursor:pointer}.xp-player button:hover{background:var(--xp-soft)}.xp-player svg{display:block;width:16px;height:16px;flex:none}.xp-player button:disabled{opacity:.4;cursor:default}.xp-player :focus-visible{outline:2px solid var(--xp-accent);outline-offset:-2px}
.xp-controls{display:flex;align-items:center;gap:7px;flex:none;padding:6px 10px;background:var(--xp-bg);border-top:1px solid #8895aa20;min-width:0}.xp-controls>[data-action=play]{color:var(--xp-accent)}.xp-controls input{min-width:0;margin:0;accent-color:var(--xp-accent);cursor:pointer}.xp-seek{appearance:none;display:block;flex:1;width:0;height:24px;background:transparent;--played:0%}.xp-seek::-webkit-slider-runnable-track{height:2px;border-radius:2px;background:linear-gradient(to right,var(--xp-accent) var(--played),var(--xp-soft) var(--played))}.xp-seek::-webkit-slider-thumb{appearance:none;width:8px;height:8px;border-radius:50%;background:var(--xp-accent);margin-top:-3px}.xp-seek::-moz-range-track{height:2px;background:var(--xp-soft)}.xp-seek::-moz-range-progress{height:2px;background:var(--xp-accent)}.xp-seek::-moz-range-thumb{width:8px;height:8px;border:0;background:var(--xp-accent);border-radius:50%}.xp-time{flex:none;font-size:10px;font-variant-numeric:tabular-nums;white-space:nowrap}.xp-volume,.xp-rate{display:flex;align-items:center;flex:none}.xp-player [data-action=rate]{width:34px;font-size:11px;font-variant-numeric:tabular-nums}
.xp-panel{position:fixed;z-index:3;background:var(--xp-soft);padding:5px;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;border-radius:0}.xp-volume-panel{display:flex;align-items:center;justify-content:center;width:36px;height:112px}.xp-volume-panel input{writing-mode:vertical-lr;direction:rtl;width:20px;height:100%;min-height:0}.xp-rate-panel{display:flex;flex-direction:column;gap:2px;width:60px;max-width:calc(100vw - 8px)}.xp-rate-panel button{width:100%;height:26px;min-height:26px}.xp-rate-panel [aria-checked=true]{background:var(--xp-accent);color:var(--xp-bg)}
.xp-settings{position:fixed;inset:0;z-index:5;display:grid;grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(0,1fr);place-items:center;padding:12px;min-height:0;min-width:0}.xp-settings-box{width:320px;max-width:100%;max-height:100%;min-height:0;overflow:auto;overscroll-behavior:contain;background:var(--xp-bg);padding:16px;border:1px solid var(--xp-soft);border-radius:0;outline:none}.xp-settings-title{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px}.xp-settings-title strong{font-size:14px}.xp-settings label{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 0;line-height:1.5}.xp-settings input{flex:none;accent-color:var(--xp-accent)}.xp-settings select{max-width:90px;border:1px solid var(--xp-soft);border-radius:4px;padding:4px;background:var(--xp-bg);color:var(--xp-text)}.xp-settings-note,.xp-settings-error{font-size:11px;line-height:1.7;color:var(--xp-muted);overflow-wrap:anywhere;margin:10px 0 0}.xp-settings-error{color:#e77d7d}.xp-status{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.xp-player[data-controls-hidden=true] .xp-controls{height:0;padding-top:0;padding-bottom:0;border:0;overflow:hidden;visibility:hidden}
.xp-settings-box{width:360px}.xp-settings-tabs{display:flex;gap:4px;padding:3px;background:var(--xp-soft);border-radius:6px;margin:0 0 12px}.xp-settings-tabs button{width:auto;flex:1;height:30px}.xp-settings-tabs [aria-selected=true]{background:var(--xp-bg);color:var(--xp-accent)}.xp-settings select{max-width:126px}.xp-picture-heading{display:flex;align-items:center;justify-content:space-between;margin:16px 0 6px;color:var(--xp-muted)}.xp-picture-heading button{width:auto;font-size:11px;color:var(--xp-accent)}.xp-presets{display:flex;gap:8px;margin-bottom:10px}.xp-presets button{flex:1;width:auto;height:30px;border:1px solid var(--xp-soft)}.xp-presets [aria-pressed=true]{border-color:var(--xp-accent);color:var(--xp-accent);background:var(--xp-soft)}.xp-settings .xp-picture-slider{display:grid;grid-template-columns:42px minmax(0,1fr) 50px;gap:8px;padding:9px 0;font-size:11px}.xp-picture-slider input{width:100%;margin:0;min-width:0;height:20px}.xp-picture-slider output{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}.xp-temperature-scale{display:flex;justify-content:space-between;margin:0 58px 4px 50px;font-size:10px;color:var(--xp-muted)}
@media(max-width:480px){.xp-controls{padding:5px 6px;gap:4px}}@media(max-width:280px){.xp-controls{padding:4px;gap:2px}.xp-controls button{width:24px;min-height:24px;height:24px}.xp-player [data-action=rate]{width:28px;font-size:10px}.xp-total{display:none}.xp-time{font-size:9px}.xp-settings{padding:6px}.xp-settings-box{padding:10px}.xp-settings label{gap:6px;flex-wrap:wrap}}
`
