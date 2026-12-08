import { it, expect } from 'vitest'
import { mkdtemp, writeFile, mkdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash, generateKeyPairSync } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { verifyIndex } from '../src/component-updates/manifest'
import { index, release } from './helpers/component-update-fixture'

it('发布工具要求显式密钥与先就绪的摘要资源，输出可由运行时验证', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'xtab-index-'))
  try {
    const pair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
    const descriptor = '{"schema":1}'
    const hash = createHash('sha256').update(descriptor).digest('hex')
    const input = index([
      release('weather', '2.0.0', { sha256: hash, descriptorUrl: `https://xtab.ycwlsoft.com/component-assets/v1/${hash}/descriptor.json` }),
    ])
    await writeFile(join(dir, 'releases.json'), JSON.stringify(input))
    const args = [
      'tools/build-component-index.mjs',
      '--input',
      join(dir, 'releases.json'),
      '--assets',
      join(dir, 'assets'),
      '--key-id',
      'fixture',
      '--output',
      join(dir, 'index.json'),
    ]
    const run = (more: string[] = []) =>
      execFileSync(process.execPath, [...args, ...more], {
        encoding: 'utf8',
        env: { ...process.env, XTAB_COMPONENT_SIGNING_KEY_PEM: '' },
        stdio: 'pipe',
      })
    expect(() => run()).toThrow()
    await writeFile(join(dir, 'key.pem'), pair.privateKey.export({ type: 'pkcs8', format: 'pem' }))
    const keyArgs = ['--key-file', join(dir, 'key.pem')]
    expect(() => run(keyArgs)).toThrow()
    await mkdir(join(dir, 'assets', hash), { recursive: true })
    await writeFile(join(dir, 'assets', hash, 'descriptor.json'), descriptor)
    expect(run(keyArgs)).toContain('1')
    const envelope = JSON.parse(await readFile(join(dir, 'index.json'), 'utf8'))
    expect(await verifyIndex(envelope, [{ keyId: 'fixture', jwk: pair.publicKey.export({ format: 'jwk' }) }], 0)).toEqual(input)
    await writeFile(join(dir, 'assets', hash, 'descriptor.json'), 'corrupt')
    expect(() => run(keyArgs)).toThrow()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
