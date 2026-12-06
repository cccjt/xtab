import {it,expect,vi} from 'vitest';
import {api,encryptFields,login,sendSms,validateLogin} from '../src/auth';
// 关闭请求按 UTF-8 字节数选择 keepalive，避免大快照超过浏览器配额而直接失败。
it('关闭提交只为小请求启用 keepalive，普通同步不受影响',async()=>{
 const fetchMock=vi.fn(async()=>new Response(JSON.stringify({code:200,data:{}})));vi.stubGlobal('fetch',fetchMock);
 try{
  await api('/app/xtab/desktop','test-only',{text:'设置'},undefined,{keepalive:true});
  await api('/app/xtab/desktop','test-only',{text:'中'.repeat(20000)},undefined,{keepalive:true});
  await api('/app/xtab/desktop','test-only');
  const calls=fetchMock.mock.calls as unknown as [string,RequestInit][];
  expect(calls.map(call=>call[1].keepalive)).toEqual([true,false,false]);
  expect(calls[0][1].headers).toMatchObject({Authorization:'Bearer test-only','X-XTab-Client':'web'});
 }finally{vi.unstubAllGlobals();}
});
it('账号输入在请求前校验手机号、密码和验证码',()=>{expect(()=>validateLogin('sms','13800000000','123456')).not.toThrow();expect(()=>validateLogin('password','13800000000','a secure password')).not.toThrow();expect(()=>validateLogin('sms','123','123456')).toThrow('手机号');expect(()=>validateLogin('sms','13800000000','12345')).toThrow('6 位');expect(()=>validateLogin('password','13800000000','')).toThrow('密码');});
it('短信注册登录与发码均通过自有后端且不发送明文凭据',async()=>{const pair=await crypto.subtle.generateKey({name:'RSA-OAEP',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['encrypt','decrypt']);const publicKey=Buffer.from(await crypto.subtle.exportKey('spki',pair.publicKey)).toString('base64');const bodies:Record<string,any>={};vi.stubGlobal('fetch',vi.fn(async(url:string,init:any)=>{const path=new URL(url).pathname;bodies[path]=JSON.parse(init.body);return new Response(JSON.stringify({code:200,data:path.endsWith('initialize')?{publicKey}:path.endsWith('/login')?{token:'test-only',userId:'42',nickname:'新用户'}:null}));}));try{await sendSms('13800000000');const session=await login('sms','13800000000','123456');expect(session.profile.userId).toBe('42');expect(bodies['/app/auth/sms/send'].phone).not.toContain('13800000000');const fields=bodies['/app/auth/sms/login'];expect(new TextDecoder().decode(await crypto.subtle.decrypt({name:'RSA-OAEP'},pair.privateKey,Buffer.from(fields.smsCode,'base64')))).toBe('123456');expect(fields).not.toHaveProperty('password');}finally{vi.unstubAllGlobals();}});
it('RSA-OAEP SHA-256 密文可由同算法私钥解密，支持中文',async()=>{const pair=await crypto.subtle.generateKey({name:'RSA-OAEP',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['encrypt','decrypt']);const spki=await crypto.subtle.exportKey('spki',pair.publicKey);const publicKey='-----BEGIN PUBLIC KEY-----\n'+Buffer.from(spki).toString('base64')+'\n-----END PUBLIC KEY-----';vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(JSON.stringify({code:200,data:{publicKey}}))));try{const result=await encryptFields({username:'测试用户',password:'test-password-only'});expect(result.password).not.toContain('test-password');const decrypted=await crypto.subtle.decrypt({name:'RSA-OAEP'},pair.privateKey,Buffer.from(result.username,'base64'));expect(new TextDecoder().decode(decrypted)).toBe('测试用户');}finally{vi.unstubAllGlobals();}});
