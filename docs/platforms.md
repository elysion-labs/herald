# 平台能力

| 能力                       | B 站     | 抖音     |
| -------------------------- | -------- | -------- |
| 弹幕、进场、礼物           | 支持     | 支持     |
| 直播间资料、新观众欢迎     | 支持     | 支持     |
| 粉丝牌 / 粉丝团灯牌等级    | 粉丝牌   | 灯牌     |
| 荣耀 / 财富等级            | 荣耀等级 | 财富等级 |
| 醒目留言、大航海、观众主页 | 支持     | 暂不支持 |

规则设置会根据当前绑定的平台启用选项，并标明能力限制。两种会话都可用 `viewer_profile` 按 UID 查看 B 站和抖音观众的公开主页资料，并获得动态、投稿、作品、喜欢等分区链接供浏览器查看。

直播连接分别使用 npm 上的 [`@elysionjs/blive-ws`](https://www.npmjs.com/package/@elysionjs/blive-ws) 和 [`@elysionjs/dylive-ws`](https://www.npmjs.com/package/@elysionjs/dylive-ws)。
