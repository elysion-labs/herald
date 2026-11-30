<h1 align="center">
  <img src="docs/assets/herald-beta-banner.png" alt="Herald Beta" width="100%" />
</h1>

<p align="center">看弹幕、记住观众、适时提醒主播的桌面 AI 助手。</p>

<p align="center">
  <a href="#quick-start">快速开始</a> ·
  <a href="docs/workspaces.md">工作区</a> ·
  <a href="docs/live-sessions.md">直播场次</a> ·
  <a href="docs/platforms.md">平台能力</a> ·
  <a href="docs/reminders.md">直播提醒</a> ·
  <a href="docs/voice.md">语音转写</a> ·
  <a href="docs/agent.md">Agent 能力</a> ·
  <a href="docs/data.md">数据与目录</a> ·
  <a href="#development">开发</a>
</p>

直播时，主播要一边说话，一边看弹幕。Herald 帮你记住熟悉的观众和说过的约定，在值得接话时提醒你。

> [!NOTE]
> Herald 目前处于 Beta 阶段，支持 B 站和抖音直播间。Windows x64 构建见 [GitHub Releases](https://github.com/elysion-labs/herald/releases)。

## 现在可以做什么？

- 💬 **和助手对话** — 发送文字、图片或文档，接收流式回复。
- 📺 **合并双平台弹幕** — 在同一处按时间查看 B 站和抖音弹幕。
- 🔎 **查询历史弹幕** — 按时间、观众或关键词检索。
- 🧠 **记住观众、约定和待办** — 按工作区保存，可回查出处。
- 🔔 **在直播中提醒** — 提示礼物答谢、观众进场、冷场和关注词。
- 🎙️ **按场次回顾直播** — 开播推荐话题，下播总结弹幕和待办。
- 🗣️ **转写主播语音** — 在本地识别麦克风输入，可在句尾触发助手思考。
- 🌐 **在内置浏览器查资料** — 让助手打开和操作网页。

<a id="quick-start"></a>

## 快速开始

1. 打开 Herald，在「设置 › 直播平台」登录 B 站或抖音并绑定直播间。
2. 在「设置 › 模型」配置模型。
3. 从左侧导航进入「直播」，准备好后点击「开播」。

首次设置、界面导航和版本更新见 [快速开始指南](docs/getting-started.md)。

<a id="development"></a>

## 开发

需要 Node.js 24+ 和 [Vite+](https://viteplus.dev/)。

```sh
vp install
vp run dev
```

运行 `vp run ready` 执行检查、测试和桌面构建。仓库结构、数据库迁移、打包与发版流程见 [开发与发版](docs/development.md)。
