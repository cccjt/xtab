import com.fasterxml.jackson.databind.ObjectMapper;
import com.ycwlsoft.home.account.service.impl.XtabWidgetServiceImpl;
import com.ycwlsoft.home.common.web.CorsConfig;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.servlet.config.annotation.CorsRegistry;
import java.nio.file.*;
import java.util.*;

/** 无 Spring 启动、数据库或 Redis 的协议联调，只读取公开词典数据。 */
public class VerifyXtabBackend {
    /** 暴露实际注册结果供跨域边界检查。 */
    static class Registry extends CorsRegistry {Map<String,CorsConfiguration> values(){return getCorsConfigurations();}}
    /** 断言失败立即退出，不能将错误响应记录成成功。 */
    static void check(boolean ok,String message){if(!ok)throw new IllegalStateException(message);}
    /** 执行真实配置、真实词典适配，输出可供前端消费校验的样本。 */
    public static void main(String[] args)throws Exception{
        var config=new CorsConfig();var allowed=CorsConfig.class.getDeclaredField("allowedOrigins");allowed.setAccessible(true);allowed.set(config,"https://www.ycwlsoft.com");
        var field=CorsConfig.class.getDeclaredField("xtabOrigins");field.setAccessible(true);String raw=field.getAnnotation(Value.class).value();field.set(config,raw.substring(raw.indexOf(':')+1,raw.length()-1));
        var registry=new Registry();config.addCorsMappings(registry);var rules=registry.values();
        // Spring 按注册顺序寻找首个匹配项，具体路径必须先于全局通配。
        check(new ArrayList<>(rules.keySet()).equals(List.of("/app/auth/**","/app/xtab/**","/**")),"跨域路径优先级错误");
        for(String route:List.of("/app/auth/**","/app/xtab/**")){var rule=rules.get(route);for(String origin:List.of("https://xtab.ycwlsoft.com","http://127.0.0.1:5175","http://localhost:5175","https://www.ycwlsoft.com"))check(origin.equals(rule.checkOrigin(origin)),"允许来源未通过: "+route);check(rule.checkOrigin("https://evil.invalid")==null,"意外放行其他来源");}
        check(rules.get("/**").checkOrigin("https://xtab.ycwlsoft.com")==null,"其他业务跨域规则被扩大");
        System.out.println("CORS: xTab 正式站、本地预览、原白名单通过；其他来源及其他业务拒绝");
        var json=new ObjectMapper();var service=new XtabWidgetServiceImpl();var mapper=XtabWidgetServiceImpl.class.getDeclaredField("json");mapper.setAccessible(true);mapper.set(service,json);
        var entries=json.valueToTree(service.dictionary("hello"));var entry=entries.path(0);check(entry.path("license").path("url").asText().startsWith("https://creativecommons.org/"),"词典许可缺失");check(!entry.path("sourceUrls").isEmpty(),"词典来源缺失");check(entry.path("phonetics").isEmpty(),"词典不应转发外链音频");
        var reference=XtabWidgetServiceImpl.class.getDeclaredMethod("dictionaryReference",String.class);reference.setAccessible(true);for(String link:List.of("javascript:alert(1)","https://evil.invalid/a","https://en.wiktionary.org@evil.invalid/a"))check(reference.invoke(null,link)==null,"非法归属链接未拒绝");
        Files.writeString(Path.of(args[0]),json.writeValueAsString(entries));System.out.println("DICTIONARY: 官方例句、许可、来源与链接边界通过");
    }
}
