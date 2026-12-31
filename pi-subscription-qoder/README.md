# pi-subscription-qoder

在 Pi 中使用 Qoder 订阅。支持国内站 `qoder-cn`、国际站 `qoder`，保留原有登录、模型目录和用量查询，另提供 Pi Roam 可用的独立入口。

## 安装与迁移

首次安装运行 `pi install npm:pi-subscription-qoder`。

从 `pi-provider-qoder` 迁移时，先用 `pi list` 确认旧包的安装来源，再切换，避免两个插件重复注册同一提供商。

```sh
# 若旧包固定了版本，移除时用 pi list 显示的完整安装串
pi remove npm:pi-provider-qoder
pi install npm:pi-subscription-qoder
```

空闲时在已有会话执行 `/reload` 或新开 Pi。保留 Pi 的 `auth.json` 和 `models.json`，已登录的账号和模型覆盖继续生效。首次使用时运行 `/login qoder-cn` 或 `/login qoder`，再用 `/model` 选择模型。

### 检查更新

运行 `pi update npm:pi-subscription-qoder` 单独更新，或用 `pi update --extensions` 更新所有扩展。固定版本可用 `pi install npm:pi-subscription-qoder@0.7.1`。

## 连续读图

Qoder 将图片的 Base64 字符串放进消息，再编码整个请求。请求大小和上下文 token 数各有上限。网关直接返回 HTTP 413 或在流中报告 413 时，插件保留错误原文并补上 Pi 可识别的状态码。Pi 在自动压缩开启且有可压缩历史时生成摘要，保留近期消息，重试一次。无需另装 `message_end` 扩展。

若近期图片本身过大，压缩后仍可能超限。逐页翻译建议及时把译文和页码写到文件，必要时减小单批图片体积。默认摘要只包含可见文本，无法从摘要恢复旧页图像。

## 用量与兼容

- `/qoder-usage` 按需查询额度。默认不占用底栏，不在每轮另查额度。可用 `--qoder-credit-status` 开启状态行，或 `/qoder-usage footer on` 开启独立底栏。
- 参考金额按 Pi 的模型单价计算，Qoder 返回的 Credits 单独记录。
- 流式回复缺少结束原因时，需要独立的有效用量帧与结束标记才能判为完成。中断时保留文字，过滤未完成的工具调用。
- 沿用 Qoder 的会话和请求统计上报。可设置 `QODER_DISABLE_TELEMETRY=1` 关闭。
- 已验证 Pi 1.12.0。Pi 加载 `dist/index.js`，Pi Roam 可从 `dist/provider.js` 调用 `qoderProvider("cn")`，不需要载入终端界面。

## 维护

本插件基于 [simonsmh/pi-provider-qoder](https://github.com/simonsmh/pi-provider-qoder) 独立维护，详见[上游声明](UPSTREAM.md)。

在合集根目录执行 `npm ci --prefix pi-subscription-qoder` 构建，再运行 `npm run check` 验证。开发时用 `pi install ./pi-subscription-qoder` 安装本地目录。修改源码后重新构建并执行 `/reload`。

用 `QODER_REPLAY_FULL=1 npm test --prefix pi-subscription-qoder` 按原始图片体积回放两组 413。回放使用合成数据、隔离配置和模拟网络。
