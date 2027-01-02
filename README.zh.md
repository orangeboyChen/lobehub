# Patched Docker Image

[English](./README.md) | [中文](./README.zh.md)

## 这个仓库解决什么问题

这个 fork 只保留用于构建 patched Docker 镜像的 GitHub Action。

上游镜像需要一组本地补丁，用来修正 iOS 场景下的 viewport、输入框缩放，以及这里记录的其他上游修复。这个仓库只保留构建和发布该镜像所需的最小文件集合。

## 当前 patch 清单

- 本地修复：`ios-viewport`、`lobehub-skill`
  - `market-connector-routing` 确保 Market 和 Composio 使用同一个连接器标识时，工具定义与执行路由来自同一个连接器。
  - `mcp-legacy-http-hosts` 为指定的远程 Streamable HTTP MCP 服务器启用旧版协商。
- 本地功能：
  - `bark-push-notification`：补齐 OSS 的通知槽，让自托管部署写入 inbox 记录并通过 Bark 推送到 iOS。设备侧用 `BARK_KEY` 配置（自建 relay 再配 `BARK_SERVER_URL`）；通知长什么样由代码按场景决定，不是部署开关：
    - 点击 Bark 通知直接打开对应原生会话（具备智能体和话题 ID 时），否则打开 App 首页；原生审批链接优先，站内通知保留原有页面链接
    - agent 头像作为通知图标、agent 名字作为折叠分组，同一个 agent 的推送会叠在一起
    - 待人工审批用 `critical` 并持续响铃，定时任务失败用 `timeSensitive`，熔断暂停的任务用 `critical`，生成任务完成用 `passive`
    - 除非确实是单用户实例，否则请设置 `BARK_USER_ID` —— 不设的话所有账号的通知都会推到这台手机上
  - `bark-completion-read-grace`：对话完成后先等 4 秒再发 Bark；原有客户端已确认读过同一回合时跳过推送，站内通知即时入库。
  - `rc-managed-computer`: 在原生设备选择器中为个人 Agent 创建和绑定持久云电脑，支持选择规格、暂停、唤醒、调配和销毁。默认关闭，见[配置和隔离要求](./RC.md)。
  - `native-agent-approval`：符合条件的个人会话单工具审批通过 Bark 打开原生 App 审批页；仅本人可单次批准、拒绝或停止，网页端共用同一原子审批记录。审批链接 15 分钟有效；各 worker 须使用一致的现有 `KEY_VAULTS_SECRET`。未配置密钥或其他审批类型仍打开会话。
  - `agent-mail-html`：原生 Agent Mail 发送新邮件时支持完整 HTML 报表及对应纯文本正文，原有 Markdown 转换及审批逻辑不变。
- 上游 PR：
  - [#16609](https://github.com/lobehub/lobehub/pull/16609)：让 connector 详情页头部支持响应式布局
  - [#18239](https://github.com/lobehub/lobehub/pull/18239)：在 SPA 侧边栏显示没有会话的 Agent
  - [#18449](https://github.com/lobehub/lobehub/pull/18449)：让群组 Supervisor 使用群组头像
  - [#18678](https://github.com/lobehub/lobehub/pull/18678)：Gateway 运行终态到达时同步桌面端 Topic 行状态

## 远程 MCP 旧版协商

如果远程 Streamable HTTP MCP 服务器的 `server/discover` 探测失败，且支持
`initialize`，可在 LobeHub 服务端设置
`MCP_LEGACY_HTTP_HOSTS=mcp.example.com,tools.example.org` 后重启服务。
变量接受逗号分隔的主机名，忽略大小写和首尾空格。请填写主机名本身，子域名须单独列出。

名单默认为空。LobeHub 与名单中的主机建立连接时，读取工具清单和执行工具均使用旧版握手。
HTTP 认证和 SSRF 检查仍然生效。

## 触发

GitHub Actions 计划在每小时的第 17、37、57 分钟检查，实际运行可能延迟或遗漏。每次只检查上游最新标签，已有对应镜像时跳过构建。手动触发时可指定版本。

## Patch 自动修复

构建前，工作流会按顺序在**构建目标**上验证所有 patch——即最新的上游发布 tag。验证和
构建必须看同一棵树：只针对 `upstream/canary` 变基的 patch，可能验证通过却在构建时
失败，因为两者不是同一棵树。验证失败且启用
AI 修复时，它会调用 Codex，仅修复 patch 集合，重新验证完整集合后创建一个供审核的
PR，不会自动合并。已有修复 PR 会被视为等待人工处理；该 PR 未合并或关闭前，后续
定时运行会跳过 AI 修复，因此不会重复消耗 AI 调用。

请配置以下仓库设置以启用恢复流程：

- Actions secret `OPENAI_API_KEY`（必填）：Codex 的 API key。
- Actions secret `CODEX_RESPONSES_API_ENDPOINT`（可选）：完整的自定义 Responses
  API endpoint，例如 `https://example.openai.azure.com/openai/v1/responses`。
- Actions secret `CODEX_MODEL`（可选）：传给 Codex 的模型；留空则使用 action 默认值。
- Actions variable `ENABLE_AI_PATCH_REPAIR`：设为 `true` 时启用修复；不设置或设置为
  其他值时保持禁用。

对于失败的 `patches/pr-*` patch，Codex 还会查看对应的上游 PR。上游 PR 已合入或关闭
时，Codex 会删除对应 patch 及 README 条目；否则，修复后的 patch 必须保留原本预期的
功能，包括尚未进入 `upstream/canary` 的行为。
