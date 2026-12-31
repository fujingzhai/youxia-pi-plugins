# youxia-pi-plugins

[![检查](https://github.com/fujingzhai/youxia-pi-plugins/actions/workflows/check.yml/badge.svg)](https://github.com/fujingzhai/youxia-pi-plugins/actions/workflows/check.yml)

自用并持续维护的 [Pi](https://pi.dev) 插件合集。各插件独立安装、独立更新。

| 插件 | 当前版本 | 作用 |
|---|---|---|
| [pi-conversation-outline](pi-conversation-outline) | 0.2.13 | 全屏对话区右侧的大纲轨：每轮提问一根刻度，悬停预览，点击跳回原对话 |
| [pi-peek-dsh](pi-peek-dsh) | 0.1.6 | 仿 DSH 的两行卡片：折叠的工具卡和思考块只显示做了什么、用了多久，点击展开原生视图 |
| [pi-subscription-qoder](pi-subscription-qoder) | 0.7.1 | 在 Pi 中使用 Qoder 订阅，连续读图遇到 413 时自动压缩并续跑 |
| [pi-zh-slash](pi-zh-slash) | 0.1.4 | 用顿号「、」打 Pi 命令：`、设置` → `/settings`，补全显示中文别名 |

用法、兼容范围与限制见各插件目录。

## 安装

按需执行，各条独立：

```sh
pi install npm:pi-conversation-outline
pi install npm:pi-peek-dsh
pi install npm:pi-zh-slash
pi install npm:pi-subscription-qoder
```

装完 `/reload` 或新开会话。也可以先 `pi -e npm:<包名>` 只在这一次启动里试用，不写入设置。

## 检查更新

1. Pi 启动时检查以 `npm:<包名>`（不带版本号）安装的插件；有新版时在对话区提示「Package Updates Available」。
2. 运行 `pi update npm:<包名>` 更新一个，或 `pi update --extensions` 更新全部。
3. 下次启动 Pi，「Extension Updates」里会列出各插件新版的变更记录（来自插件目录的 `CHANGELOG.md`）。

只在启动时检查，不自动下载或升级。个人配置（如顿号别名）放在 `~/.pi/agent/` 下，不在插件包里，更新不会覆盖。

## 其他安装方式

### 固定版本

写上版本号即固定在该版本，Pi 不再检查更新：

```sh
pi install npm:pi-conversation-outline@0.2.13
pi install npm:pi-peek-dsh@0.1.6
pi install npm:pi-zh-slash@0.1.4
pi install npm:pi-subscription-qoder@0.7.1
```

### 本地链接（开发／定制）

```sh
git clone https://github.com/fujingzhai/youxia-pi-plugins.git
pi install ./youxia-pi-plugins/pi-zh-slash
# 换成需要的插件子目录；不要安装合集根目录。
```

从 `pi-provider-qoder` 迁移时请先移除旧包。Qoder 的本地开发版另需构建，详见[使用说明](pi-subscription-qoder/README.md)。

本地路径直接加载、不复制，改完 `/reload` 即生效；请勿移走或删除该目录。更新前保存自己的改动，再 `git pull --ff-only`。

Pi 的 git 来源只能整仓安装，不能选子目录，所以本合集不提供 `pi install git:…` 地址。

## 卸载

`pi remove npm:<包名>`；本地链接的用 `pi remove <安装时的路径>`。卸载后 `/reload` 或新开会话。

## 维护与反馈

- [维护约定](CONTRIBUTING.md) · [合集变更](CHANGELOG.md) · [问题反馈](https://github.com/fujingzhai/youxia-pi-plugins/issues)
- 各插件独立版本、独立标签 `<插件名>@<版本>`，变更记录在各自目录的 `CHANGELOG.md`。不为新增插件或只改说明强制升级其他插件。
- 检查：装好 Pi（`npm install -g @earendil-works/pi-coding-agent`）后先执行 `npm ci --prefix pi-subscription-qoder`，再在根目录执行 `npm run check`，校验清单、安装与更新说明、变更记录、测试及打包内容。CI 在 Linux、macOS、Windows 上用 Node 24 和最新版 Pi 运行；不等于三个平台都做过界面实测。
- `pi-conversation-outline`、`pi-zh-slash` 原先各有独立仓库，现已存档；完整提交历史与旧标签已并入本仓库（`v0.1.2` 改名为 `pi-zh-slash@0.1.2`，余同）。npm 包名不变，已安装的照常更新。
- 报错请提供 Pi／系统／插件版本、安装来源及复现步骤；不要上传密钥、完整会话或私人配置。

## 许可

MIT。`pi-subscription-qoder` 基于 simonsmh/pi-provider-qoder 独立维护，详见[上游声明](pi-subscription-qoder/UPSTREAM.md)。
