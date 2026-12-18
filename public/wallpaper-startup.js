/* 扩展 CSP 允许的本地阻塞脚本：只恢复可丢弃的绘制缓存，不读取或修改桌面配置。 */
;(() => {
  const key = 'xtab:wallpaper-paint:v1'
  const style = document.documentElement.style
  // 远程壁纸无法在首帧取色；深色兜底比浅灰更接近桌面与视频画面。
  const fallback = '#101215'
  const limit = 256 * 1024
  let covered = false
  let hideTimer

  /** 仅接受小型 JPEG、已保存的封面地址或纯 CSS 颜色/渐变，避免写入任意样式。 */
  function validBackground(value) {
    return (
      typeof value === 'string' &&
      value.length <= limit &&
      (/^url\("data:image\/jpeg;base64,[A-Za-z0-9+/=]+"\)$/.test(value) ||
        /^url\("https:\/\/[^\s"'()\\]{1,2048}"\)$/.test(value) ||
        (value.length < 4096 &&
          /^[#a-z0-9\s.,%()+-]+$/i.test(value) &&
          !/(?:url|var|image|paint)\s*\(/i.test(value) &&
          CSS.supports('background', value)))
    )
  }
  /** 配额不足、存储损坏或隐私模式不影响正常桌面启动。 */
  function read() {
    try {
      const raw = localStorage.getItem(key)
      if (!raw || raw.length > limit + 16384) return
      const value = JSON.parse(raw)
      if (
        value &&
        typeof value.owner === 'string' &&
        typeof value.source === 'string' &&
        typeof value.token === 'string' &&
        value.token &&
        Number.isFinite(value.type) &&
        (value.background === '' || validBackground(value.background)) &&
        /^#[0-9a-f]{6}$/i.test(value.color) &&
        Number.isFinite(value.blur) &&
        value.blur >= 0 &&
        value.blur <= 100 &&
        Number.isFinite(value.mask) &&
        value.mask >= 0 &&
        value.mask <= 1
      )
        return value
    } catch {
      /* 缓存不可读时使用入口底色。 */
    }
  }
  /** 预览置于真实壁纸下面，解码期间不覆盖桌面或阻塞交互。 */
  function paint(value) {
    clearTimeout(hideTimer)
    hideTimer = undefined
    style.setProperty('--startup-wallpaper', value?.background || 'none')
    style.setProperty('--startup-color', value?.color || fallback)
    style.setProperty('--startup-blur', `${value?.blur || 0}px`)
    style.setProperty('--startup-mask', String(value?.mask || 0))
  }
  /** 同一槽位覆盖；只有当前选择的租约能够发布画面，防止迟到解码回写。 */
  function write(value) {
    try {
      localStorage.setItem(key, JSON.stringify(value))
    } catch {
      /* 绘制不依赖持久化成功。 */
    }
    if (!covered) paint(value)
  }
  const initial = read()
  if (initial?.background) paint(initial)
  window.__XTAB_WALLPAPER_PAINT__ = {
    /** 账号切换清除旧画面；同账号换图保留当前背景，直到新图成功。 */
    begin(owner, source, type) {
      clearTimeout(hideTimer)
      hideTimer = undefined
      const previous = read()
      covered = false
      if (previous?.owner === owner && previous.source === source && previous.type === type) {
        paint(previous)
        return previous.token
      }
      if (previous?.owner !== owner) paint()
      const token = crypto.randomUUID()
      try {
        localStorage.setItem(key, JSON.stringify({ owner, source, type, token, background: '', color: fallback, blur: 0, mask: 0 }))
      } catch {
        return ''
      }
      return token
    },
    /** 从已解码图片/视频首帧生成限尺寸缩略图，不再下载媒体，不保存 blob 临时地址。 */
    save(token, media, background, blur, mask) {
      try {
        const value = read()
        if (!token || value?.token !== token) return
        if (value.type === 3) {
          if (validBackground(background)) value.background = background
        } else if (media) {
          // 每次媒体缓存完成都重新截帧；截帧失败时保留已有封面，首帧仍有画面。
          const width = media?.videoWidth || media?.naturalWidth
          const height = media?.videoHeight || media?.naturalHeight
          if (width && height) {
            const canvas = document.createElement('canvas')
            const ratio = Math.min(1, 640 / Math.max(width, height))
            canvas.width = Math.max(1, Math.round(width * ratio))
            canvas.height = Math.max(1, Math.round(height * ratio))
            const context = canvas.getContext('2d')
            if (context) {
              context.fillStyle = fallback
              context.fillRect(0, 0, canvas.width, canvas.height)
              context.drawImage(media, 0, 0, canvas.width, canvas.height)
              const image = canvas.toDataURL('image/jpeg', 0.8)
              const thumbnail = `url("${image}")`
              if (validBackground(thumbnail)) {
                value.background = thumbnail
                // 缩到一像素取得平均底色，JPEG 解码前也不会露出浅色画布。
                context.drawImage(canvas, 0, 0, canvas.width, canvas.height, 0, 0, 1, 1)
                value.color =
                  '#' +
                  Array.from(context.getImageData(0, 0, 1, 1).data)
                    .slice(0, 3)
                    .map((channel) => channel.toString(16).padStart(2, '0'))
                    .join('')
              }
            }
          }
        }
        value.blur = Math.max(0, Math.min(100, Number(blur) || 0))
        value.mask = Math.max(0, Math.min(1, Number(mask) || 0))
        write(value)
      } catch {
        /* 跨域画布/空间不足仅跳过预览，不影响原壁纸。 */
      }
    },
    /** 记录可直接用于首帧的远程封面；本地缩略图已存在时不覆盖。 */
    cover(token, url) {
      try {
        const value = read()
        if (!token || value?.token !== token || value.type === 3) return
        if (value.background.startsWith('url("data:')) return
        const background = `url(${JSON.stringify(String(url || ''))})`
        if (!validBackground(background)) return
        value.background = background
        write(value)
      } catch {
        /* 封面不可用不影响首帧深色底和正常壁纸加载。 */
      }
    },
    /** 仅更新绘制效果，不重新解码或复制完整媒体。 */
    effects(token, blur, mask) {
      this.save(token, undefined, '', blur, mask)
    },
    /** 真实壁纸淡入期间保留预览垫底，过渡结束再撤掉画面。 */
    hide() {
      covered = true
      clearTimeout(hideTimer)
      hideTimer = setTimeout(() => {
        hideTimer = undefined
        style.setProperty('--startup-wallpaper', 'none')
      }, 680)
    },
    /** 视频换成实际播放节点时，先用已准备的封面/首帧承接解码空档。 */
    show() {
      covered = false
      paint(read())
    },
    /** 清缓存同时撤销租约，旧异步任务不能重新创建预览。 */
    clear() {
      covered = false
      try {
        localStorage.removeItem(key)
      } catch {
        /* 禁用存储时仍清除画面。 */
      }
      paint()
    },
  }
})()
