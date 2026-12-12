/** 保留原组件调用形状；已移除旧 HTTP 传输层，不转发未知接口至新后端。 */
export async function unavailable(){throw Error('此在线功能尚未接入云创未来服务');}
function create(){
 const client=Object.assign(unavailable,{get:unavailable,post:unavailable,put:unavailable,patch:unavailable,delete:unavailable,request:unavailable,head:unavailable});
 client.defaults={};client.interceptors={request:{use(){}},response:{use(){}}};
 return client;
}
export const a=Object.assign(create(),{create,isCancel:()=>false,CancelToken:{source:()=>({token:undefined,cancel(){}})}});
