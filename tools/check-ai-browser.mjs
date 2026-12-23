/** 使用独立临时浏览器配置实测 AI 开发端口，不访问用户日常浏览器数据。
 * node tools/check-ai-browser.mjs [Chromium/Edge executable]
 */
import http from 'node:http'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { build } = createRequire(require.resolve('vite/package.json'))('esbuild')

const executable = process.argv[2] || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'xtab-ai-browser-check-'))
const extension = path.join(root, 'extension')
await fs.mkdir(extension)
let finish
const report = new Promise((resolve) => {
  finish = resolve
})
const server = http.createServer(async (req, res) => {
  if (req.url === '/report' && req.method === 'POST') {
    let data = ''
    for await (const chunk of req) data += chunk
    finish(JSON.parse(data))
    res.end('ok')
  } else if (req.url === '/data') {
    res.setHeader('Content-Type', 'application/json')
    res.end('{"crawler":true}')
  } else {
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.end(
      '<!doctype html><title>AI browser fixture</title><h1>Before</h1><button id="human-click" onclick="this.dataset.clicked=\'yes\'">Click</button><div style="height:1800px">Long page</div>',
    )
  }
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const base = 'http://127.0.0.1:' + server.address().port
const entry = `import { createAiBrowserTools } from ${JSON.stringify(path.resolve('src/ai-browser.ts'))};
const tools = createAiBrowserTools(chrome);
const execute = (method, params = {}) => tools.execute(method, params);
const base = ${JSON.stringify(base)};
const results = {};
async function check() {
  const capabilities = await execute('browser.capabilities');
  if (!capabilities.methods.includes('tabs.query')) throw Error('API discovery failed');
  results.capabilities = true;
  const tab = await execute('browser.call', {api:'tabs.create',args:[{url:base,active:true}]});
  for(let i=0;i<100;i++){if((await chrome.tabs.get(tab.id)).status==='complete')break;await new Promise(r=>setTimeout(r,50));}
  const tabId = tab.id;
  await execute('debugger.attach', {tabId});
  const dom = await execute('page.dom',{tabId,depth:3});
  results.dom = dom.root.nodeName === '#document';
  const changed = await execute('page.evaluate',{tabId,expression:"document.querySelector('h1').textContent='After'; document.querySelector('h1').textContent"});
  results.domMutation = changed.result.value === 'After';
  const local = await execute('page.evaluate',{tabId,expression:"localStorage.setItem('crawler','2'); localStorage.getItem('crawler')"});
  results.localStorage = local.result.value === '2';
  const cache = await execute('page.evaluate',{tabId,expression:"caches.open('crawler').then(async c=>{await c.put('/cached',new Response('cached'));return (await c.match('/cached')).text()})"});
  results.cacheStorage = cache.result.value === 'cached';
  const db = await execute('page.evaluate',{tabId,expression:"new Promise((resolve,reject)=>{const r=indexedDB.open('crawler',1);r.onupgradeneeded=()=>r.result.createObjectStore('rows');r.onerror=()=>reject(r.error);r.onsuccess=()=>{const d=r.result;const t=d.transaction('rows','readwrite');t.objectStore('rows').put('saved','key');t.oncomplete=()=>{const g=d.transaction('rows').objectStore('rows').get('key');g.onsuccess=()=>{resolve(g.result);d.close()}}}})"});
  results.indexedDB = db.result.value === 'saved';
  await execute('browser.call',{api:'storage.local.set',args:[{crawler:'stored'}]});
  results.extensionStorage = (await execute('browser.call',{api:'storage.local.get',args:['crawler']})).crawler==='stored';
  await execute('browser.call',{api:'cookies.set',args:[{url:base,name:'crawler',value:'cookie'}]});
  results.cookies = (await execute('browser.call',{api:'cookies.getAll',args:[{url:base}]})).some(c=>c.name==='crawler');
  await execute('page.evaluate',{tabId,expression:"console.log('crawler smoke'); fetch('/data').then(r=>r.json())"});
  await new Promise(r=>setTimeout(r,150));
  const events = await execute('browser.events',{limit:512});
  results.console = events.events.some(e=>e.method==='Runtime.consoleAPICalled');
  results.network = events.events.some(e=>e.method==='Network.responseReceived');
  const shot = await execute('page.screenshot',{tabId,fullPage:true});
  results.screenshot = shot.dataUrl.startsWith('data:image/png;base64,');
  const own = await chrome.tabs.create({url:chrome.runtime.getURL('test.html'),active:true});
  for(let i=0;i<100;i++){if((await chrome.tabs.get(own.id)).status==='complete')break;await new Promise(r=>setTimeout(r,50));}
  results.extensionScreenshot = (await execute('browser.call',{api:'tabs.captureVisibleTab',args:[own.windowId,{format:'png'}]})).startsWith('data:image/png;base64,');
  // 拟人化鼠标与通用反调试放在最后，避免注入脚本影响前面的常规检查。
  const clicked = await execute('mouse.click',{tabId,selector:'#human-click',steps:3,jitter:0,hoverMs:0,holdMs:10,showCursor:true});
  results.humanMouse = clicked.clicked === true && clicked.showCursor === true
    && (await execute('page.evaluate',{tabId,expression:"document.querySelector('#human-click').dataset.clicked === 'yes' && !document.getElementById('__xtab_ai_cursor')"})).result.value === true;
  // 注入脚本只在新文档生效，按默认 reload:true 刷新后验证防护已落地。
  const anti = await execute('page.antiDebug',{tabId});
  for(let i=0;i<100;i++){if((await chrome.tabs.get(tabId)).status==='complete')break;await new Promise(r=>setTimeout(r,50));}
  results.antiDebug = anti.installed === true && anti.reloaded === true
    && (await execute('page.evaluate',{tabId,expression:"typeof window.__xtabRestoreConsole === 'function' && navigator.webdriver === undefined"})).result.value === true;
  await tools.reset();
  results.cleanup = !(await chrome.debugger.getTargets()).some(t=>t.tabId===tabId&&t.attached);
  if (Object.values(results).some(value=>value!==true)) throw Error('One or more checks failed');
}
check().then(()=>fetch(base+'/report',{method:'POST',body:JSON.stringify({ok:true,results})})).catch(error=>fetch(base+'/report',{method:'POST',body:JSON.stringify({ok:false,error:String(error.stack||error),results})}));`

await build({
  stdin: { contents: entry, resolveDir: process.cwd(), loader: 'ts' },
  bundle: true,
  format: 'esm',
  outfile: path.join(extension, 'background.js'),
})
await fs.writeFile(path.join(extension, 'test.html'), '<!doctype html><h1>Extension screenshot fixture</h1>')
await fs.writeFile(
  path.join(extension, 'manifest.json'),
  JSON.stringify({
    manifest_version: 3,
    name: 'xTab AI isolated verification',
    version: '1.0.0',
    permissions: ['debugger', 'tabs', 'storage', 'cookies'],
    host_permissions: ['<all_urls>'],
    background: { service_worker: 'background.js', type: 'module' },
  }),
)
const child = spawn(
  executable,
  [
    '--headless=new',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-gpu',
    '--user-data-dir=' + path.join(root, 'profile'),
    '--disable-extensions-except=' + extension,
    '--load-extension=' + extension,
    'about:blank',
  ],
  { windowsHide: true, stdio: 'ignore' },
)
let timer
try {
  const result = await Promise.race([
    report,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error('浏览器测试未返回结果；该浏览器可能不支持命令行加载扩展')), 45000)
      child.once('error', reject)
    }),
  ])
  console.log(JSON.stringify(result, null, 2))
  if (!result.ok) process.exitCode = 1
} finally {
  clearTimeout(timer)
  if (child.pid) {
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
    else child.kill()
  }
  server.closeAllConnections()
  server.close()
  console.log('独立测试配置：' + root)
}
