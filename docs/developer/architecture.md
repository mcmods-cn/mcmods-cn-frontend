# 前端架构与数据流

[开发文档](README.md) · [本地开发与部署](local-development.md) · [测试与联调](testing-and-qa.md)

网站使用 Next.js 16 App Router、React 19、TypeScript 和 Tailwind CSS 4。页面负责导航和展示，业务数据、权限判定和异步任务由 Go 后端负责。修改组件或路由前，按 [AGENTS.md](../../AGENTS.md) 阅读本地 `node_modules/next/dist/docs/` 中对应版本的指南。

## 一次页面访问

```mermaid
flowchart TD
    A["浏览器请求页面"] --> B["proxy.ts 生成请求专用 nonce 和路由提示"]
    B --> C["根布局读取界面语言和站点品牌"]
    C --> D["选择路由所需词条"]
    D --> E["页面和领域组件"]
    E --> F["浏览器接管交互"]
    F --> G["领域 API 与会话快照"]
    G --> H["Go API 校验权限并返回数据"]
    H --> I["更新当前账号下的视图"]
```

| 目录或文件 | 职责 |
| --- | --- |
| [app](../../app) | `page.tsx` 对应页面，`[siteId]` 等目录保存动态路由。`route.ts` 处理探针、站点图片和语言包等 HTTP 入口 |
| [app/layout.tsx](../../app/layout.tsx) | 强制动态渲染，从当前请求读取语言、主题初始化所需的 nonce 和品牌数据，组织共享上下文 |
| [app/_components](../../app/_components) | 首页、目录、登录、编辑、审核等领域组件。需要状态、事件或浏览器能力的模块从客户端边界进入 |
| [app/_components/ui](../../app/_components/ui) | 仓库维护的基础控件。表单、弹窗、页签、提示和图标优先从这里复用 |
| [app/_lib](../../app/_lib) | 领域请求、会话、翻译、共享查询、校验与相邻单元测试 |
| [components](../../components) 和 [渲染器](../../lib/mcmods-exporter/renderer/README.md) | Three.js、皮肤、蓝图和模型展示。按查看器生命周期释放图形资源 |

目录页在地址里保留参与导航的搜索、筛选和翻页条件。切换查询时，结果、计数、加载状态和错误应对应同一次请求。后台在[面板表](../../app/_components/admin-panels.tsx)分别声明读取、写入、执行能力，服务端对每次操作再检查授权和项目范围。

## Geist 设计与交互

以[设计系统](../../DESIGN_SYSTEM.md)和[全局样式](../../app/globals.css)为准。沿用本地字体栈、语义色和间距。基础样式、组件、工具类、可访问性规则各有层级，主题通过根节点切换。卡片一层细边框，浮层使用专用阴影。

- 导航用链接，操作用按钮。控件有可见标签，组合输入通过 `.focus-group` 只显示一个外侧焦点环。在 390 像素宽度检查换行、触摸目标和横向溢出。
- 动画只改变 `transform` 和 `opacity`。减少动态效果时立即呈现最终状态。装饰内容不进入键盘顺序。
- [登录表单](../../app/_components/site-login-panel.tsx)只把焦点坐标和密码是否可见传给[装饰画布](../../app/_components/login-pixel-scene.tsx)。画布铺满表头和页脚之间的登录区域，窄屏上角色排在表单上方。[场景控制器](../../app/_components/login-scene/motion.ts)按明文避视、聚焦探头、空闲跟随的顺序决定姿态。切换站点主题时，昼夜地形共用同一时钟，过渡持续 760 毫秒。页面隐藏、画布离屏、手动暂停或系统要求减少动态效果时停止逐帧绘制。暂停与减少动态效果时仍会直接切换避视姿态。

## 八种界面语言

[界面语言表](../../app/_lib/ui-locale.mts)解析语言别名，默认简体中文。文件名和网页语言标记有区别。

