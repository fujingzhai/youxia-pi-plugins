# 维护约定

## 结构

- 根目录是合集说明与检查入口，不是 Pi 插件。Pi 的 git 来源只能整仓安装、不能选子目录，所以安装一律走 npm 包名，根目录不声明任何资源。
- 文档分层：About 只写仓库定位；首页列插件与通用安装方式；细节放插件目录；README 只写现状，验证细节写进 CHANGELOG 或 Release。表述简洁，不加发布套话。
- 变更记录按插件写在各自目录的 `CHANGELOG.md`，标题用 `## [版本] - 日期`：Pi 更新插件后读包根目录的这个文件，按版本号显示新条目。根目录 `CHANGELOG.md` 只记合集本身的维护。
- 每个 `pi-*` 子目录是独立 npm 包：目录名＝包名，含 `package.json`、README、CHANGELOG、MIT 许可与 `test.mjs`；`repository.directory` 写子目录名，关键词带 `pi-package`（pi.dev 插件库据此收录）。
- Pi 自带的包（`@earendil-works/pi-*`、`typebox`）只写进 `peerDependencies`，范围为 `"*"`，不打进依赖。
- 插件不能依赖作者的路径、密钥或未公开服务；个人配置放 `~/.pi/agent/` 下，不进仓库。

## 修改与验证

1. 只修改本次涉及的插件。全局装好 Pi（`npm install -g @earendil-works/pi-coding-agent`），首次或锁文件变化后先运行 `npm ci --prefix pi-subscription-qoder`，在根目录运行 `npm run check`：逐个跑插件测试、核对文档与打包内容。清单来自 Git 已跟踪的 `pi-*/package.json`，新插件先 `git add` 再检查。
2. 影响界面渲染、输入或鼠标的改动，在真实终端里装上试一遍（`pi -e ./<插件>/extensions/index.ts`，或按本地路径安装）；CI 通过不等于界面已验证。
3. 插件依赖 Pi 未公开的内部结构时，在 README「限制」写明已测试的 Pi 版本；Pi 升级后重跑检查。

## 发布

1. 按插件分别升版本；只改合集说明不必升级插件。
2. 同步插件 `CHANGELOG.md`、根 README 的版本表与固定版本安装串。
3. 运行 `npm run check`，审查 `git diff`，确认无个人配置、会话、密钥或生成文件。
4. 提交并推送 `main`，确认「检查」通过。
5. 为变化的插件打 `<插件名>@<版本>` 注释标签并推送。「发布」工作流按标签找到子目录，核对版本、跑该插件测试，用 npm Trusted Publishing 发布（不用令牌，自动附来源证明）；该版本已在 npm 上则跳过，所以尚未绑定 Trusted Publishing 的包可先由维护者在本机发布、再推标签。不移动已发布的标签，修复时发新版本。
6. 建 Release：标题用插件名与版本，正文取该版本的变更记录。
7. 核验官方 npm 的 `latest`、版本号与 `repository.directory`；在隔离的 Pi 目录（`PI_CODING_AGENT_DIR=<临时目录>`）里 `pi install npm:<包名>` 实装，确认能加载。
8. 新插件首次发布：npm 上没有这个包时无法预先绑定 Trusted Publishing。由维护者在本机发布首个版本，再在 npmjs.com 该包的 Settings → Trusted Publisher 绑定 GitHub Actions（仓库 `fujingzhai/youxia-pi-plugins`，工作流 `publish.yml`），之后的版本都走标签。新建的绑定须在 2 天内完成一次发布，否则失效。包名被占用时另取名，不抢别人的名字。

不强制安装整个合集，不为维护任务加常驻服务。
