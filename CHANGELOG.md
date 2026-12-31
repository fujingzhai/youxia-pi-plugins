# 合集变更

各插件的版本变更见各自目录的 `CHANGELOG.md`（Pi 更新插件后据此显示）。这里只记合集本身的维护。

## 2026-12-31

- 增加独立维护的 `pi-subscription-qoder`，沿用 `qoder-cn` 与 `qoder`。检查和发布流程加入构建、类型检查、单元测试和 Pi 会话恢复测试。

## 2026-12-08

- 建立合集。`pi-conversation-outline`、`pi-zh-slash` 从各自的独立仓库迁入，完整提交历史随迁，旧标签 `vX.Y.Z` 改名为 `<插件名>@X.Y.Z`；npm 包名不变。原仓库存档。
- 新增 `pi-peek-dsh`（npm 上 `pi-peek` 已被他人占用，故取此名）。
- 统一检查（`npm run check`）、三平台 CI，以及按 `<插件名>@<版本>` 标签经 Trusted Publishing 发布 npm 的工作流。
- 三个包都绑定本仓库的 Trusted Publishing，原独立仓库的绑定已解除；各发一个小版本经工作流发布，启用绑定（新绑定须在 2 天内发布一次）。