| 词典文件名 | 页面语言标记 |
| --- | --- |
| `zh-CN`、`zh-TW`、`en-US` | `zh-CN`、`zh-TW`、`en-US` |
| `ja`、`fr`、`de`、`es`、`ru` | `ja-JP`、`fr-FR`、`de-DE`、`es-ES`、`ru-RU` |

1. 在[八份词典](../../app/_locales)的相同层级写入译文。保留 `{name}`、`{count}` 等占位符的名称和出现次数。
2. [词典加载](../../app/_lib/locale-dictionaries.mts)区分显式译文和回退结果。新增页面或跨页面使用词条时检查[路由词条投影](../../app/_lib/route-messages.mts)，让首屏只带所需文本。
3. 组件通过 [useI18n](../../app/_lib/i18n-provider.tsx) 取文案。运行 `node --test app/_lib/i18n-resources.test.mts`，再切换长文本语言核对按钮、错误提示和草稿。

## 会话与跨标签页共享

[apiRequest](../../app/_lib/api.ts)添加请求头、携带凭据、解析 `data` 和错误信息，支持空的 204 响应。遇到限流时遵循 `Retry-After`。身份变化时，[auth](../../app/_lib/auth.ts)更新会话代际并中止旧工作。登录、注册和退出等写入由[认证协调器](../../app/_lib/authentication-mutation.mts)通过 Web Locks 或 [SharedWorker](../../public/authentication-write-worker.js)协调。

```mermaid
flowchart TD
    A["已登录且页面可见"] --> B{"能共享连接吗？"}
    B -->|能| C["同一会话下一个标签页持有事件流"]
    C --> D["发送失效或连接状态提示"]
    D --> E["其他标签页按自己的会话重读"]
    B -->|不能| F["各自连接，显示独立模式"]
    E --> G["更新消息与未读数"]
    F --> G
```

[RealtimeBridge](../../app/_components/realtime-bridge.tsx)在页面恢复可见时刷新状态。[事件传输](../../app/_lib/realtime-transport.mts)使用 Web Locks 与 BroadcastChannel 协作，标签页之间只发送刷新或状态信号。消息正文、会话凭据和未读数留在各自页面。[查询缓存](../../app/_lib/realtime-query-cache.mts)按用户、通知类别或会话区分数据。验证时同时打开两个标签页，切换账号并检查重连后的未读数。

## 投稿与资料导入

[导入面板](../../app/_components/mod-catalog-data.tsx)区分资料版本。沿用 [ZIP 预检与任务接口](../../app/_lib/mod-export-api.ts)、[上传器](../../app/_lib/oss-upload.ts)、[上传恢复](../../app/_lib/mod-export-upload-store.ts)和[可取消轮询](../../app/_lib/job-polling.mts)。显示进度时区分上传、排队、部分导入、审核和公开。版本或账号变化后，迟到的响应不能改写当前工作区。具体操作见[投稿指南](../user-guide/03-submit-import-and-review.md)。

## 请求与内容安全

- [proxy.ts](../../proxy.ts)为匹配的页面请求创建独立 nonce，传递 CSP，返回 `private, no-store`。代理层保留框架的 `Vary` 字段，避免跨用户或跨语言重用页面。
- [CSP 来源表](../../app/_lib/csp-policy.mts)按连接、图片、媒体和字体分别组装来源。生产脚本采用 nonce 和 `strict-dynamic`。新增图床同时检查浏览器图片规则、上传连接目标和服务端的[资产地址校验](../../app/_lib/server-api-url.ts)。
- [Markdown 配置](../../app/_lib/markdown-config.ts)默认关闭 PlantUML，启用时只接受同源 `/plantuml`。部署方将此路径转发给自建服务。[正文渲染](../../app/_components/markdown-renderer.tsx)与[独立编辑器](../../app/_components/tools-plantuml.tsx)共用该约束。
- 公开构建值和内部运行参数分开管理。新增环境变量或修改地址规则时，同步更新[配置样例](../../.env.example)、[仓库首页](../../README.md#构建期配置)和相应契约测试。
