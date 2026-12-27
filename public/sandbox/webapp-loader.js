/* 静态 Web 应用加载器：不引入宿主 SDK，从本机组件包读取构建产物并在不透明源沙箱中按普通浏览器环境启动。 */
;(() => {
  // Web 应用默认禁止浏览器原生右键菜单（含输入框与组件内 stopPropagation），自绘菜单仍可收到事件。
  window.addEventListener('contextmenu', (event) => event.preventDefault(), true)
  const IMPORT_MAP_PREFIX = 'xtab-app:/'
  // 交给运行时拦截器识别并映射回 blob URL 的合成基址；.invalid 顶级域不会产生真实网络访问。
  const SYNTHETIC_BASE = 'https://xtab.invalid/'
  const MIME = {
    html: 'text/html; charset=utf-8',
    htm: 'text/html; charset=utf-8',
    js: 'text/javascript; charset=utf-8',
    mjs: 'text/javascript; charset=utf-8',
    css: 'text/css; charset=utf-8',
    json: 'application/json; charset=utf-8',
    svg: 'image/svg+xml',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    gif: 'image/gif',
    ico: 'image/x-icon',
    woff: 'font/woff',
    woff2: 'font/woff2',
    ttf: 'font/ttf',
    otf: 'font/otf',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    mp4: 'video/mp4',
    webm: 'video/webm',
    wasm: 'application/wasm',
  }

  let run = ''
  let started = false
  const pending = new Map()
  let serial = 0
  const unresolvedNonImport = []
  let fixDynamicResource = null

  function send(type, value = {}) {
    parent.postMessage({ type: 'xtab-webapp:' + type, run, ...value }, '*')
  }
  function fail(error) {
    send('error', { message: String(error?.message || error), stack: error?.stack || '' })
  }
  function rpc(action, params = {}) {
    return new Promise((resolve, reject) => {
      const id = String(++serial)
      pending.set(id, { resolve, reject })
      parent.postMessage({ type: 'xtab-webapp:rpc', run, id, action, params }, '*')
    })
  }
  window.addEventListener('message', (event) => {
    if (event.source !== parent) return
    const message = event.data
    if (!message || typeof message !== 'object') return
    if (message.type === 'xtab-webapp:rpcResult') {
      if (run && message.run !== run) return
      const task = pending.get(message.id)
      if (!task) return
      pending.delete(message.id)
      if (message.error) task.reject(Error(message.error))
      else task.resolve(message.value)
      return
    }
    if (message.type === 'xtab-webapp:init' && !started) {
      run = String(message.run || '')
      if (!run) {
        fail(Error('缺少运行标识'))
        return
      }
      started = true
      start(message).catch(fail)
    }
  })
  window.addEventListener('error', (event) => {
    fail(event.error || event.message || '脚本错误')
  })
  window.addEventListener('unhandledrejection', (event) => {
    fail(event.reason || '未处理的 Promise 拒绝')
  })

  function mimeOf(path) {
    const ext = /\.([A-Za-z0-9]+)$/.exec(path)?.[1]?.toLowerCase() || ''
    return MIME[ext] || 'application/octet-stream'
  }
  function isScript(path) {
    return /\.(?:m?js)$/i.test(path)
  }
  function isStyle(path) {
    return /\.css$/i.test(path)
  }
  function isHtml(path) {
    return /\.html?$/i.test(path)
  }
  function bytesFromBase64(text) {
    const binary = atob(text)
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
    return bytes
  }
  function textFromBytes(bytes) {
    return new TextDecoder('utf-8').decode(bytes)
  }
  function normalizeRelative(fromPath, ref) {
    const clean = ref.replace(/\\/g, '/')
    const dir = fromPath.includes('/') ? fromPath.slice(0, fromPath.lastIndexOf('/')) : ''
    const parts = (dir ? dir.split('/') : []).concat(clean.split('/'))
    const output = []
    for (const part of parts) {
      if (!part || part === '.') continue
      if (part === '..') output.pop()
      else output.push(part)
    }
    return output.join('/')
  }
  function stripSuffix(ref) {
    return ref.split('#')[0].split('?')[0]
  }
  function resolveRef(fromPath, rawRef, files, preferRootFirst = false) {
    if (typeof rawRef !== 'string') return null
    const ref = rawRef.trim()
    if (!ref || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(ref)) return null
    let clean = stripSuffix(ref)
    try {
      clean = decodeURIComponent(clean)
    } catch {
      return null
    }
    const candidates = []
    if (clean.startsWith('/')) candidates.push(clean.replace(/^\/+/, ''))
    else if (clean.startsWith('./') || clean.startsWith('../')) candidates.push(normalizeRelative(fromPath, clean))
    else if (preferRootFirst) candidates.push(clean, normalizeRelative(fromPath, clean))
    else candidates.push(normalizeRelative(fromPath, clean), clean)
    for (const candidate of candidates) {
      const path = candidate.replace(/^\/+/, '')
      if (files.has(path)) return path
    }
    return null
  }

  /** 在应用脚本执行前注入本地存储透明兼容层，读写保持 Storage 的同步语义。 */
  async function installStorage(initial, persist, name) {
    const data = new Map(Object.entries(initial || {}))
    const LIMIT = 5 * 1024 * 1024
    function size() {
      let total = 0
      for (const [key, value] of data) total += key.length + value.length
      return total
    }
    const api = {
      getItem(key) {
        key = String(key)
        return data.has(key) ? data.get(key) : null
      },
      setItem(key, value) {
        key = String(key)
        value = String(value)
        const previous = data.has(key) ? data.get(key) : null
        const grow = key.length + value.length - (previous === null ? 0 : key.length + previous.length)
        if (size() + grow > LIMIT) throw new DOMException(name + ' 超出配额', 'QuotaExceededError')
        data.set(key, value)
        persist({ action: 'set', key, value })
      },
      removeItem(key) {
        key = String(key)
        if (!data.delete(key)) return
        persist({ action: 'remove', key })
      },
      clear() {
        data.clear()
        persist({ action: 'clear' })
      },
      key(index) {
        return Array.from(data.keys())[Number(index)] ?? null
      },
      get length() {
        return data.size
      },
    }
    const proxy = new Proxy(api, {
      get(target, prop) {
        if (prop in target) return typeof target[prop] === 'function' ? target[prop].bind(target) : target[prop]
        if (typeof prop === 'string' && data.has(prop)) return data.get(prop)
        return undefined
      },
      set(target, prop, value) {
        if (typeof prop === 'string') target.setItem(prop, value)
        return true
      },
      deleteProperty(target, prop) {
        if (typeof prop === 'string') target.removeItem(prop)
        return true
      },
      ownKeys() {
        return Array.from(new Set([...Object.keys(api), ...data.keys()]))
      },
      getOwnPropertyDescriptor(target, prop) {
        if (typeof prop === 'string' && data.has(prop)) {
          return { configurable: true, enumerable: true, writable: true, value: data.get(prop) }
        }
        return Reflect.getOwnPropertyDescriptor(target, prop)
      },
    })
    let installed = false
    try {
      Object.defineProperty(window, name, { configurable: true, get: () => proxy })
      installed = window[name] === proxy
    } catch {
      installed = false
    }
    if (!installed) throw Error('无法安装 ' + name + ' 兼容层')
  }

  function rewriteCss(cssPath, text, files, blobUrls) {
    return text.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (match, quote, ref) => {
      const target = resolveRef(cssPath, ref, files, false)
      const url = target ? blobUrls.get(target) : null
      return url ? 'url("' + url + '")' : match
    })
  }

  function rewriteJsText(jsPath, text, files, blobUrls, jsReady, deferUnknown) {
    // 保护 Vite 的 __vite__mapDeps 依赖数组：保留原始相对路径，交给运行时链接拦截器
    // 在 helper 完成 .css 后缀判断与 URL 解析之后再映射为 blob URL。
    const protectedBlocks = []
    let output = text.replace(/\bm\.f=\[[^\]]*\]/g, (match) => {
      const token = '\u0000MAPDEPS' + protectedBlocks.length + '\u0000'
      protectedBlocks.push(match)
      return token
    })
    // 0) base './' 产物常用 new URL("asset", import.meta.url)；直接替换为已就绪的 blob URL。
    output = output.replace(/new URL\(\s*(["'])([^"'\n]+)\1\s*,\s*import\.meta\.url\s*\)/g, (match, quote, ref) => {
      const target = resolveRef(jsPath, ref, files, false)
      const url = target && !isScript(target) ? blobUrls.get(target) : null
      return url ? 'new URL(' + JSON.stringify(url) + ')' : match
    })
    // 1) import/export 说明符改为稳定的虚拟说明符，后续由 import map 映射到 blob URL，解决 chunk 循环依赖。
    output = output.replace(/(\bfrom\s*|\bimport\s*\(\s*|\bimport\s*)(["'])([^"'\n]+)\2/g, (match, prefix, quote, ref) => {
      const target = resolveRef(jsPath, ref, files, true)
      if (!target || !isScript(target)) return match
      return prefix + quote + IMPORT_MAP_PREFIX + target + quote
    })
    // 1.5) 仍留在代码里的 import.meta.url 改为当前模块在包内的合成位置，供 Vite 预加载 helper 解析相对依赖。
    output = output.replace(/\bimport\.meta\.url\b/g, JSON.stringify(SYNTHETIC_BASE + jsPath))
    // 2) 其余字符串字面量中的包内路径改为已创建的 blob URL（资源/CSS/已就绪的 JS chunk）。
    let blocked = false
    output = output.replace(/(["'])([^"'\n\\]*(?:\\.[^"'\n\\]*)*)\1/g, (match, quote, ref) => {
      if (!ref || ref.startsWith(IMPORT_MAP_PREFIX) || /^(?:blob:|data:)/.test(ref)) return match
      // 只处理显式的根路径/相对路径；像 Vite __vite__mapDeps 这类裸路径交给运行时链接拦截处理，
      // 且保留其 .css 后缀判断与 "/"+dep 拼接语义。
      if (!/^(?:\/|\.\.?\/)/.test(ref)) return match
      const target = resolveRef(jsPath, ref, files, true)
      if (!target) return match
      if (isScript(target)) {
        if (jsReady.has(target)) return quote + blobUrls.get(target) + quote
        if (deferUnknown) {
          blocked = true
          return match
        }
        // 非 import 上下文的循环引用无法用 import map 还原为可加载 URL，仅作降级记录。
        unresolvedNonImport.push({ from: jsPath, ref, target })
        return quote + IMPORT_MAP_PREFIX + target + quote
      }
      const url = blobUrls.get(target)
      return url ? quote + url + quote : match
    })
    if (blocked) return null
    // 还原受保护的 Vite 依赖数组。
    output = output.replace(/\u0000MAPDEPS(\d+)\u0000/g, (match, index) => protectedBlocks[Number(index)] ?? match)
    return output
  }

  async function start(message) {
    const init = { entry: 'index.html', baseUrl: '', storageKey: 'default', ...message }
    const entryPath = String(init.entry || 'index.html').replace(/^\.?\//, '')
    const list = Array.isArray(init.files) ? init.files.map((item) => (typeof item === 'string' ? item : item?.path)).filter(Boolean) : []
    if (!list.length) throw Error('初始化消息缺少文件清单')
    send('progress', { stage: 'read' })

    const files = new Map()
    for (const path of list) {
      const base64 = await rpc('readFile', { path })
      files.set(path.replace(/^\.?\//, ''), bytesFromBase64(base64))
    }
    if (!files.has(entryPath)) throw Error('组件包缺少入口文件 ' + entryPath)

    const blobUrls = new Map()
    const jsReady = new Set()
    const createBlobUrl = (path, parts, type) => {
      if (!blobUrls.has(path)) blobUrls.set(path, URL.createObjectURL(new Blob(parts, { type })))
    }

    // <base> 需在应用请求相对地址前生效；只接受 http/https 地址。
    if (init.baseUrl) {
      try {
        const base = new URL(String(init.baseUrl))
        if (!['http:', 'https:'].includes(base.protocol)) throw Error('只支持 http/https')
        const node = document.createElement('base')
        node.href = base.href
        document.head.prepend(node)
      } catch (error) {
        throw Error('应用 Base 地址无效：' + (error?.message || error))
      }
    }

    // 1) 二进制/图片/字体/媒体资源先生成 blob URL。
    for (const [path, bytes] of files) {
      if (isScript(path) || isStyle(path) || isHtml(path)) continue
      createBlobUrl(path, [bytes], mimeOf(path))
    }
    // 2) CSS 改写 url() 后生成 blob URL。
    for (const [path, bytes] of files) {
      if (!isStyle(path)) continue
      const rewritten = rewriteCss(path, textFromBytes(bytes), files, blobUrls)
      createBlobUrl(path, [rewritten], 'text/css; charset=utf-8')
    }
    // 3) JS 按“非 import 引用已就绪”顺序生成 blob URL；import 引用通过 import map 解决循环。
    let pendingJs = [...files.keys()].filter(isScript)
    let guard = pendingJs.length + 2
    while (pendingJs.length && guard-- > 0) {
      const next = []
      let progress = false
      for (const path of pendingJs) {
        const rewritten = rewriteJsText(path, textFromBytes(files.get(path)), files, blobUrls, jsReady, true)
        if (rewritten === null) {
          next.push(path)
          continue
        }
        createBlobUrl(path, [rewritten], 'text/javascript; charset=utf-8')
        jsReady.add(path)
        progress = true
      }
      if (!progress && next.length) {
        for (const path of next) {
          const rewritten = rewriteJsText(path, textFromBytes(files.get(path)), files, blobUrls, jsReady, false)
          createBlobUrl(path, [rewritten], 'text/javascript; charset=utf-8')
          jsReady.add(path)
        }
        next.length = 0
      }
      pendingJs = next
    }
    if (!jsReady.has(entryPath) && isScript(entryPath)) throw Error('入口脚本未完成加载准备')
    if (unresolvedNonImport.length) send('warn', { message: '部分非 import 循环引用未能转换为 blob URL', details: unresolvedNonImport })
    // 兼容 Vite preload helper 的 "/"+dep 拼接：它会把已改写的 blob URL 再加前导斜杠。
    fixDynamicResource = (node) => {
      if (!node || node.nodeType !== 1) return true
      const tag = node.localName
      const attr = tag === 'link' ? 'href' : tag === 'script' ? 'src' : ''
      if (!attr) return true
      const rel = (node.getAttribute('rel') || '').toLowerCase()
      const raw = node.getAttribute(attr) || ''
      let fixed = raw
      if (raw.startsWith('/blob:')) fixed = raw.slice(1)
      else if (raw.startsWith(SYNTHETIC_BASE)) {
        const target = raw.slice(SYNTHETIC_BASE.length).split('#')[0].split('?')[0]
        if (blobUrls.has(target)) fixed = blobUrls.get(target)
      } else if (!/^(?:blob:|data:|https?:)/i.test(raw)) {
        const target = resolveRef(entryPath, raw, files, true)
        if (target && blobUrls.has(target)) fixed = blobUrls.get(target)
      }
      if (rel === 'modulepreload' && fixed !== raw) return false
      if (fixed !== raw) node.setAttribute(attr, fixed)
      return true
    }
    const nativeAppendChild = Node.prototype.appendChild
    Node.prototype.appendChild = function patchedAppendChild(child) {
      let keep = true
      if (fixDynamicResource && child && child.nodeType === 1) keep = fixDynamicResource(child)
      if (!keep) return child
      return nativeAppendChild.call(this, child)
    }

    // 3.5) import map 必须早于任何模块脚本执行，把虚拟说明符映射到 blob 模块，支持 chunk 循环依赖。
    const importMap = { imports: {} }
    for (const path of jsReady) importMap.imports[IMPORT_MAP_PREFIX + path] = blobUrls.get(path)
    const importMapScript = document.createElement('script')
    importMapScript.type = 'importmap'
    importMapScript.textContent = JSON.stringify(importMap)
    nativeAppendChild.call(document.head, importMapScript)

    // 4) 解析 index.html：提取模块脚本、样式与 body 结构。
    send('progress', { stage: 'boot' })
    const htmlText = textFromBytes(files.get(entryPath))
    const parsed = new DOMParser().parseFromString(htmlText, 'text/html')
    const scripts = []
    for (const node of [...parsed.querySelectorAll('script')]) {
      const where = parsed.head.contains(node) ? 'head' : 'body'
      const source = node.getAttribute('src')
      if (source) {
        const target = resolveRef(entryPath, source, files, false)
        if (target && isScript(target)) {
          scripts.push({ type: node.getAttribute('type') || '', url: blobUrls.get(target), inline: false, where })
        }
      } else if (node.textContent?.trim()) {
        const type = node.getAttribute('type') || ''
        if (!type || type === 'module' || type === 'text/javascript' || type === 'application/javascript') {
          const code = rewriteJsText(entryPath, node.textContent, files, blobUrls, jsReady, false) || node.textContent
          scripts.push({ type, url: URL.createObjectURL(new Blob([code], { type: 'text/javascript; charset=utf-8' })), inline: true, where })
        }
      }
      node.remove()
    }
    // 收集 stylesheet 链接（Vite 产物通常是 link[rel=stylesheet]）。
    const styleLinks = []
    for (const link of [...parsed.head.querySelectorAll('link')]) {
      const rel = (link.getAttribute('rel') || '').toLowerCase()
      if (rel === 'stylesheet') {
        const href = link.getAttribute('href') || ''
        const target = resolveRef(entryPath, href, files, false)
        if (target && blobUrls.has(target)) {
          const clone = document.createElement('link')
          clone.rel = 'stylesheet'
          clone.href = blobUrls.get(target)
          styleLinks.push(clone)
        }
      }
    }
    const inlineStyles = [...parsed.head.querySelectorAll('style')].map((node) => node.textContent || '')

    // 5) 应用前安装本地存储兼容层，先加载宿主持久化的数据。
    const storageInitial = await rpc('storageLoad', { key: init.storageKey || 'default' })
    const persisted = storageInitial && typeof storageInitial === 'object' ? storageInitial : {}
    await installStorage(persisted, (change) => {
      void rpc('storageWrite', { key: init.storageKey || 'default', name: 'localStorage', ...change }).catch((error) => {
        send('storageError', { message: String(error?.message || error) })
      })
    }, 'localStorage')
    // sessionStorage 只保留当前运行会话内存态。
    await installStorage({}, () => {}, 'sessionStorage')

    // 6) 注入样式与 body 到 #root，然后执行入口脚本。
    for (const cssText of inlineStyles) {
      const style = document.createElement('style')
      style.textContent = cssText
      document.head.append(style)
    }
    for (const link of styleLinks) document.head.append(link)
    if (parsed.body.className) document.body.className = parsed.body.className
    if (parsed.body.getAttribute('style')) document.body.setAttribute('style', parsed.body.getAttribute('style'))
    document.getElementById('root').innerHTML = parsed.body.innerHTML
    send('mountedDom', { scripts: scripts.length })

    const root = document.getElementById('root')
    const painted = new Promise((resolve) => {
      let done = false
      const finish = () => {
        if (done) return
        done = true
        observer.disconnect()
        clearTimeout(timer)
        requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))
      }
      const hasVisible = () =>
        root.childElementCount > 0 &&
        ((root.textContent || '').trim().length > 0 || !!root.querySelector('img,canvas,svg,video,audio,input,button'))
      const observer = new MutationObserver(() => {
        if (hasVisible()) finish()
      })
      observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true })
      const timer = setTimeout(finish, 6000)
      if (hasVisible()) finish()
    })

    // 部分 H5 构建（如 uni-app）会在 head 内联脚本里用 document.write 注入 meta。
    // 脚本在文档加载完成后执行，原生 document.write 会清空当前文档，这里改为把节点安全插入 head/body。
    let writeTarget = 'head'
    const writeIntoDocument = (html) => {
      const text = String(html ?? '')
      if (!text) return
      const template = document.createElement('template')
      template.innerHTML = text
      const target = writeTarget === 'body' ? document.body : document.head
      for (const node of [...template.content.childNodes]) {
        if (node.nodeType === 1 && node.localName === 'script') {
          const script = document.createElement('script')
          for (const attr of [...node.attributes]) script.setAttribute(attr.name, attr.value)
          if (!node.hasAttribute('src')) script.textContent = node.textContent || ''
          target.append(script)
        } else {
          target.append(document.importNode(node, true))
        }
      }
    }
    const patchDocumentWriter = (name, value) => {
      try {
        Object.defineProperty(document, name, { configurable: true, writable: true, value })
        return true
      } catch {
        try {
          document[name] = value
          return true
        } catch {
          return false
        }
      }
    }
    patchDocumentWriter('write', (...parts) => writeIntoDocument(parts.join('')))
    patchDocumentWriter('writeln', (...parts) => writeIntoDocument(parts.join('') + '\n'))

    for (const item of scripts) {
      writeTarget = item.where || 'head'
      const element = document.createElement('script')
      if (item.type === 'module') element.type = 'module'
      else if (item.type) element.type = item.type
      element.src = item.url
      const loaded = await new Promise((resolve) => {
        element.addEventListener('load', () => resolve(true), { once: true })
        element.addEventListener('error', () => resolve(false), { once: true })
        document.body.append(element)
      })
      if (!loaded) throw Error('应用入口脚本加载失败')
    }
    writeTarget = 'body'
    send('ready', { scripts: scripts.length, unresolved: unresolvedNonImport.length })
    await painted
    send('painted', { rootChildren: root.childElementCount, text: (root.textContent || '').slice(0, 200) })
  }
})()
