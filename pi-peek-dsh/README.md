# pi-peek-dsh

仿 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）的卡片样式：Pi 里折叠的工具卡和思考块都缩成两行，第一行看做了什么，第二行看用了多久。点击展开就是 Pi 原生视图。

A DSH-style compact view for [Pi](https://pi.dev): folded tool cards and thinking blocks become two-line previews with live timing. Click to expand into the native view.

## 安装

```bash
pi install npm:pi-peek-dsh
```

装完 `/reload` 或新开会话。只在交互界面（TUI）生效。

### 检查更新

Pi 启动时会检查用 `npm:pi-peek-dsh`（不带版本号）安装的插件，有新版时提示「Package Updates Available」。运行 `pi update npm:pi-peek-dsh`（或 `pi update --extensions` 更新全部），重开 Pi 后会在「Extension Updates」里显示本插件的[变更记录](CHANGELOG.md)。写了版本号的安装（如 `npm:pi-peek-dsh@0.1.0`）是固定版本，不检查也不更新。本插件只在会话里记思考用时，更新不影响已有会话。

## 效果

**工具卡**（折叠时）：

```text
📖 src/index.ts
◷ 12ms
```

- 第一行显示工具图标和调用摘要，包括文件路径（相对当前目录，过长时只留文件名）、命令说明、搜索词或网址。失败时使用 Pi 的失败底色，点击展开查看错误输出。
- 第二行是用时：运行中每秒走一次，结束后显示实际耗时。
- 后台任务的工具分两组：启动和查看（bg_run、bg_status、bgrun、bgstatus、bgtail、bggrep）用 📗，停止和清理（bg_kill、bgkill、bgclean）用 📕，例如 `📗 bg_run unit tests`；同时支持 `pi-background` 与 `pi-background-run`。
- codemode 显示调用次数、失败数和最后一步，例如 `🧩 ×3 · ✗1 · 📖 README.md`。没有子调用时显示脚本开头的说明或首行代码。
- 点击卡片展开，展开后是 Pi 原生视图，末尾补一行用时；bash 等原生已有计时的工具改写那一行，不重复。折叠时不画图片，展开才显示。

**思考块**（折叠时）：

```text
💭 正在想的最新一行，逐行滚动
◷ 8s
```

- 思考时滚动显示最新一行并实时计时，结束后显示开头一句和总用时。
- 展开后是原生思考内容，末尾一行用时。
- 思考用时记进会话，重开会话照样显示。装本插件以前的会话显示 `◷ —`。

**`/peek`**：在当前会话里切换两行预览与 Pi 原生预览。若另装了也注册 `/peek` 的插件，Pi 会把两者编号为 `/peek:1`、`/peek:2`。

## 限制

本插件改写 Pi 交互界面里工具卡和助手消息的渲染，用到未公开的内部结构。已在 Pi 1.10.0 和 1.11.0 上测试。**Pi 大版本更新后可能失效**。失效时先用 `/peek` 切回原生，或卸载：

```bash
pi remove npm:pi-peek-dsh
```

## 开发

```bash
npm test
```

测试加载本机全局安装的 Pi；要换别的 Pi 包目录，设 `PI_AGENT_ROOT`。本地试跑（不写入 settings）：

```bash
pi -e ./extensions/index.ts
```
