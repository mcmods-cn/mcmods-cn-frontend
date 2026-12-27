# 页脚与第三方账号的浏览器回归

常规 CI 用 `npm run test:browser` 跑生产构建。用例包含八种界面语言的 390 × 844 触屏检查、两种主题、备案保存与清除、OAuth 图标和提示、后台表单对齐、未保存提示及账号安全状态。只跑相关文件时可使用以下命令。

```sh
node --test --test-concurrency=1 browser-tests/footer-oauth.browser.mts browser-tests/admin-infra.browser.mts
```

## 在隔离环境验证真实回调

[全栈用例](../../../browser-tests/live-footer-oauth.mts) 会修改站点设置、创建临时用户并走真实登录流程。为它单独提供已登记的本机测试数据库。用例启动 Go 应用、Next standalone、HTTPS 代理和模拟授权服务，结束时关闭这些进程。数据库由创建它的测试环境管理。

1. 在后端使用隔离测试环境提供的 `MCMODS_TEST_TARGET_FILE`、`MCMODS_TEST_OWNER`、`DATABASE_URL` 和相同的 `MCMODS_TEST_DATABASE_URL`。目标为回环地址，进程或容器归属由后端校验。设置 `APP_ENV=test`、`MCMODS_SKIP_DOTENV=true`、`MCMODS_RUN_DB_INTEGRATION=1`、`DB_SCHEMA_MODE=verify` 和 `FRONTEND_ORIGIN=https://www.example.test`。为本次安装生成独立的应用密钥、管理员邮箱和密码。
2. 先运行 `go run ./cmd/db-initialize`，再分别运行 `go run ./cmd/db-initialize -verify` 和 `go run ./cmd/db-initialize -bootstrap-admin`。在后端执行 `go build -o <临时可执行文件> ./tools/testing/oauth_browser.go`。这个入口只供显式编译，调用应用的 `app.Run()`，仅将 GitHub 令牌交换和用户资料这两个 HTTPS 请求交给本地模拟服务。
3. 在前端按 [CI](../../../.github/workflows/ci.yml) 的三个公开地址构建 production standalone。准备仅供回环测试使用的临时 TLS 证书和私钥。将下表变量传给测试进程，再运行 `node --test browser-tests/live-footer-oauth.mts`。

| 环境变量 | 取值 |
| --- | --- |
| `MCMODS_LIVE_OAUTH_BINARY` | 上一步编译的后端测试入口绝对路径 |
| `MCMODS_LIVE_BACKEND_ORIGIN`、`INTERNAL_API_BASE_URL` | 同一空闲本机地址，例如 `http://127.0.0.1:37670` |
| `MCMODS_LIVE_FRONTEND_ORIGIN` | 另一个空闲本机地址，例如 `https://127.0.0.1:37671` |
| `MCMODS_LIVE_TLS_KEY`、`MCMODS_LIVE_TLS_CERT` | 临时密钥和证书的路径，仅限此测试实例 |
| `MCMODS_LIVE_PASSWORD` | 本次实例的初始管理员密码，通过进程环境注入 |
| `MCMODS_BROWSER_CHANNEL` | 使用已安装的 Chrome 时设为 `chrome`，使用 Playwright Chromium 时留空 |
| `MCMODS_LIVE_SCREENSHOTS` | 可选。指定独立的截图目录，文件名包含场景、尺寸和主题 |

测试沿用站内全栈用例的临时回环爬虫读取配额，结束时撤销该规则。授权导航、回调、登录和写操作均由浏览器或真实 API 直接完成。模拟服务验证一次性授权码、合成客户端凭据和令牌，无需任何真实第三方账号。测试会核对绑定前后的会话标识、重复回调的 `OAUTH_STATE`、确认解绑后的持久化结果，以及无密码账号收到的 `CANNOT_UNBIND_LAST_LOGIN_METHOD`。
