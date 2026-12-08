# 给 agent 的仓库须知

动手前读 [CONTRIBUTING.md](CONTRIBUTING.md)，按其中「修改与验证」「发布」逐条执行。最容易漏的几件：

- 改了插件就同步升版本：插件 `package.json`、插件 `CHANGELOG.md`（`## [版本] - 日期`）、根 README 的版本表与固定版本安装串。提交前运行 `npm run check`。
- npm 发布走标签：推 `<插件名>@<版本>` 注释标签，由「发布」工作流经 Trusted Publishing 发出；包还没绑定时先在本机发布再推标签（工作流会跳过已发布的版本）。
- 推送、打标签、发 Release、发 npm 都是对外发布，先得到仓库所有者同意。
