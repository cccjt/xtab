import fs from 'node:fs'

/**
 * 组件目录在生产由服务端初始化配置下发；测试使用仓库内夹具，
 * 不读取同级后端仓库，保证打包和 CI 只检出本仓库即可运行。
 */
const file = new URL('./fixtures/component-catalog.json', import.meta.url)
;(globalThis as unknown as { __XTAB_CATALOG: unknown }).__XTAB_CATALOG = JSON.parse(fs.readFileSync(file, 'utf8'))
