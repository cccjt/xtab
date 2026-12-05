/** 预览模式使用独立浏览器存储；扩展始终走 chrome.storage.local。 */
export async function readStore<T>(key:string):Promise<T|undefined>{if(globalThis.chrome?.storage?.local)return (await chrome.storage.local.get(key))[key] as T|undefined;const raw=localStorage.getItem('xtab:'+key);return raw?JSON.parse(raw) as T:undefined;}
/** 每次写入先完成持久化，再通知界面更新。 */
export async function writeStore(key:string,value:unknown):Promise<void>{if(globalThis.chrome?.storage?.local){await chrome.storage.local.set({[key]:value});return;}localStorage.setItem('xtab:'+key,JSON.stringify(value));}
