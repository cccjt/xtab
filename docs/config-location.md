# 共享定位（宿主内部）

统一 config 响应顶层 location 为请求相关运行信息，不放入 desktop、用户配置同步或内置默认副本。服务端在 requestConfig 公共/私有信息聚合之后，解析当前请求 IP 并匹配城市；location 不进入全局公共响应缓存，也不返回原始 IP。定位失败仅标记 unavailable，不影响正常 config 响应。

客户端白名单校验后将 location 随 initConfig 落在本地；GM_getLocation 只返回城市级字段，不能访问账号、用户桌面或任意配置。没有 location 时最多等待 10 秒本地配置变更，不重取 config 或定位接口；明确 unavailable 时立即返回。桌面沙箱、详情、独立页面、网页插件共用此读取入口，预览不暴露位置。

天气组件 1.3.9 从 GM_getLocation 读取自动城市，不再调用 /weather/location 或创建 weather:location:v1 缓存。自动定位结果不写 cloudstrong，不覆盖用户手动城市；实际天气仍请求 /xtab/widgets/weather。

后端既有天气 Redis 缓存按四位小数经纬度分桶，TTL 两小时，回源锁 TTL 10 秒、同坐标其他请求最多等待 3 秒；缓存故障返回 503，禁止绕过缓存集中请求上游。天气业务缓存不进入 config。缓存命中、并发合并和异常释放通过离线工具验证，TTL 已核对实际写入代码；未连接线上 Redis，不声称线上部署已完成。
