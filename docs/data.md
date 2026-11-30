# 数据与目录

数据保存在 Electron 的 `userData` 目录下。

| 路径                                                                 | 内容                                     |
| -------------------------------------------------------------------- | ---------------------------------------- |
| `herald.sqlite`                                                      | 工作区、直播间绑定、会话索引、弹幕和设置 |
| `workspaces/<id>/sessions/`                                          | 当前工作区的 JSONL 会话                  |
| `workspaces/<id>/memory/shared/`                                     | 当前工作区的通用记忆 Markdown            |
| `workspaces/<id>/memory/bilibili/`、`workspaces/<id>/memory/douyin/` | 按平台保存的观众记忆 Markdown            |
| `workspaces/<id>/attachments/`                                       | 转换后过长的 Word / Excel 附件全文       |
| `agent/`                                                             | 共享的 Agent 资源                        |
| `voice-models/`                                                      | 手动下载的本地语音识别和断句模型         |
| `auth.json`、`models.json`                                           | 共享的凭证和模型文件                     |

加载工作区时会清理其中超过 30 天的弹幕。应用设置中保存的 API Key 通过 Electron `safeStorage` 加密后写入 SQLite。每个工作区的两个平台登录和内置浏览器共用一个持久化 Electron 会话。退出某个平台只清理该平台的 Cookie 和站点存储，删除工作区会清理整个会话。

应用启动时执行 Drizzle 迁移。引入工作区的迁移会重建直播间绑定、会话索引和弹幕表，保留全局模型与 Agent 设置。旧会话和记忆文件留在原目录。
