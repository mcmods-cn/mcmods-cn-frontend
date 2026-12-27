# 前端历史材料

[开发文档](../README.md) · [当前部署流程](../local-development.md) · [当前测试方法](../testing-and-qa.md)

以下材料保留各次验收时的环境、提交和限制。截图配对存放在 [ui 目录](ui)，可从[界面验收记录](ui/README.md)按功能查找。

## 开发与运维专题

| 主题 | 内容 |
| --- | --- |
| [后台数据完整性](admin-data-integrity.md) | 读写权限、编辑冲突、审核与敏感配置 |
| [状态与草稿恢复](frontend-state-recovery.md) | 表单、跨标签页、缓存、上传和失败恢复 |
| [页脚与第三方登录](footer-oauth-live.md) | 使用隔离后端、本地授权替身和 HTTPS 代理验证回调 |
| [多副本与回退](k8s.md) | 排空、静态资源留存、发布和回滚细节 |
| [2026 年 11 月验收与依赖审查](validation-2026-11.md) | 从原仓库首页迁入的构建、联调和依赖版本记录 |

## 按日期查审计记录

| 日期 | 记录 |
| --- | --- |
| 2026-10-02 | [全项目审查摘要](audit/20261002/SUMMARY.md) · [前端共享模块](audit/frontend-shared-20261002.md) |
| 2026-10-03 | [补充验收](audit/acceptance-20261003.md) |
| 2026-10-24 | [修复批次与验证边界](audit/repairs-20261024.md) |
| 2026-11-01 | [跨标签页认证写入顺序](audit/authentication-write-ordering-20261101.md) |
