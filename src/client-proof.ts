import { version } from '../package.json'

// 此 key 随公开客户端分发，仅用于协议完整性；绝不复用服务端私有媒体签名密钥。
const PROTOCOL_KEY = 'qGxM4ZzIUjSrwizVsejg3McD2oxCoYB2TbKEQUn/r6U='
const AAD = 'xtab:wallpaper-ticket:v1:POST:/xtab/wallpapers/official/ticket'
let key: Promise<CryptoKey> | undefined

/** 扩展读取实际安装清单版本，网页版使用构建版本，避免包版本与清单暂未同步时误报。 */
function clientVersion(): string {
  return globalThis.chrome?.runtime?.getManifest?.().version || version
}

/** 编码小型凭证，不产生 URL 中需要转义的字符或填充符。 */
function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

/** 每次领票重新生成 IV 和 nonce，版本来自实际构建，避免按安装 ID 或逐版本登记。 */
export async function createWallpaperProof(fingerprint: string): Promise<string> {
  if (!/^[0-9a-f]{32}$/.test(fingerprint)) throw Error('客户端标识无效')
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')
  key ??= crypto.subtle
    .importKey(
      'raw',
      Uint8Array.from(atob(PROTOCOL_KEY), (c) => c.charCodeAt(0)),
      'AES-GCM',
      false,
      ['encrypt'],
    )
    .catch((error) => {
      key = undefined
      throw error
    })
  const payload = JSON.stringify({ version: clientVersion(), timestamp: Math.floor(Date.now() / 1000), nonce, fingerprint })
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(AAD), tagLength: 128 },
    await key,
    new TextEncoder().encode(payload),
  )
  return `v1.${base64url(iv)}.${base64url(new Uint8Array(ciphertext))}`
}
