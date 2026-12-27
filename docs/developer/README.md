# MCMods-cn 前端开发文档

[仓库首页](../../README.md) · [用户使用文档](../user-guide/README.md) · [项目约定](../../AGENTS.md) · [设计系统](../../DESIGN_SYSTEM.md)

## 先跑通一个页面

1. 按[本地开发与部署](local-development.md)安装锁文件依赖，启动后端和前端。
2. 从首页切换到登录页，对照[架构与数据流](architecture.md)追踪路由、语言包和表单状态。
3. 改完代码后按[测试与联调](testing-and-qa.md)跑静态检查和单元测试，重新构建，再用真实浏览器验证。

## 按任务找入口

| 要改的行为 | 读代码 | 核对结果 |
| --- | --- | --- |
| 首页、分类与搜索 | [首页](../../app/_components/home-page.tsx) · [目录状态](../../app/_lib/catalog-state.ts) | [分类与账号回归](../../browser-tests/catalog-and-auth.browser.mts) |
| 登录、注册、第三方账号 | [登录面板](../../app/_components/site-login-panel.tsx) · [回到本站后的选择](../../app/_components/oauth-callback.tsx) | [登录场景](../../browser-tests/login-pixel-scene.browser.mts) · [页脚和授权](../../browser-tests/footer-oauth.browser.mts) |
| 语言切换与文案 | [词典](../../app/_locales) · [路由词条](../../app/_lib/route-messages.mts) | [八语契约](../../app/_lib/i18n-resources.test.mts) |
| 编辑、图片与配方 | [编辑器](../../app/_components/editor/editor-shell.tsx) · [文件选择](../../app/_components/file-drop-zone.tsx) · [配方卡](../../app/_components/unified-recipe-card.tsx) | [设计与裁切规则](../../DESIGN_SYSTEM.md) · [模型与蓝图渲染器](../../lib/mcmods-exporter/renderer/README.md) |
| 游戏资料导入 | [资料工作区](../../app/_components/mod-content-workspace.tsx) · [导入面板](../../app/_components/mod-catalog-data.tsx) | [真实导出包联调](testing-and-qa.md#真实资料与游戏导出包) |
| 消息、会话和权限 | [实时入口](../../app/_components/realtime-bridge.tsx) · [登录快照](../../app/_lib/auth.ts) · [后台面板](../../app/_components/admin-panels.tsx) | [消息回归](../../browser-tests/realtime.browser.mts) · [后台数据保护](archive/admin-data-integrity.md) |
| 构建与多副本 | [构建约束](../../app/_lib/build-policy.mts) · [容器](../../Dockerfile) | [持续集成](../../.github/workflows/ci.yml) · [镜像发布](../../.github/workflows/release-container.yml) |

## 历史材料

[归档索引](archive/README.md)保留专项审计、修复记录、操作说明和界面截图。复现历史问题时以记录中的提交为准。当前部署参数见[本地开发与部署](local-development.md)，最新结果以目标提交的 CI 为准。
