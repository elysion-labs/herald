# 开发与发版

<a id="development"></a>

## 开发

```text
apps/
  desktop/          # Electron 主进程、oRPC 接口、数据库和 React 工作台
packages/
  agent/            # Pi 会话运行、资源加载、用量统计和提醒回滚
  live/             # B 站和抖音适配、直播连接和资料查询
  danmaku/          # 弹幕存储、增量合并和查询工具
  live-assistant/   # 提醒规则、进场队列、调度和提示词
  memory-tool/      # 通用记忆和观众记忆的 Markdown 存储与 QMD 检索
  browser-tool/     # 网页读取、截图、点击和滚动等浏览器工具
  history-tool/     # 历史会话检索工具
  skill-tool/       # 自带的 skills 和 /skill: 命令展开
```

```sh
vp check
vp test run
vp run build
```

`vp run ready` 一次执行检查、测试和桌面构建。修改数据库 schema 后，用 `vp run desktop#db:generate` 生成迁移。迁移文件位于 `apps/desktop/drizzle/`。

在 Windows 上运行 `vp run desktop#build:win` 生成 x64 便携版 EXE、NSIS 安装器和 ZIP 压缩包，产物位于 `apps/desktop/dist/windows/`。

## 发版

每次 push 和 PR 都会运行检查、测试和桌面构建。涉及桌面发版的改动用 `vp run changeset` 添加一条记录，选择 `desktop`。记录合入 `main` 后，Changesets 会创建或更新版本 PR。合并版本 PR 后，发布任务会重新检查和测试，再把三个 Windows 产物上传到 [GitHub Releases](https://github.com/elysion-labs/herald/releases)。

准备发布 Beta 时，运行 `vp run changeset pre enter beta`，将生成的状态和发版记录一并提交。准备发布正式版时，运行 `vp run changeset pre exit` 并提交状态变更，再通过版本 PR 发版。

在 GitHub 仓库的 **Settings → Actions → General** 启用 **Allow GitHub Actions to create and approve pull requests**。由 `GITHUB_TOKEN` 创建或更新的版本 PR 需要在 PR 页面批准运行检查。
