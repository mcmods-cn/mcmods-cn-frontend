# MCMods-cn 前端

MCMods-cn 是面向 Minecraft 玩家的资源社区。玩家可以按游戏版本找模组、查配方、下载整合包、挑选服务器。创作者可以导入作品、编写资料、提交审核，站务人员在后台维护内容和账号。

**[📘 用户使用文档](docs/user-guide/README.md)**　·　**[🛠️ 开发者文档](docs/developer/README.md)**　·　**[🎨 设计系统规范](DESIGN_SYSTEM.md)**

本仓库提供 Next.js App Router 网站，使用 React、TypeScript 和 Tailwind CSS。相关项目有 [Go 后端与任务服务](https://github.com/mcmods-cn/mcmods-cn-backend) 和 [游戏资料导出工具](https://github.com/mcmods-cn/mcmods_exporter)。

## 快速启动

使用 Node.js 24，CI 和容器固定为 24.19.0。在本机启动后端，让它允许 `http://localhost:3000` 访问。首次安装时从[配置样例](.env.example)创建本地配置，已有 `.env.local` 可跳过复制。

```sh
npm ci
cp .env.example .env.local
npm run dev
```

打开[前端首页](http://localhost:3000)，查看[后端就绪状态](http://localhost:8080/ready)。Windows PowerShell 用 `Copy-Item .env.example .env.local`。端口不同或使用容器时，按[本地开发与部署](docs/developer/local-development.md)配置两端地址。

## 构建期配置

`NEXT_PUBLIC_*` 会进入浏览器产物，修改后重新构建。生产地址使用 HTTPS。请把密码和服务密钥留在后端。

| 变量 | 用法 |
| --- | --- |
| `NEXT_PUBLIC_API_BASE_URL` | 必填。公开 API 根地址，可包含路径前缀 |
| `NEXT_PUBLIC_SITE_URL` | 必填。站点的协议、主机和可选端口 |
| `NEXT_PUBLIC_YGGDRASIL_API_ROOT` | 可选。游戏认证服务的发现地址 |
| `NEXT_PUBLIC_ICONFONT_SYMBOL_URL`、`NEXT_PUBLIC_ICONFONT_SYMBOL_INTEGRITY` | 可选。图标脚本地址和 SHA-384 完整性摘要一起填写 |
| `NEXT_PUBLIC_DRAWIO_ORIGIN` | 可选的独立 HTTPS 图表服务来源，必须加入 PUBLIC_ORIGIN_ALLOWLIST。默认使用 https://embed.diagrams.net |
| `NEXT_PUBLIC_CSP_CONNECT_ORIGINS` | CSP 额外连接来源，含直传文件的目标 |
| `NEXT_PUBLIC_CSP_IMAGE_ORIGINS` | CSP 额外图片来源 |
| `NEXT_PUBLIC_CSP_MEDIA_ORIGINS` | CSP 额外音视频来源 |
| `NEXT_PUBLIC_CSP_FONT_ORIGINS` | CSP 额外字体来源 |

CSP 各项用逗号分隔精确来源，不带路径或通配符。生产构建用 `PUBLIC_ORIGIN_ALLOWLIST` 核对公开来源，多副本可用 `NEXT_DEPLOYMENT_ID` 标记同一次构建。`INTERNAL_API_BASE_URL`、`SITE_ASSET_ORIGINS` 和 `FRONTEND_DRAIN_FILE` 只在服务端运行时设置。

PlantUML 默认关闭。启用前，先把本站的 `/plantuml` 反向代理到自建 PlantUML 服务，让图表原文留在部署方控制的环境中。详见[请求与内容安全](docs/developer/architecture.md#请求与内容安全)。

## 验证与发布

按[测试与联调](docs/developer/testing-and-qa.md)运行单元测试、静态检查和生产浏览器回归。部署前检查[镜像、探针与回退](docs/developer/local-development.md#容器与多副本部署)。修改页面前阅读[仓库约定](AGENTS.md)和[设计系统](DESIGN_SYSTEM.md)。
