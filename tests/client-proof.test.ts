import { webcrypto } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'
import { version } from '../package.json'
import { api } from '../src/auth'

vi.mock('../src/auth', () => ({ api: vi.fn(), ApiError: class extends Error {} }))
afterEach(() => {
  vi.resetAllMocks()
  vi.unstubAllGlobals()
  vi.resetModules()
})
const fingerprint = '0123456789abcdef0123456789abcdef'
const aad = 'xtab:wallpaper-ticket:v1:POST:/xtab/wallpapers/official/ticket'
// 公开客户端协议 key，不是后端媒体签名密钥；用独立 Web Crypto 解密实际请求作互通检查。
const protocolKey = 'qGxM4ZzIUjSrwizVsejg3McD2oxCoYB2TbKEQUn/r6U='
export async function decodeProof(proof: string) {
  const [format, iv, encrypted] = proof.split('.')
  expect(format).toBe('v1')
  expect(Buffer.from(iv, 'base64url')).toHaveLength(12)
  const key = await webcrypto.subtle.importKey('raw', Buffer.from(protocolKey, 'base64'), 'AES-GCM', false, ['decrypt'])
  const plain = await webcrypto.subtle.decrypt(
    { name: 'AES-GCM', iv: Buffer.from(iv, 'base64url'), additionalData: new TextEncoder().encode(aad), tagLength: 128 },
    key,
    Buffer.from(encrypted, 'base64url'),
  )
  return JSON.parse(new TextDecoder().decode(plain))
}

it('实际领票发送带版本和时效的 AES-GCM 凭证，不发送可绕过的裸指纹', async () => {
  vi.stubGlobal('localStorage', { getItem: () => fingerprint })
  vi.mocked(api).mockImplementation(async (path) =>
    path.endsWith('/ticket') ? { ticket: 'ok', expires: Date.now() / 1000 + 1800 } : { data: [], count: 0 },
  )
  const { wallpaperService } = await import('../src/wallpaper-service')
  await wallpaperService({ action: 'official' })
  const body = vi.mocked(api).mock.calls.find(([path]) => path.endsWith('/ticket'))![2] as { proof: string }
  expect(Object.keys(body)).toEqual(['proof'])
  const value = await decodeProof(body.proof)
  expect(value).toMatchObject({ version, fingerprint })
  expect(value.nonce).toMatch(/^[0-9a-f]{32}$/)
  expect(Math.abs(value.timestamp - Date.now() / 1000)).toBeLessThan(5)
})

it('失败后的重领使用不同 IV 和 nonce，保持同一持久指纹', async () => {
  vi.stubGlobal('localStorage', { getItem: () => fingerprint })
  vi.mocked(api).mockRejectedValue(Error('offline'))
  const { wallpaperService } = await import('../src/wallpaper-service')
  await expect(wallpaperService({ action: 'official' })).rejects.toThrow('offline')
  await expect(wallpaperService({ action: 'official' })).rejects.toThrow('offline')
  const bodies = vi.mocked(api).mock.calls.map((call) => call[2] as { proof: string })
  expect(bodies[0].proof).toEqual(expect.any(String))
  expect(bodies[0].proof).not.toEqual(bodies[1].proof)
  const a = await decodeProof(bodies[0].proof),
    b = await decodeProof(bodies[1].proof)
  expect(a.fingerprint).toBe(b.fingerprint)
  expect(a.nonce).not.toBe(b.nonce)
})

it('扩展凭证使用实际安装清单的版本号', async () => {
  vi.stubGlobal('chrome', { runtime: { getManifest: () => ({ version: '1.2.34' }) } })
  const { createWallpaperProof } = await import('../src/client-proof')
  expect(await decodeProof(await createWallpaperProof(fingerprint))).toMatchObject({ version: '1.2.34' })
})
