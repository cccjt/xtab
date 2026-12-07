// 保留原版便签表接口，数据只存在当前 iframe，最终持久化由父页统一提交。
const rows=new Map();
let transaction=Promise.resolve();
const clone=value=>JSON.parse(JSON.stringify(value));
// 每条写入路径都通知捕获；宿主防抖合并批量操作，读取仍等待事务最终提交。
const changed=()=>window.dispatchEvent(new Event('xtab-capture'));
export const appStoreNotes={
 async toArray(){await transaction;return [...rows.values()].map(clone);},
 async clear(){if(rows.size){rows.clear();changed();}},
 async put(row){rows.set(String(row.id),clone(row));changed();return row.id;},
 async bulkPut(items){for(const item of items)await this.put(item);},
 db:{transaction(_mode,_table,callback){const operation=transaction.then(callback);transaction=operation.catch(()=>{});return operation.then(result=>{window.dispatchEvent(new Event('xtab-capture'));return result;});}}
};
