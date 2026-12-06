import {afterEach,expect,it,vi} from 'vitest';
import {api} from '../src/auth';
import {readStore} from '../src/storage';
import {wallpaperService,uploadWallpaper} from '../src/wallpaper-service';
vi.mock('../src/auth',()=>({api:vi.fn(),ApiError:class ApiError extends Error{constructor(message:string,public status:number){super(message);}}}));
vi.mock('../src/storage',()=>({readStore:vi.fn()}));
afterEach(()=>vi.resetAllMocks());
const session={token:'secret',profile:{userId:'1'}};
it('网页版壁纸列表只走自有公开接口',async()=>{
 vi.mocked(api).mockResolvedValue({data:[],count:0});
 await wallpaperService({action:'bing',page:2,size:120});
 expect(api).toHaveBeenCalledWith('/app/xtab/widgets/wallpapers/bing/list',undefined,undefined,{page:'2',size:'100'});
 await wallpaperService({action:'wallhaven',page:1,size:24,category:'landscape',sort:'toplist',seed:'123'});
 expect(api).toHaveBeenCalledWith('/app/xtab/widgets/wallpapers/wallhaven/list',undefined,undefined,{page:'1',size:'24',category:'landscape',sort:'toplist',seed:'123'});
});
it('收藏图片地址补全自有域名并保持渐变',async()=>{
 vi.mocked(readStore).mockResolvedValue(session);
 vi.mocked(api).mockResolvedValue({count:2,data:[
  {_id:'a',type:1,raw:'/app/xtab/wallpapers/images/0123456789abcdef0123456789abcdef',thumb:'/app/xtab/wallpapers/images/0123456789abcdef0123456789abcdef'},
  {_id:'b',type:3,raw:'linear-gradient(0deg,#fff 0%,#000 100%)',thumb:'linear-gradient(0deg,#fff 0%,#000 100%)'}
 ]});
 const result:any=await wallpaperService({action:'favorites',page:1,size:16});
 expect(api).toHaveBeenCalledWith('/app/xtab/wallpapers/favorites','secret',undefined,{page:'1',size:'16'});
 expect(result.data[0].raw).toBe('https://api.ycwlsoft.com/app/xtab/wallpapers/images/0123456789abcdef0123456789abcdef');
 expect(result.data[1].raw).toBe('linear-gradient(0deg,#fff 0%,#000 100%)');
});
it('收藏与自定义列表都要求登录并拒绝未知来源',async()=>{
 vi.mocked(readStore).mockResolvedValue(null);
 await expect(wallpaperService({action:'favorites'})).rejects.toThrow('请先登录');
 vi.mocked(readStore).mockResolvedValue(session);
 await expect(wallpaperService({action:'favorite',source:'evil',raw:'https://evil.example/x.jpg'})).rejects.toThrow('壁纸来源无效');
 vi.mocked(api).mockResolvedValue({msg:'收藏成功'});
 await wallpaperService({action:'favorite',source:'wallhaven',name:'壁纸',type:1,raw:'https://w.wallhaven.cc/full/ab/wallhaven-abcd.jpg',thumb:'https://th.wallhaven.cc/lg/ab/ab.jpg'});
 expect(api).toHaveBeenCalledWith('/app/xtab/wallpapers/favorites','secret',{source:'wallhaven',id:'',name:'壁纸',type:1,raw:'https://w.wallhaven.cc/full/ab/wallhaven-abcd.jpg',thumb:'https://th.wallhaven.cc/lg/ab/ab.jpg'});
});
it('自定义壁纸上传使用 multipart 且不把令牌写进表单',async()=>{
 vi.mocked(readStore).mockResolvedValue(session);
 const request=vi.fn().mockResolvedValue(new Response(JSON.stringify({code:200,data:{id:'0123456789abcdef0123456789abcdef',url:'/app/xtab/wallpapers/images/0123456789abcdef0123456789abcdef',name:'自定义壁纸'}})));
 vi.stubGlobal('fetch',request);
 const file=new File([new Uint8Array([0xff,0xd8,0xff,0xdb])],'wallpaper.jpg',{type:'image/jpeg'});
 const result=await uploadWallpaper(file);
 expect(result.url).toBe('https://api.ycwlsoft.com/app/xtab/wallpapers/images/0123456789abcdef0123456789abcdef');
 const [url,options]=request.mock.calls[0];
 expect(url).toBe('https://api.ycwlsoft.com/app/xtab/wallpapers/upload');
 expect(options.headers).toEqual({Authorization:'Bearer secret','X-XTab-Client':'web'});
 expect(options.body).toBeInstanceOf(FormData);
});
/** 摄影图库收藏沿用现有账号鉴权，不向第三方发送令牌。 */
it('Picsum 收藏发送到自有后端',async()=>{
 vi.mocked(readStore).mockResolvedValue(session);vi.mocked(api).mockResolvedValue({msg:'收藏成功'});
 await wallpaperService({action:'favorite',source:'picsum',raw:'https://picsum.photos/id/42/4000/3000',name:'作者'});
 expect(api).toHaveBeenCalledWith('/app/xtab/wallpapers/favorites','secret',expect.objectContaining({source:'picsum',raw:'https://picsum.photos/id/42/4000/3000'}));
});
