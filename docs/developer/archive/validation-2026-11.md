# 2026 年 11 月前端验收与依赖审查

本页保存原仓库首页中的历史结果。当前运行方法见[测试与联调](../testing-and-qa.md)。

## 版本与验收记录

发布前请按目标提交核对 GitHub Actions 中的构建、单元测试和 Chromium 结果。跨仓验收记录另行标注实际使用的前端产物、原始游戏包和外部服务。[前端 CI](https://github.com/mcmods-cn/mcmods-cn-frontend/actions/workflows/ci.yml) · [三仓验收台账](https://github.com/mcmods-cn/mcmods-cn-backend/blob/main/docs/developer/design-notes/governance.md#当前版本与验收)

下表记录 2026-11-23 对前端 `a71d99fb30227b5931468e078989b70ace882589` 的验收。`.test` 浏览器产物从 `e3015bb` 构建，之后两条提交仅调整实时消息与退出测试夹具，应用源码与锁文件逐文件一致。标准镜像在 `a71d99f` 单独构建。

| 检查 | 结果与运行范围 |
| --- | --- |
| `npm run check`、`npm test`、生产构建 | ESLint、TypeScript 和构建成功。418 项单元测试通过，零失败、零跳过 |
| `npm run test:browser` | 336 项通过，零失败、零跳过。使用 Playwright 1.62.1、Chromium `151.0.7922.34` 和合成 API。像素专项使用 `71e548a` 的 Fabric 开发原包，另含 9 项软件 WebGL 用例 |
| `npm run test:live` | 1 项通过，真实 Go API 和隔离 PostgreSQL 覆盖登录、收藏持久化、菜单退出及会话撤销。前端使用 Next 开发实例，控制器 `2861d71` 仅调整启动调度冲突检查，后端 Go 字节与 `db0acc9` 一致 |
| 站点隔离联调 | 标准前端镜像以 `nextjs`（UID 1001）启动，运行镜像 ID 为 `sha256:a26ee3a47387b16beb0008c980bcf6ca9451dfad4b5f21575bda6be6c4a8cafd`。可信本地 HTTPS `/service` 网关联通真实 API、PostgreSQL 18.6、Redis 和 JetStream |

早期 Chromium 运行曾因临时空间不足而失败。独立的前次完整套件另有两项软件 WebGL 超时，候选复跑全部通过。实体 GPU 和目标生产配置继续单独验收。账号回归可在同一隔离环境提供 `MCMODS_LIVE_FRONTEND_ORIGIN`、`MCMODS_LIVE_API_ORIGIN`、`MCMODS_LIVE_ACCOUNT` 和 `MCMODS_LIVE_PASSWORD` 后运行。使用合成账号，凭据仅存放于隔离运行环境。[账号测试](../../../browser-tests/live-backend.mts) · [界面实拍](ui/README.md)

真实资料链使用后端 `db0acc9`、前端 `a71d99f` 和 exporter `5d058d3`。Minecraft 1.20.1 Fabric 开发客户端生成的未修改 ZIP 的 SHA-256 是 `31a50489c64c63ee843f350ad84a0c1668dffecd3229795b1389cdca651782e1`。断点和续传保持同一上传，完成请求依次返回 201 和 200，导入队列实际投递与确认各一次、零重投。审核前匿名读取返回 403，独立审核后可匿名查看资源和配方。对象传输使用隔离的 OSS 协议夹具。正式发行 JAR 入世界仍需有效的标准 Minecraft 会话，目标云存储尚待验收。[三仓验收](https://github.com/mcmods-cn/mcmods-cn-backend/blob/main/docs/developer/design-notes/governance.md#当前版本与验收) · [公开配方实拍](ui/resource-steps-public-recipe.png)

## 依赖审查

2026-11-21 锁文件审查将 Next 升到 16.4.6、sharp 升到 0.35.5。自托管应用提供 Next 图片优化接口，允许的远端主机由 `next.config.ts` 限定。站点 Logo 接口先向后端确认设置写权限，再核对文件大小和 PNG、JPEG、GIF、WebP 的文件头。只有匹配后才调用原生解码器，随后校验实际格式、尺寸和动画帧预算。[Next 图片优化公告](https://github.com/advisories/GHSA-2464-fhr4-w9xw) · [sharp 公告](https://github.com/advisories/GHSA-wq5f-xc86-pv6w) · [站点 Logo 净化](../../../app/_lib/site-logo-image.mts)

2026-11-21 的 `npm audit` 从 15 条降为 4 条，均来自同一项 KaTeX 低危公告。2026-11-24 的锁文件统一使用修复后的 KaTeX 0.18.2，`npm audit --audit-level=low` 报告 0 条。两个数学插件仍声明依赖 0.16，由 `package.json` 的 `$katex` 约束统一版本。更新这项约束时，运行 Markdown 编辑器的 Chromium 用例，核对行内和块级 MathML、字体与公式错误恢复。渲染器继续显式使用 `trust: false`。[KaTeX 公告](https://github.com/advisories/GHSA-238p-pmpm-9mq7) · [Markdown 渲染](../../../app/_components/markdown-renderer.tsx)
