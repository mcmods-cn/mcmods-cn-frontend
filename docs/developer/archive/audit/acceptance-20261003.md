# 剩余验收：2026-10-03

本轮从已合并审计的 `4a611deb25125cc04928512b25765512743c10a3` 创建
`codex/acceptance-followup-20261003`。原前端 #6 已合并；本轮交付为草稿
[前端 #7](https://github.com/mcmods-cn/mcmods-cn-frontend/pull/7)，关联
[后端 #7](https://github.com/mcmods-cn/mcmods-cn-backend/pull/7)。
完整的跨仓库问题、逐文件证据、环境及最终回归记录由后端
[验收记录](https://github.com/mcmods-cn/mcmods-cn-backend/blob/main/docs/developer/archive/audit/20261003/ACCEPTANCE.md) 汇总。下列本地结果绑定本轮实际执行版本；
远端 CI 按各 PR 当前 HEAD 单独核查，不以局部通过代替完整回归。
最终清单 664 文件，662 个纳入人工审查，2 个合理排除（锁文件与二进制）；
阅读及语义证据由关联后端台账按最终指纹发布，测试覆盖不使用这个分母。

## 已实现的行为

| 稳定 ID | 页面与变化 | 已执行证据 |
| --- | --- | --- |
| OCT03-FP-001 | 未解析引用类型读取失败可独立重试，保留搜索、过滤和页码。 | 旧产物 RED；真实 production React 的失败/Retry、七类来源及空续页回退通过。 |
| OCT03-FP-002 | About 界面语言切换保留人工编辑，不重读覆盖草稿；内容语言切换仍隔离读取。 | 旧产物 RED；语言、读取失败、CAS 冲突及重试断言通过。 |
| OCT03-FP-003 | 更新日志按请求代次隔离续页，返回上一页后迟到结果无效；读取失败提供重试。 | 旧产物 RED；真实游标交错、双语草稿和发布状态通过。 |
| OCT03-FP-004 | 资源补全按实际 ID/种类/注册表/语言/会话确定请求范围，等值新数组不会重复请求。 | 真重复请求 RED；原严格批量请求次数及语言切换断言通过。 |
| OCT03-FP-005 | 导出忙碌时保留模态焦点，关闭后显式恢复仍连接的原焦点元素。 | 忙碌 Tab 和关闭恢复分别 RED；r6 全 11 项严格断言通过。 |
| OCT03-FS-001 | 跨标签页应用合法、有限且更新的界面语言偏好，拒绝过时事件，不改变认证状态。 | 旧 storage 事件 RED；六项单元和原生浏览器事件通过。 |
| OCT03-FS-004 | AI供应商/模型/任务绑定在最新配置成功读取后才开放编辑，失败只读重试，跨面板保留刚保存的完整配置及预算。 | 三种原版真实RED；四项生产页面回归、有限角色与完整回归通过。 |
| OCT03-R-001 | 服务器列表测试排除Next隐藏流式暂存输入，仍严格要求唯一可见控件，保留原scope/cursor断言。 | 自然hidden S:1/visible观察、旧选择器同形RED、新GREEN和两个visible负例拒绝；最终整次170项通过。 |
| OCT03-FS-005 | 日志轮询夹具等待精确游标响应及新DOM marker，保持原时钟、次数、去重和卸载断言。 | 旧R8定向、新R9定向和完整170项通过；测试同步问题，不计产品漏洞。 |
| OCT03-FS-003 | 权限设置在三个初始快照成功后才开放编辑，失败可明确只读重试，取消旧账号读取。 | 旧产物受控迟到读取确实覆盖已选角色；初始门/Retry/旧账号及原 FS024 在R9定向及完整回归通过。 |
| OCT03-FS-002 | 审核队列使用同步代次守卫，同轮双击仅请求一次续页；旧完成不能解锁新范围。 | 旧产物重复 cursor GET 的 RED；新产物严格双击、两页去重及单次签名通过。 |
| OCT03-DB-002 | 已解码小图全alpha255且opacity1的独立平面单遍绘制；半透明上下文、大图、读取失败及合并模型保持原路径，迟到PNG不再分析已释放材质。 | 原2遍RED→1遍GREEN；上下两面/alpha/257px/读取失败及释放通过，四张旧新原生PNG SHA一致，最终9项原生/170项完整回归通过。 |
| OCT03-R-002 | 未完成PNG卸载测试观察路由/DOM就绪，保留canvas卸载、真实fetch取消及全部迟到资源断言。 | 默认load真实timeout保留，修复后完整回归通过。 |
| OCT03-DB-001 | 静止结构场景停止重复 GPU 提交，相机、切层、尺寸和迟到纹理变化仍重绘。 | 原生 WebGL RED；七项准入、切层、恢复、释放与未完成加载取消均通过。 |

低风险重试和焦点修复继续复用既有词条，没有复制源语言填充词条覆盖率。
正式行为、输入保留与角色边界见 [状态恢复说明](../frontend-state-recovery.md)
和 [后台数据完整性说明](../admin-data-integrity.md)。结构渲染说明在
`lib/mcmods-exporter/renderer/README.md`，原预算和安全拒绝未放宽。

## 测试与复现

遵循 `package-lock.json`，使用 Node 24.19.0、npm 11.9.0、Playwright 1.62.1
及其 Chromium；需要浏览器时按项目约定安装浏览器与系统依赖。

```sh
npm ci
npm run check
npm test
NEXT_PUBLIC_SITE_URL=https://www.example.test \
NEXT_PUBLIC_API_BASE_URL=https://api.example.test \
NEXT_PUBLIC_YGGDRASIL_API_ROOT=https://api.example.test/api/yggdrasil/ npm run build
npm run test:browser
```

R003/R004后346项单元再次通过（7.890秒），check再次通过（33.805秒）；R12 production build通过
（20.978秒），构建ID `E675K3FL_H3dwsGZxnolN`，运行提交 `c6410b7`，测试修复 `d24052a4`/`6702d04`。
最终R8整次170PASS、0FAIL、0CANCEL、0SKIP，448.599秒，运行中源码和构建指纹无漂移。
R6整次170通过记录保留；之后独立live测试加真实CSP断言、R003修正纹理就绪，
未改production runtime。构建后的renderer README文档单独复查；精确当前live测试
另外通过。第一次类型检查的变量遮蔽失败保留。

FS003 修复前的 production 构建 ID 为 `ACokhErJZ9doR-SXy-iro`，业务与验收提交为 `7f52569`。
首轮完整浏览器 129 项有 124 PASS、4 FAIL、1 timeout CANCELLED，原失败保留；
fixture 的 DTO、必填值、请求就绪和视口目标问题分别纠正，实际产品缺陷另列。
FS003 修复前一次完整浏览器 161 PASS、0 FAIL、0 CANCEL、0 SKIP，命令退出码 0，430.370 秒。
运行代码和构建 ID 没有变化；运行中仅 renderer README 校正说明，保守文件指纹
守卫因此退出 1，此结果另存，不能改写成所有文件零漂移。最终 README 已全文复查。

`oct03-*.browser.mts` 运行真实 production 组件、原生对话框、键盘/指针、IndexedDB
和 WebGL，但明确控制本项目 API 响应以复现失败和竞态。它们不证明 PostgreSQL
落库、服务端权限、真实 OSS、邮件或付费 AI。真实前后端收藏旅程另外执行并记录。
SwiftShader/ANGLE 的短时结果不等于实体手机、全部显卡或长期显存行为。
真实联通另用当前Go和全新安装的独立Next dev副本执行，1PASS、0SKIP、4.535秒；
项目API未替换，真实nonce CSP/API origin、登录、收藏落库/刷新/取消与确认删除、
中英/390px及退出通过。610前端输入与1211Go运行前后无漂移，所属进程/子库/
44Redis key/NATS stream清理核实；26项工具回归通过，新增专属服务最终停止，原服务保留。
OCT03-A-004（后端工具）修复全新副本漏components/proxy问题；旧606枚举的复用副本
结果保留其不完整输入绑定边界，不能拿来证明全新复制成功。

冻结R9的原生进程诊断定位600k的15.479秒内部ReadPixels/Finish等待与软件GPU工作，
GPU进程累计57.01CPU秒，是软件进程CPU而非实体GPU耗时。OCT03-DB-002只优化
实际确认不透明的独立平面，层上下文保持两遍。R12产物在R6完整170项中的All
恢复9.738秒、相关长任务9.536秒；R7 All11.185秒、相关长任务11.001秒，
全用例最大12.380秒含初始工作。单独样本不作加速百分比结论，
大规模响应仍需改进，实体GPU、同步CPU立即取消和长期内存未验证。

## 环境兼容、依赖与发布

Docker 可选 BuildKit `proxy_ca` secret 只为安装命令提供受信代理 CA，保持严格 TLS；
实际镜像构建及非 root runtime 已验证，CA 不进入最终镜像。参见[容器构建](../../local-development.md#容器与多副本部署)。

当前 npm audit 发现 GHSA-vfj7-8cjw-p6xm：一个公告影响五个开发依赖包。
官方尚无兼容修复版本；生产 `omit=dev` 扫描无该公告。没有降低扫描门槛、降级
Next.js 或宣称开发依赖公告已修复；准确可达性和许可证结论见后端本轮安全报告。

本轮前端没有数据库迁移或付费服务依赖。后端的生产 Presence 密钥校验、蓝图
worker 补偿及显式标签索引操作须按对应后端文档发布。没有自动合并、生产部署、
真实数据外发或真实 AI 付费调用。

远端已实际启动 CI；首个 `7f52569` 版本的 npm-audit 与本地一样失败，
原因是上述未修复上游公告，其他检查提交本文时仍在运行。最终 HEAD 的结果以
交付时查询为准，保留该失败，不自动豁免安全门。

旧 CI 另发现 FS024 间歇失败（同一版本一 FAIL、一 PASS）：权限初始读取未完成时
控件可编辑，迟到读取覆盖已选默认角色。OCT03-FS-003 的确定性旧产物 RED 已复现
实际值丢失；保留该 CI 失败与原精确断言，该失败已确定性复现并修复，当前完整回归通过。

原R8整次164项曾有1个FS030请求同步断言失败；保留失败，不靠重试选绿。
15:00前核对f27ce5a远端quality/container四项通过，npm-audit两项仍失败；后续文档HEAD的CI由PR和交付答复另核对。
AI配置的同面板读取后多管理员并发整份PUT冲突策略仍未新增，不把本次初读/跨面板修复宣称为CAS治理。

1f5c77f的文档CI曾167PASS/1FAIL，ID-only选择器匹配Next隐藏SSR暂存与真实可见输入。
本地自然观察确有hidden S:1及一visible；动作时暂存已消失所以原本地case通过，不伪造自然RED。
OCT03-R-001用确定性同形隐藏副本验证旧选择器RED，新visible strictcount1通过，
两个visible反例仍拒绝；没有使用first/nth、隐藏真实UI或改原游标断言。
该阶段R9/168通过记录保留；本次另修改两个renderer文件并重建R12，完整170项及
全新610输入live通过。之前b46d533质量/容器四项通过、npm-audit两项仍失败；
新c6410b7及后续文档HEAD的CI单独核查，pending不记PASS。


## 最终 CI 纹理就绪修复与复验

`21c3a72` 的一项远端 quality 实际为169PASS/1FAIL；失败是新增纹理等待
继承默认5秒，而600k软件渲染的长任务会阻塞页面检查。失败诊断已经有6个
真实纹理及后续单遍绘制，完整日志通过已授权GitHub连接器取得。
OCT03-R-003在 `d24052a4` 把真实纹理与原生draw同时纳入原有60秒门；
保留120秒整例预算和全部绘制、切层、卸载、错误与资源释放断言。
受控迟到6秒PNG的旧测试确实5秒超时，新测试通过；最初私有runner导入sharp
路径错误单列为启动失败，没有当作回归RED。

最终同次R7完整浏览器170PASS/0FAIL/0CANCEL/0SKIP，450.308秒，
exit0、文件漂移0、R12构建ID不变；包含全部9个原生渲染用例。
check及346unit再次exit0。此轮只修改测试同步，未修改production runtime，
无需重建相同产物；原R6通过、远端169/1失败和定向对照均保留。
本次All恢复11.185秒，不能用独立样本宣称生产性能提高；响应仍需改进。
真实610输入前后端旅程和Go1213输入与已完成门仍逐字节一致。
远端新代码及最终文档/台账HEAD的CI在PR与交付时单独核查，pending不记PASS。


## 社区翻译测试就绪与最终复验

`d24052a4`的一轮quality为169PASS/1CANCEL，另一轮PASS；全部9项原生渲染
均PASS，取消项是原社区翻译30秒整例超时。CI没有阶段/请求trace，不能
断言自然超时的具体时序。受控迟到偏好复现旧first按钮实际为Report、翻译POST0，
旧测试继续等待不存在的中文轮询。OCT03-R-004在 `6702d042` 精确选择翻译按钮，
初始偏好受控挂起后再释放；偏好按场景显式变更，不依赖请求序号。
新回归保留30秒预算、中文/法文目标序列及拒绝迟到中文标题，增加实际请求
ERR_ABORTED、迟到provider返回及法语标题保持检查。原networkidle并非业务完成信号；
中间5秒等待失败及旧CI取消记录保留，不靠重跑选择绿色结果。

最新R8同次完整浏览器170PASS/0FAIL/0CANCEL/0SKIP，448.599秒，
exit0、文件及构建ID漂移0；仍使用未变的R12产物，全部9个原生用例通过。
最终check/unit 33.805/7.890秒、exit0，346unit/0SKIP。
本次All恢复9.169秒，样本波动不用于生产加速结论。R6/R7通过及两次CI
失败分别保留；runtime609、Go1213及fresh-live610实际输入保持，README差异
属于已复查文档。新代码与最终文档HEAD的CI另核，不将pending记为PASS。

代码提交 `6702d04` 的两项quality及两项container已经PASS；npm-audit两项上游公告FAIL。后续文档HEAD另查询，未完成不记PASS。
