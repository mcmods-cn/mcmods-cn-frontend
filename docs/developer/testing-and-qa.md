# 测试与联调

[开发文档](README.md) · [本地开发与部署](local-development.md) · [历史验收记录](archive/README.md)

从前端仓库根目录运行。先按[本地开发](local-development.md#开发环境)安装依赖。Node 自带的测试运行器负责启动用例，Playwright 驱动浏览器。常规浏览器套件使用生产前端和受控的本机 API 响应。真实数据库及第三方回调另有独立入口。

## 提交前检查

```sh
npm audit --audit-level=high
node --test
npx tsc --noEmit
npx eslint
```

排查 README、环境变量、图表或翻译改动时，可单独运行下列测试。完整单元测试仍应执行一次。

```sh
node --test app/_lib/csp-policy.test.mts app/_lib/deployment-env.test.mts \
  app/_lib/sec001-plantuml-privacy.test.mts app/_lib/i18n-resources.test.mts
```

- [CSP](../../app/_lib/csp-policy.test.mts) 与[部署变量](../../app/_lib/deployment-env.test.mts)会直接读取根 README 和 `.env.example`。新增或改名时同步修改两处。
- [PlantUML 隐私](../../app/_lib/sec001-plantuml-privacy.test.mts)核对默认关闭、固定同源路径、自建说明与浏览器可访问的目标。
- [词典契约](../../app/_lib/i18n-resources.test.mts)检查八份词典的显式词条、重复键和占位符。回退文字能显示时也要验证该语言自己的译文。

## 生产浏览器回归

沿用 [CI](../../.github/workflows/ci.yml) 的公开测试域名重新构建。前端代码变动后需重新构建，否则测到的是上次的生产产物。以下示例使用 Bash。

```sh
export NEXT_PUBLIC_API_BASE_URL=https://api.example.test
export NEXT_PUBLIC_SITE_URL=https://www.example.test
export NEXT_PUBLIC_YGGDRASIL_API_ROOT=https://api.example.test/api/yggdrasil/
npx next build
node scripts/check-build.mjs
npx playwright install chromium
npm run test:browser
```

有本机 Google Chrome 时可以设置 `MCMODS_BROWSER_CHANNEL=chrome`。下面只跑登录、页脚授权、目录与账号三组。`MCMODS_LOGIN_SCREENSHOTS` 可省略，提供时会将简体中文截图写入指定目录，重复执行会覆盖同名图。

```sh
MCMODS_BROWSER_CHANNEL=chrome MCMODS_LOGIN_SCREENSHOTS=./out/login \
  node --test --test-concurrency=1 \
  browser-tests/login-pixel-scene.browser.mts \
  browser-tests/footer-oauth.browser.mts \
  browser-tests/catalog-and-auth.browser.mts
```

Windows PowerShell 可在当前终端设置 `$env:MCMODS_BROWSER_CHANNEL = "chrome"`，再把 `node --test` 和三个文件名写在同一行运行。[生产夹具](../../browser-tests/fixture.mts)会在回环地址启动 standalone 服务、建立独立浏览器上下文并检查意外请求。测试结束后由夹具关闭进程。部分图形专项需要额外样本，报告时单列跳过项。

| 检查场景 | 观察点 |
| --- | --- |
| 1920 × 1080、1440 × 900、1280 × 800 和 1280 × 720 | 画布铺满主区域，四个角色完整可见。检查八向跟随、聚焦、显示与隐藏密码，以及切换主题时的云层连续性、姿态和表单内容 |
| 768 × 1024、390 × 844、1023 与 1024 像素分界 | 窄屏角色位于表单上方，注册页可纵向滚动，无横向溢出。检查触控目标、暂停和标题与画布实际像素的对比度 |
| 键盘和系统偏好 | Tab 顺序、焦点外环、空格切换、强制颜色、减少动态效果、缩放后布局 |
| 第三方登录 | 八语言查看创建与绑定选项，登录已有账号后回原流程，核对空密码、错误重试和成功结果 |
| 多个标签页 | [消息流回归](../../browser-tests/realtime.browser.mts)核对连接共享、隐藏恢复、切换账号和请求次数 |

## 真实账号与第三方回调

账户用例会写入收藏、调整语言并退出。请使用自己管理的隔离环境和合成账号，凭据由运行环境注入。按[后端隔离说明](https://github.com/mcmods-cn/mcmods-cn-backend/blob/main/docs/developer/design-notes/testing-isolated-environment.md)准备数据库，启动真实 API 和指向该 API 的前端。

1. 为[账号回归](../../browser-tests/live-backend.mts)设置 `MCMODS_LIVE_FRONTEND_ORIGIN`、`MCMODS_LIVE_API_ORIGIN`，均为本机回环地址。设置合成账号 `MCMODS_LIVE_ACCOUNT` 与 `MCMODS_LIVE_PASSWORD`，核对后端允许的前端来源，执行 `npm run test:live`。
2. 验证页脚与第三方账号时，按[完整环境清单](archive/footer-oauth-live.md)准备测试后端、独立数据库和本地 HTTPS 证书，执行 `node --test browser-tests/live-footer-oauth.mts`。该用例会改站点设置、创建临时用户，授权交换由本机模拟服务应答。
3. 记录前后端提交、测试身份范围和真实数据改动。对外提供截图前检查账号、链接和请求信息，清理本次隔离环境。

## 真实资料与游戏导出包

根据要验证的行为选择对应入口。各命令的文件路径都要换成本次隔离环境生成的文件。

| 目标 | 准备与运行 |
| --- | --- |
| [配方像素](../../browser-tests/recipe-slot-pixels.browser.mts) | 将 `MCMODS_TEST_VANILLA_GEOMETRY_ZIP` 指向 Minecraft 1.20.1 的 `minecraft` 单命名空间、`all` 模式导出原 ZIP。缺少时该专项跳过 |
| [真实资料目录](../../browser-tests/audit-recipe-live.mjs) | 后端先准备人工资料、导入资料、混合资料和独立审核。运行清单包含三仓提交、回环地址、公开编号及期望数量和概率。需要可用的图形显示 |
| [游戏导入全程](../../browser-tests/audit-game-live.mts) | 后端先运行 `TestAuditLiveGameJourneyFixture`，按清单地址启动前端，核对上传摘要、匿名可见范围、审核后配方与图标 |

```sh
MCMODS_TEST_VANILLA_GEOMETRY_ZIP=/path/to/minecraft.zip \
  node --test browser-tests/recipe-slot-pixels.browser.mts
MCMODS_AUDIT_RECIPE_RUNTIME=/path/to/recipe/runtime.json \
  node browser-tests/audit-recipe-live.mjs
MCMODS_AUDIT_JOURNEY_RUNTIME=/path/to/journey/runtime.json \
  node --test browser-tests/audit-game-live.mts
```

若运行中的目录服务来自另一份干净检出，`MCMODS_AUDIT_FRONTEND_CHECKOUT` 要指向对应提交。保留每次运行的独立结果和失败记录。真实队列与数据库后置条件还需在[后端验收流程](https://github.com/mcmods-cn/mcmods-cn-backend/blob/main/docs/developer/design-notes/testing-isolated-environment.md#真实游戏包经浏览器和-jetstream-的验证)核对。
