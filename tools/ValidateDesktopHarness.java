import com.fasterxml.jackson.databind.ObjectMapper;
import com.ycwlsoft.home.account.service.impl.XtabDesktopServiceImpl;
import com.ycwlsoft.home.common.web.ApiException;
import java.lang.reflect.*;
import java.util.*;
/** 不启动 Spring、不连接数据库，只验证云端快照边界。 */
public class ValidateDesktopHarness {
    private static final ObjectMapper JSON=new ObjectMapper();
    private static final String VALID="""
        {"schemaVersion":1,"groups":[{"id":"g","name":"主页","icon":"home","items":[]}],"widgets":[{"id":"w","kind":"todo","title":"待办","size":"wide","todos":[]}],"settings":{"wallpaper":"alpine","blur":0,"shade":18,"iconSize":60,"gap":28,"showSeconds":false,"newWindow":true,"engine":"bing","showWidgets":true}}
        """;
    /** 合法快照通过，逐项畸形数据必须返回 400 而非写入或抛空指针。 */
    public static void main(String[] args)throws Exception {
        var service=new XtabDesktopServiceImpl();var field=service.getClass().getDeclaredField("json");field.setAccessible(true);field.set(service,JSON);
        var validate=service.getClass().getDeclaredMethod("validate",Map.class);validate.setAccessible(true);validate.invoke(service,parse(VALID));
        int checked=1;
        for(String invalid:List.of(
            VALID.replace("\"engine\":\"bing\",",""),
            VALID.replace("\"todos\":[]","\"todos\":\"bad\""),
            VALID.replace("\"size\":\"wide\",",""),
            VALID.replace("\"kind\":\"todo\"","\"kind\":null"),
            VALID.replace("\"shade\":18","\"shade\":999"),
            VALID.replace("\"newWindow\":true","\"newWindow\":\"true\""),
            VALID.replace("\"todos\":[]","\"todos\":[{\"id\":\"w\",\"text\":\"重复标识\",\"done\":false}]"),
            VALID.replace("\"items\":[]","\"items\":[{\"id\":\"x\",\"kind\":\"link\",\"name\":\"恶意网址\",\"url\":\"javascript:alert(1)\",\"color\":\"#fff\"}]"),
            VALID.replace("\"todos\":[]","\"todos\":[],\"date\":\"2026-02-31\""),
            VALID.replace("\"wallpaper\":\"alpine\"","\"wallpaper\":\"alpine\",\"token\":\"must-not-sync\"")
        )){try{validate.invoke(service,parse(invalid));throw new AssertionError("不应接受畸形快照");}catch(InvocationTargetException e){if(!(e.getCause() instanceof ApiException failure)||failure.getStatus()!=400)throw e;}checked++;}
        var nativeClass=Class.forName("com.ycwlsoft.home.account.service.impl.XtabNativeSnapshotValidator");
        var nativeValidate=nativeClass.getDeclaredMethod("validate",Map.class,ObjectMapper.class);nativeValidate.setAccessible(true);
        String nativeJson=java.nio.file.Files.readString(java.nio.file.Path.of(args.length>0?args[0]:"../ycwlsoft-java/xtab/src/main/resources/xtab/default-desktop.json"));
        nativeValidate.invoke(null,parse(nativeJson),JSON);checked++;
        for(int index=0;index<6;index++){
            Map<String,Object> data=parse(nativeJson);
            if(index==0)data.put("notes",Arrays.asList((Object)null));
            if(index==1)data.put("notes",List.of(Map.of("id","n","title","1","content","1"),Map.of("id","n","title","2","content","2")));
            if(index==2)data.put("notes",List.of(Map.of("id","n","title","x","content","<img onerror=alert(1)>")));
            if(index==3)data.put("storage",Map.of("token","secret"));
            if(index==4)data.put("baseConfig",Map.of());
            if(index==5)data.put("notes",List.of(Map.of("id","n","title","x","content","x".repeat(1048576))));
            try{nativeValidate.invoke(null,data,JSON);throw new AssertionError("原版快照不应接受畸形输入");}catch(InvocationTargetException e){if(!(e.getCause() instanceof ApiException failure)||failure.getStatus()!=400)throw e;}checked++;
        }
        Map<String,Object> textDesktop=parse(nativeJson);
        textDesktop.put("navConfig",List.of(Map.of("id","g","name","主页","children",List.of(Map.of("id","text","type","text","name","文字图标","url","https://example.com")))));
        nativeValidate.invoke(null,textDesktop,JSON);checked++;
        System.out.println("PASS: "+checked+" server snapshot validation cases; no database or network used");
    }
    /** 构造独立输入，避免前一用例影响后续判断。 */
    @SuppressWarnings("unchecked") private static Map<String,Object> parse(String input)throws Exception{return JSON.readValue(input,Map.class);}
}
