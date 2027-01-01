# 本地开发与部署

[开发文档](README.md) · [架构](architecture.md) · [测试与联调](testing-and-qa.md)

## 开发环境

命令从前端仓库根目录运行。使用 Node.js 24 和随附的 npm，CI 与 [Dockerfile](../../Dockerfile) 固定 Node.js 24.19.0。首次安装按锁文件还原依赖。已有 `.env.local` 时保留自己的值，参照[样例](../../.env.example)补缺项。

```sh
npm ci
cp .env.example .env.local
npm run dev
```

PowerShell 可用 `Copy-Item .env.example .env.local`。启动后打开 [localhost:3000](http://localhost:3000)。首页只有框架、没有数据时，先访问 [API 就绪检查](http://localhost:8080/ready)。后端单独启动，配置中的 `FRONTEND_ORIGIN` 要与浏览器打开的站点地址一致。

| 环境 | 浏览器地址 | API 根地址 |
| --- | --- | --- |
| 前端样例 | `http://localhost:3000` | `http://localhost:8080` |
| [后端隔离示例](https://github.com/mcmods-cn/mcmods-cn-backend/blob/main/docs/developer/local-development.md) | `http://127.0.0.1:3001` | `http://127.0.0.1:8081` |

使用第二组时，修改 `.env.local` 的 `NEXT_PUBLIC_SITE_URL`、`NEXT_PUBLIC_API_BASE_URL` 和可选的 `NEXT_PUBLIC_YGGDRASIL_API_ROOT`，再执行 `npm run dev -- --hostname 127.0.0.1 --port 3001`。同一次联调统一使用一组主机名。

## 环境变量按何时生效区分

生产构建由 [next.config.ts](../../next.config.ts) 调用[地址解析](../../app/_lib/deployment-env.mts)和[构建校验](../../app/_lib/build-policy.mts)。公开配置变动后重新构建。额外的未登记 `NEXT_PUBLIC_*` 输入有值时会中止构建。

| 构建期变量 | 说明 |
| --- | --- |
| `NEXT_PUBLIC_SITE_URL` | 必填。公开 HTTPS origin，不含子路径，用于站点元数据、robots 与 sitemap |
| `NEXT_PUBLIC_API_BASE_URL` | 必填。公开 HTTPS 根地址，可有路径。不要附加凭据、查询或片段 |
| `NEXT_PUBLIC_YGGDRASIL_API_ROOT` | 可选。游戏认证服务根地址，会补尾部斜杠并设置 `X-Authlib-Injector-API-Location` |
| `NEXT_PUBLIC_ICONFONT_SYMBOL_URL` 和 `NEXT_PUBLIC_ICONFONT_SYMBOL_INTEGRITY` | 留空或成对设置。使用官方 `at.alicdn.com` Symbol URL 和对应文件的单个 SHA-384 摘要。详见[校验规则](../../app/_lib/iconfont-url.mts) |
| `NEXT_PUBLIC_CSP_CONNECT_ORIGINS` | 额外的连接目标，包含单段和分片上传用到的签名目标 |
| `NEXT_PUBLIC_CSP_IMAGE_ORIGINS` | [内置图片来源](../../app/_lib/csp-policy.mts)以外的图片来源 |
| `NEXT_PUBLIC_CSP_MEDIA_ORIGINS`、`NEXT_PUBLIC_CSP_FONT_ORIGINS` | 分别扩展媒体和字体来源 |
| `PUBLIC_ORIGIN_ALLOWLIST` | 用逗号列出批准的 HTTPS origin，包含站点、API、可选游戏认证和所有新增 CSP 来源。自定义列表会覆盖默认值 |
| `NEXT_DEPLOYMENT_ID` | 多副本统一使用同一构建标识。公开配置变化时分配新值 |

CSP 列表每项只填协议、主机和可选端口，如 `https://images.example.test`，用逗号分隔。不带路径、凭据或通配符。浏览器访问权限与服务端资产校验分别配置。启用图表时还要将同源 `/plantuml` 转发给自建服务，见[内容安全](architecture.md#请求与内容安全)。

| 服务端运行时变量 | 说明 |
| --- | --- |
| `INTERNAL_API_BASE_URL` | 可选。Next 服务端允许的请求可走内网地址，如 `http://api:8080`。留空沿用公开 API。可用路径以[服务端请求清单](../../app/_lib/server-api-url.ts)为准 |
| `SITE_ASSET_ORIGINS` | 允许的资产来源，默认 `https://oss.mcmods.cn`。网关要保留最终签名地址 |
| `FRONTEND_DRAIN_FILE` | 下线前的排空标记，默认 `/tmp/mcmods-draining`。配置后与部署钩子使用同一路径 |
| `HOSTNAME`、`PORT` | [本地启动器](../../scripts/start-standalone.mjs)和容器的监听地址、端口。本地可显式指定 `127.0.0.1` 与 `3000` |

## 生产构建与本机预览

以下 Bash 示例使用回归测试域名。它能验证生产构建，真实联调需要换成实际可达且已批准的 HTTPS 地址。若 `.env.local` 来自开发样例，注意同时覆盖其中的游戏认证地址。

```sh
export NEXT_PUBLIC_API_BASE_URL=https://api.example.test
export NEXT_PUBLIC_SITE_URL=https://www.example.test
export NEXT_PUBLIC_YGGDRASIL_API_ROOT=https://api.example.test/api/yggdrasil/
npm run build
node scripts/check-build.mjs
HOSTNAME=127.0.0.1 PORT=3000 npm start
```

`npm run build` 的 postbuild 会把 `public` 和 `.next/static` 同步到 `.next/standalone`。`npm start` 校验同次构建的标记和静态目录后加载 `server.js`。遇到静态文件 404，先确认三者来自同一构建。浏览器回归自行启动服务器，运行前可停止预览。

## 独立监听进程与切流检查

单机部署可使用 [systemd 服务模板](../../deploy/mcmods-web@.service)。发布脚本只调用进程管理器。临时服务退出时可能清理同一控制组中的子进程，`nohup` 无法隔离控制组。已有独立面板托管时，确保同一端口只有一个管理器。

1. 在部署主机核对 Node 路径、服务账号、日志保留和 `/etc/mcmods/web.env`。环境文件放运行配置，不要覆盖 `HOSTNAME`、`PORT`、`NODE_ENV`。模板按实例使用独立的排空标记，环境文件不要覆盖 `FRONTEND_DRAIN_FILE`。将模板安装到 systemd 单元目录并重新加载管理器。
2. 保留原监听（例 3418）。将新构建的完整前端目录放在备用端口对应的路径（例 `/srv/mcmods/web/3419`），包括构建标记、启动脚本和 standalone 目录。先在备用端口启动 `systemctl start mcmods-web@3419.service`。检查新端口的 `/api/ready` 和首页，单独检查 API 的 `/ready`。确认无误才切换网页上游。`/api/v1/` 保持直达 API，修订资产缓存键保留整个查询串。
3. 等待一次性发布命令完全退出。由外层任务运行 `node scripts/check-web-release.mjs 3419 8418`，分别指定网页、API 回环端口。脚本立即检查并在第 15、60 秒复查三条路径、主进程 PID 和控制组。同步从入口验证公开页面与静态资源。若任一步失败，将网页上游切回旧实例，并保留两次启动的 journal、退出状态和代理错误日志。
4. 验收通过后为选定实例启用开机启动，再排空旧实例。只对已停用的端口更新部署目录。使用面板托管时执行同样的延迟探测，按面板进程树和退出记录核实归属。

## 反向代理与会话

假设 API 地址为 `https://gateway.example.test/service`，浏览器请求路径会以 `/service/api/v1/` 开头。网关转发时匹配前缀，保留方法、状态、Origin、授权头、权限版本头、`Retry-After` 和 `Set-Cookie`。事件流关闭代理缓冲。

后端会话 Cookie `mcmods_session` 使用 `Path=/api/`。上述前缀部署需将 Cookie 路径改写为 `/service/api/`，保留 `Secure`、`HttpOnly` 和 `SameSite`。在实际网关上依次验证登录、`/api/v1/auth/me` 和退出，确认 `/authentication-write-config` 中的浏览器 API 地址正确。不要记录凭据和签名链接。

## 容器与多副本部署

```sh
docker build \
  --build-arg NEXT_PUBLIC_API_BASE_URL=https://api.example.test \
  --build-arg NEXT_PUBLIC_SITE_URL=https://www.example.test \
  --build-arg NEXT_PUBLIC_YGGDRASIL_API_ROOT=https://api.example.test/api/yggdrasil/ \
  --tag mcmods-cn-frontend:local .
docker run --rm -p 127.0.0.1:3000:3000 mcmods-cn-frontend:local
```

需要企业代理证书时，可给 `docker build` 添加 `--secret id=proxy_ca,src="$CODEX_PROXY_CERT"`，仅在安装阶段使用。线上把示例域换成目标环境地址，并通过构建参数传递对应的公开清单和版本标识。

1. **部署前**，按[后端安装与恢复](https://github.com/mcmods-cn/mcmods-cn-backend/blob/main/docs/developer/configuration-and-deployment.md#数据库安装发布和恢复)核对数据库与 API 版本。确认审核、导入、条件退出和后台设置接口兼容。
2. **Kubernetes** 使用同一镜像摘要。进程以 UID/GID 1001 运行，监听 3000。只读根文件系统要给 `/tmp` 和 `/app/.next/cache` 分配可写卷。内网存活和就绪探针分别指向 `/api/live`、`/api/ready`。
3. **切流前**，发布同版本静态目录，按 `dpl` 参数区分缓存，保留旧版哈希文件。验证首页、登录、上传和消息。动态页面与含 nonce 的响应保持不缓存。
4. **下线时**，预停止钩子写排空标记，检查 ready 返回 503、live 仍返回 200，待已有请求结束后退出。回滚时一起恢复镜像、静态目录与对应运行配置。

[多副本实施记录](archive/k8s.md)保留钩子示例和静态资源回读方法。[容器工作流](../../.github/workflows/release-container.yml)说明如何发布多架构制品。
