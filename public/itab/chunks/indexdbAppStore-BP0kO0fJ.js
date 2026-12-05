// 保留原版便签表接口，数据只存在当前 iframe，最终持久化由父页统一提交。
const rows=new Map();
let transaction=Promise.resolve();
const clone=value=>JSON.parse(JSON.stringify(value));
export const appStoreNotes={
 async toArray(){await transaction;return [...rows.values()].map(clone);},
 async clear(){rows.clear();},
 async put(row){rows.set(String(row.id),clone(row));return row.id;},
 async bulkPut(items){for(const item of items)await this.put(item);},
 db:{transaction(_mode,_table,callback){const operation=transaction.then(callback);transaction=operation.catch(()=>{});return operation.then(result=>{window.dispatchEvent(new Event('xtab-capture'));return result;});}}
};
