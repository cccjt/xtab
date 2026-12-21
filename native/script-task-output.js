// Blob 只在沙箱与可信宿主之间通过 structured clone 交接，不进入配置或 JSON 消息总线。
export async function publishTaskFile(params, save) {
 const {blob,filename}=params||{};
 if(!(blob instanceof Blob))throw Error('下载内容必须是 Blob');
 if(typeof filename!=='string'||!filename.trim()||filename.length>240||/[\\/:*?"<>|\x00-\x1f]/.test(filename)||filename==='.'||filename==='..')throw Error('下载文件名无效');
 const url=URL.createObjectURL(blob);
 try{await save(url,filename);}finally{URL.revokeObjectURL(url);}
}
