# Herald

Herald 是面向 B 站和抖音主播的桌面直播助手，帮你看弹幕、记住观众，并在直播中适时提醒。

![Herald Beta](docs/assets/herald-beta-banner.png)

## 核心功能

- 合并双平台实时弹幕，并按时间、观众或关键词查询历史。
- 按工作区保存观众记忆、待办和直播会话。
- 在礼物答谢、观众进场、冷场和命中关注词时给出提醒。
- 开播时推荐话题，下播后总结弹幕和待办。
- 用本地模型转写麦克风语音，可在句尾触发助手思考。
- 用文字、图片和文档与助手对话，或在内置浏览器查资料。

## 快速开始

1. 从 [GitHub Releases](https://github.com/elysion-labs/herald/releases) 下载 Windows x64 Beta 并打开 Herald。
2. 在「设置 › 直播平台」登录 B 站或抖音并绑定直播间，在「设置 › 模型」配置模型。
3. 从左侧导航进入「直播」，准备好后点击「开播」。

工作区、平台支持、提醒规则、语音转写、Agent 能力和数据目录见 [使用指南](docs/guide.md)。

## 开发

需要 Node.js 24+ 和 [Vite+](https://viteplus.dev/)。

```sh
vp install
vp run dev
```

运行 `vp run ready` 执行检查、测试和桌面构建。仓库结构、数据库迁移、打包与发版流程见 [开发与发版](docs/development.md)。
