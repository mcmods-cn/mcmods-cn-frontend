# 前端多副本发布与回退

> 本页保留当时的部署说明。现在可使用内部地址的服务端请求包括部分公开详情和项目文件。请核对[当前路径清单](../../../app/_lib/server-api-url.ts)和[现行部署说明](../local-development.md)。

## 公开地址和私有请求

- 生产的站点与 API 必填，均为公开 HTTPS 地址。构建变量 `PUBLIC_ORIGIN_ALLOWLIST` 是精确 origin 的逗号列表，覆盖 API、网站、Yggdrasil 和 CSP 的额外 origin。默认含 mcmods.cn、www.mcmods.cn、api.mcmods.cn、oss.mcmods.cn 和两个 CI 夹具域。生产应替换成实际清单。图标仅支持官方地址和完整性摘要。使用自定义集群域时同样禁止将其列入公开清单。
- 容器启动时设置 `INTERNAL_API_BASE_URL=http://api:8080`，可带代理前缀。留空沿用公开 API。仅站名、Logo 预检、写入和资产解析四个服务端调用使用它。地址不合法时 ready 返回 503。后端不可达时仍可返回页面和默认站名。
- 独立运行变量 `SITE_ASSET_ORIGINS=https://oss.mcmods.cn` 允许逗号分隔的精确对象源。新增图床时同时核对浏览器 CSP 的图片来源。开发可显式加入回环 HTTP 地址及端口。存储必须用最终公开域签名，网关不得改写 Location。
- 入口仅允许内网探测 `/api/live` 和 `/api/ready`。覆盖 Host 和转发头，保留原始 Origin，Cookie 上传只允许匹配公开站点。代理应关闭 SSE 缓冲，透传 Retry-After、权限版本头和 Set-Cookie。严禁记录凭证或签名链接。

## 只读根及排空

运行 `node server.js`，端口 3000，HOSTNAME 为 0.0.0.0。UID、GID、fsGroup 均为 1001。给 `/tmp`、`/app/.next/cache` 各挂独立可写 emptyDir。镜像入口仅清理已知排空文件并 exec 启动命令。Pod 生命周期建议如下。已存在的纯 sleep 钩子需要由部署方替换，不能主动改变进程内的 ready 结果。

```yaml
terminationGracePeriodSeconds: 45
containers:
  - name: web
    lifecycle:
      preStop:
        exec:
          command:
            - node
            - -e
            - "require('node:fs').writeFileSync('/tmp/mcmods-draining','1');setTimeout(()=>{},5000)"
```

也可挂载 /run/mcmods 并把 `FRONTEND_DRAIN_FILE` 和钩子一起改到 /run/mcmods/draining。写入后 live 继续 200，ready 为 503。探针只看本地配置、构建文件和排空标志。Next 管理 SIGTERM，验收在途 SSR、Logo、原生 WebP、图片缓存及退出时间，拒绝 SIGKILL。

## 缓存和滚动发布

1. 入口禁止共享缓存 HTML、RSC、预取、用户接口及签名响应，保留查询串、Vary、RSC、Next-Router-State-Tree、Next-Router-Prefetch、Next-Url 及部署版本头。每个文档使用自己的 nonce。Worker 需重验证，公开配置每次读取。仅对哈希静态文件启用 immutable。
2. 单机可不传 `NEXT_DEPLOYMENT_ID`。多副本对同一次构建使用相同版本，发布版本默认由提交 SHA 与按变量名排序的公开构建参数 SHA-256 前 40 位组成。显式指定版本时，公开配置变更需另选版本。只重跑失败任务时，按运行 ID、提交和架构选择最近成功且未过期的制品，按制品 ID 下载并核对归档摘要和构建身份。配置已变时须重新运行全部任务。两架构的 BUILD_ID、静态文件清单和公开参数摘要必须一致。按 OCI index digest 跨区部署，保留上一版 digest 和对应静态目录。
3. `STATIC_UPLOAD_URL` 指向支持条件 PUT 与 GET 的 HTTPS 发布端点，`STATIC_UPLOAD_TOKEN` 只给发布步骤。先 GET 版本清单，已有清单不一致时中止。默认六路并行按 `/<版本>/_next/static/<路径>` 上传，瞬时错误最多重试三次，逐个回读 SHA-256，最后写 manifest.json。端点必须拒绝覆盖并执行 X-Retention-Days。既有文件内容不同会终止发布。未配置地址时从 native 制品取 static、manifest.json 和 BUILD_ID，先安装到静态源再切流。可用 `node scripts/static-release.mjs .next/static manifest.json "$NEXT_DEPLOYMENT_ID"` 重建清单或上传。
4. Nginx 或 CDN 按合法的 `?dpl=` 匹配已发布版本目录，缓存键保留版本。Next 不负责按 dpl 找文件。无 dpl 时保留过渡期旧版本的哈希文件并集，禁止同一路径不同内容。入口先验证新旧清单中的全部 URL，两区确认后再放量。回退时切回上一个 digest 并保留两个版本。静态源保留窗口 `STATIC_RETENTION_DAYS` 默认 30 天，至少覆盖最长页面会话、缓存和回滚时间，旧请求归零后才可回收。GitHub 制品留存上限需另查仓库设置。
5. `node scripts/check-build.mjs` 扫描公开产物和 Next 构建清单。单测验证地址拒绝规则。Chrome 回归可用 `MCMODS_PREVIOUS_BUILD` 指向上次构建的 BUILD_ID 和 static 所在目录，校验两版真实字节和回退。

## 启用新框架能力前

当前根布局强制动态，关闭 Cache Components 和进程内增量缓存。没有共享缓存时继续使用 no-store。保留构建检查，拒绝未审查的预渲染路径和 ISR。若未来引入 ISR，须先部署共享 cacheHandler，按部署和公开语言分区，跨实例同步标签失效、并发回源和过期，测试故障时动态回退，禁止缓存登录态或 nonce。使用 Cache Components 时还要实现对应 cacheHandlers 的 refreshTags，再调整守卫并回归双区失效。

当前没有 Server Actions。后续启用时以构建密钥挂载同一份 `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY`，使用 Base64 编码的 16、24 或 32 字节随机值。禁止把密钥放入 ARG、公开配置、制品清单或日志。构建守卫核对动作清单和构建密钥。同一发布所有副本同构建同密钥。轮换时保留旧版路由和密钥直至会话排空，版本不一致触发整页刷新，禁止自动重放未确认的写操作。回退也使用原始构建。
