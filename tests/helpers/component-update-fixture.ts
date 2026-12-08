import { webcrypto } from 'node:crypto'
import type { ComponentIndex, ComponentRelease, SignedIndex, TrustedKey } from '../../src/component-updates/types'

export const hash = 'a'.repeat(64)
/** 发布数据固定为无代码的签名清单，测试私钥只驻留内存。 */
export function release(id = 'weather', version = '2.0.0', extra: Partial<ComponentRelease> = {}): ComponentRelease {
  return {
    id,
    version,
    sha256: hash,
    descriptorUrl: `https://xtab.ycwlsoft.com/component-assets/v1/${hash}/descriptor.json`,
    minSdk: 1,
    maxSdk: 1,
    dependencies: {},
    ...extra,
  }
}
export function index(components: ComponentRelease[] = [release()], revision = 1): ComponentIndex {
  return { schema: 1, channel: 'stable', revision, publishedAt: '2026-12-08T00:00:00Z', components }
}
/** 同时验证 Node 发布签名与浏览器验签的标准 P1363 格式。 */
export async function signingFixture() {
  const pair = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const key: TrustedKey = { keyId: 'test-only', jwk: await webcrypto.subtle.exportKey('jwk', pair.publicKey) }
  return {
    key,
    async sign(value: unknown): Promise<SignedIndex> {
      const payload = Buffer.from(JSON.stringify(value))
      const signature = await webcrypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, payload)
      return {
        keyId: key.keyId,
        algorithm: 'ECDSA-P256-SHA256',
        payload: payload.toString('base64url'),
        signature: Buffer.from(signature).toString('base64url'),
      }
    },
  }
}
