import { readFile, writeFile, rename, realpath } from 'node:fs/promises'
import { resolve, relative, isAbsolute, sep } from 'node:path'
import { createHash, createPrivateKey, sign } from 'node:crypto'
import { parseArgs } from 'node:util'

/** 离线发布入口：资源先就绪，最后原子生成签名索引；不连接服务器。 */
async function main() {
  const { values } = parseArgs({
    options: {
      input: { type: 'string' },
      assets: { type: 'string' },
      'key-file': { type: 'string' },
      'key-id': { type: 'string' },
      output: { type: 'string' },
    },
    strict: true,
  })
  if (!values.input || !values.assets || !values.output || !values['key-id']) throw new Error('需要 --input、--assets、--key-id、--output')
  const pem = values['key-file'] ? await readFile(values['key-file'], 'utf8') : process.env.XTAB_COMPONENT_SIGNING_KEY_PEM
  if (!pem) throw new Error('请显式提供外部私钥文件或 CI secret')
  const key = createPrivateKey(pem)
  if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') throw new Error('签名密钥必须是 ECDSA P-256')
  const raw = await readFile(values.input, 'utf8')
  if (Buffer.byteLength(raw) > 256 * 1024) throw new Error('发布数据过大')
  const index = JSON.parse(raw)
  if (
    index.schema !== 1 ||
    index.channel !== 'stable' ||
    !Number.isSafeInteger(index.revision) ||
    index.revision < 1 ||
    typeof index.publishedAt !== 'string' ||
    !Number.isFinite(Date.parse(index.publishedAt)) ||
    !Array.isArray(index.components) ||
    index.components.length > 200
  )
    throw new Error('无效发布协议')
  const assets = await realpath(values.assets)
  const seen = new Set()
  const rollbacks = new Set()
  const version = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/
  for (const item of index.components) {
    const prefix = `https://xtab.ycwlsoft.com/component-assets/v1/${item.sha256}/`
    if (
      !/^[a-z][a-z0-9-]{0,63}$/.test(item.id) ||
      !version.test(item.version) ||
      !/^[a-f0-9]{64}$/.test(item.sha256) ||
      typeof item.descriptorUrl !== 'string' ||
      !item.descriptorUrl.startsWith(prefix) ||
      !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}\.json$/.test(item.descriptorUrl.slice(prefix.length)) ||
      !Number.isSafeInteger(item.minSdk) ||
      item.minSdk < 1 ||
      !Number.isSafeInteger(item.maxSdk) ||
      item.maxSdk < item.minSdk ||
      item.maxSdk > 1000000 ||
      !item.dependencies ||
      typeof item.dependencies !== 'object' ||
      Array.isArray(item.dependencies) ||
      Object.keys(item.dependencies).length > 32 ||
      Object.entries(item.dependencies).some(([id, v]) => !/^[a-z][a-z0-9-]{0,63}$/.test(id) || id === item.id || !version.test(v))
    )
      throw new Error('无效组件发布描述')
    const id = item.id + '@' + item.version
    if (seen.has(id)) throw new Error('重复发布版本')
    seen.add(id)
    // 回滚声明必须唯一且只针对比目标更高的稳定版本。
    if (item.rollbackFrom !== undefined) {
      if (!Array.isArray(item.rollbackFrom) || item.rollbackFrom.length > 32) throw new Error('无效回滚声明')
      for (const from of item.rollbackFrom) {
        if (typeof from !== 'string' || !version.test(from)) throw new Error('无效回滚版本')
        const left = from.split('.').map(Number),
          right = item.version.split('.').map(Number)
        const difference = left.map((part, i) => part - right[i]).find((part) => part !== 0) ?? 0
        const key = item.id + '@' + from
        if (difference <= 0 || rollbacks.has(key)) throw new Error('歧义回滚声明')
        rollbacks.add(key)
      }
    }
    // realpath 同时约束符号链接，发布索引只能引用指定资源目录内的实际文件。
    const artifact = await realpath(resolve(assets, item.sha256, item.descriptorUrl.slice(prefix.length)))
    const rel = relative(assets, artifact)
    if (isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep)) throw new Error('资源越界')
    if (
      createHash('sha256')
        .update(await readFile(artifact))
        .digest('hex') !== item.sha256
    )
      throw new Error('资源摘要不匹配')
  }
  const payload = Buffer.from(JSON.stringify(index))
  const envelope = {
    keyId: values['key-id'],
    algorithm: 'ECDSA-P256-SHA256',
    payload: payload.toString('base64url'),
    signature: sign('sha256', payload, { key, dsaEncoding: 'ieee-p1363' }).toString('base64url'),
  }
  const output = JSON.stringify(envelope) + '\n'
  if (Buffer.byteLength(output) > 256 * 1024) throw new Error('签名信封超过 256 KiB')
  if ([values.input, values['key-file']].filter(Boolean).some((path) => resolve(path) === resolve(values.output)))
    throw new Error('输出不能覆盖输入或密钥')
  const temporary = values.output + '.tmp'
  await writeFile(temporary, output, { flag: 'wx' })
  await rename(temporary, values.output)
  console.log(`已验证 ${index.components.length} 条本地资源并生成签名索引；部署时先上传摘要资源，再切换索引。`)
}
main().catch((error) => {
  console.error('清单生成失败：' + error.message)
  process.exitCode = 1
})
