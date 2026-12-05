/** 网页端使用同源本地存储；扩展使用 chrome.storage.local，不依赖云端可用性。 */
export async function readStore<T>(key:string):Promise<T|undefined>{
 try{if(globalThis.chrome?.storage?.local)return (await chrome.storage.local.get(key))[key] as T|undefined;const raw=localStorage.getItem('xtab:'+key);return raw===null?undefined:JSON.parse(raw) as T;}
 catch{throw Error('本地配置读取失败，已保留原数据；请勿清除浏览器存储。');}
}
/** 落盘成功才返回；容量或权限失败时不清空旧配置，也不暴露存储中的敏感值。 */
export async function writeStore(key:string,value:unknown):Promise<void>{
 try{if(globalThis.chrome?.storage?.local){await chrome.storage.local.set({[key]:value});return;}localStorage.setItem('xtab:'+key,JSON.stringify(value));}
 catch(error){const quota=error instanceof Error&&(error.name==='QuotaExceededError'||/quota/i.test(error.message));throw Error(quota?'本地存储空间不足，请先导出备份并释放空间。':'本地配置保存失败，请检查浏览器存储权限并导出当前编辑。');}
}
/** 网页多标签页共用浏览器锁；扩展后台仍由协调器队列保证命令顺序。 */
export async function withStoreLock<T>(operation:()=>Promise<T>):Promise<T>{
 if(globalThis.navigator?.locks)return navigator.locks.request('xtab:settings',operation);
 return operation();
}
