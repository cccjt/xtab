# config 读取与 sync 写入

用户要求：移除 desktop 接口，只保留 sync 向云端提交；后续配置读取统一通过 config，不轮询查询。

设计：GET /xtab/config 保持公共 desktop 默认值、素材与组件清单；已认证响应在公共缓存外添加 userDesktop（revision/schemaVersion/snapshot/md5/updatedAt）。账号内容只供本次协调器消费，不写公共默认缓存。POST /xtab/sync 接收原 baseRevision/schemaVersion/snapshot，保留版本 CAS；无旧路径兼容。

启动、登录与显式配置刷新获取一次 config；普通编辑三秒防抖后直接提交 sync。移除空闲轮询；单次定时器与单次 alarm 只服务未提交修改及失败退避，不查远端版本。409 后仅通过 config 获取冲突内容；保留本机修改，由已有选择流程解决。

config 迟到响应不能覆盖更新后的本机编辑或已确认上传基线，切号后不能应用旧账号配置。默认配置、账号配置、备忘录正文分别隔离，正文仍走独立业务接口并保留旧数据迁移。

方案取舍：沿用现有协调器及 CAS 能保留恢复、冲突和离线编辑；无条件覆盖会损失多端修改，继续 GET desktop 违背需求。本次只改源码、验证和本地构建，不部署。
