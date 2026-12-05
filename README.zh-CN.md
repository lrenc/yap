<div align="center">
  <img src="./assets/logo.svg" width="78" alt="YAP logo" />

  <h1>YAP</h1>

  <p><strong>本地优先的终端 AI Agent Harness。</strong></p>

  <p>
    <img alt="Early development" src="https://img.shields.io/badge/status-early%20development-orange?style=flat-square" />
    <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat-square&logo=typescript&logoColor=white" />
    <img alt="Node.js" src="https://img.shields.io/badge/Node.js-22%2B-5FA04E?style=flat-square&logo=node.js&logoColor=white" />
    <a href="https://www.npmjs.com/package/@lrenc/yap"><img alt="npm version" src="https://img.shields.io/npm/v/@lrenc/yap?style=flat-square" /></a>
  </p>

  <p><a href="./README.md">English</a></p>
</div>

---

YAP 是一个本地优先、面向终端的 AI Agent Harness。终端是主要交互界面，项目的核心则是可中断的 Agent 运行时，涵盖流式模型输出、参数经过校验的工具调用、重复调用保护、消息排队和上下文预算管理。

除运行时外，YAP 还提供可复用的 Prompt、按模型配置的推理强度，以及本地模型与凭据管理。它的设计目标是覆盖现代 Agent Harness 的关键能力，包括明确的工具执行边界、可复现的运行配置、可恢复的会话、带审批的操作，以及可扩展的集成机制。

## 功能

- [x] **可中断的任务执行** — 支持取消运行中的任务，也支持排队发送后续消息。
- [x] **工具调用循环** — 执行参数校验后的工具，并识别持续重复且没有进展的调用。
- [x] **上下文管理** — 控制 token 预算，并压缩过长的对话。
- [x] **可复用 Prompt** — 创建、管理和切换本地 Markdown Prompt。
- [x] **多模型支持** — 支持 DeepSeek 和智谱 GLM，并可分别配置推理强度。
- [x] **本地优先配置** — 设置、Prompt 和凭据默认保存在本机。
- [x] **结构化运行事件** — 展示模型响应、工具调用、上下文压缩和最终状态。
- [x] **终端对话记录** — 以流式方式显示 Markdown，并可回看较早的输出。
- [x] **只读工作区工具** — 使用 `read_directory`、`read_file` 和 `search_content` 查看文件和搜索内容。
- [x] **完整文件写入** — 使用 `write_file` 在工作区内创建或替换 UTF-8 文本文件，并自动创建父目录。
- [x] **精确文件编辑** — 使用 `edit_file` 在工作区内替换精确的 UTF-8 文本，并通过原子写入保留文件权限。
- [x] **审批控制的命令执行** — 仅在用户明确批准后运行工作区 Shell 命令，并在输出过大时完整保存结果供后续查看。
- [ ] **工作区恢复** — 提供从失败的工作区操作中安全恢复的工具。
- [ ] **持久化会话** — 保存并恢复对话、运行状态和检查点。
- [ ] **项目上下文** — 加载项目规则，并检索与当前任务相关的仓库内容。
- [ ] **可扩展集成** — 支持 MCP、生命周期钩子、插件、Skills 和自定义工具。
- [ ] **并行 Agent** — 运行相互隔离的子 Agent，并协调共享任务。
- [ ] **评估与回放** — 记录、回放和基准测试 Agent 的运行过程。

## 快速开始

需要 Node.js 22 或更高版本。

YAP 必须在交互式终端中运行，重定向的输入和输出会被拒绝。

```bash
npm install -g @lrenc/yap
yap
```

也可以不全局安装，直接运行：

```bash
npx @lrenc/yap
```

首次使用时：

1. 输入 `/model`，选择 DeepSeek 或 GLM 模型。
2. 输入 `/config`。
3. 选择 `API Key`，保存当前模型对应提供商的 API Key。
4. 开始输入消息。

## 命令

| 命令 | 说明 |
| --- | --- |
| `/config` | 管理 API Key 和推理强度。 |
| `/model` | 打开模型选择器。 |
| `/prompt` | 管理和选择 Prompt。 |
| `/tools` | 启用或禁用内置工具。 |
| `/new` | 开始新对话。 |

输入 `/` 可打开命令面板。

命令必须完整匹配。包含命令名和额外内容的文本会作为普通消息发送；其他以 `/` 开头的文本也会作为普通消息发送。如需发送完整的命令文本，可再添加一个 `/` 进行转义。

## 终端颜色

YAP 内置协调的明暗两套主题。启动时会根据终端背景自动选择，必要时使用
`COLORFGBG` 判断，无法识别时回退到深色主题。输入框和消息区域会使用对应
主题的固定背景色。

Logo 始终使用固定品牌色，不随终端或界面主题变化。

## 模型

当前支持以下模型：

- DeepSeek Flash（`deepseek-flash`）
- DeepSeek Pro（`deepseek-v4-pro`）
- GLM-5.4（`glm-5.4`）

使用 `/model` 打开模型选择器。

## 工具

YAP 内置工具用于列出目录、分页读取文件、搜索内容、创建或替换完整文件，
以及精确编辑现有的 UTF-8 文件。`write_file` 可以在工作区内创建文件并自动
创建父目录，也可以整体替换已有文本文件；覆盖时会保留原文件权限，并拒绝
二进制文件、超过 1 MiB 的文件，以及表示目录的路径。新建文件和父目录的
权限会遵循进程 `umask`。

`edit_file` 仅允许修改工作区内的文件；默认要求 `old_text`
唯一匹配，存在多个匹配时必须显式设置 `replace_all`。它不会覆盖整份文件，
并会拒绝 `.git` 元数据、二进制文件和超过 1 MiB 的文件。写入通过原子替换
完成，并保留文件的基础 mode 权限。
成功编辑后，终端会显示一个最多 12 行的紧凑 diff，以及新增和减少的行数
（`+N -M`）；这些内容只用于展示，不会写入对话上下文。

`search_content` 是 YAP 内置工具，但依赖系统安装的
[ripgrep](https://github.com/BurntSushi/ripgrep)。请先安装 ripgrep，并确保
`rg` 命令位于 `PATH` 中，否则该工具不可用。可通过 `/tools` 启用或禁用工具。

`run_command` 在获得用户明确批准后，从工作区执行一条 Shell 命令。命令继承
当前用户权限，不受沙箱限制，可以访问工作区之外的路径。它不设置超时，并且
不提供标准输入。它会返回退出码、标准输出和单独标记的标准错误。取消运行时，
会终止命令及其子进程。批准后才会开始显示执行时长，授权等待时间不计入其中。
命令退出后计时立即停止；较长的命令需要滚动到末尾后才能批准。超过 16 KiB
的输出会在对话记录中截断，完整内容则以流式方式保存到工具结果存储中供后续
查看。

命令等待审批时，可以用上下键选择允许或拒绝，按 Enter 确认。按 Esc 可先输入
指导意见；提交后该消息进入 Agent 队列，并重新显示审批选项。

## Prompt

Prompt 以纯 Markdown 文件保存，可通过 `/prompt` 创建、编辑、选择或删除。

## 配置与数据

YAP 默认将本地数据保存在 `~/.yap`：

```text
~/.yap/
├── config.json
├── secrets.json
└── prompts/
    └── <name>.md
```

- `config.json` 保存当前模型、推理强度和选中的 Prompt。
- `secrets.json` 保存模型提供商的 API Key。
- `prompts/` 保存用户创建的 Prompt 文件。

## 开发

源码开发需要 [Bun](https://bun.sh/) 1.4 或更高版本。发布后的 CLI 运行于 Node.js，用户无需安装 Bun。

```bash
git clone https://github.com/lrenc/yap.git
cd yap
bun install
bun run start
```

构建兼容 Node.js 的 CLI：

```bash
bun run build
node dist/cli.js
```

质量检查：

```bash
bun run typecheck
bun test
```

运行覆盖率测试：

```bash
bun run test:coverage
```

### 项目结构

| 路径 | 用途 |
| --- | --- |
| `src/cli/` | 终端客户端、输入处理和 Markdown 渲染 |
| `src/app/` | Harness 输入流程、终端命令和 Agent 生命周期编排 |
| `src/agent/` | Agent 准入、模型客户端和编排 |
| `src/run/` | Run 生命周期、流式输出、历史和工具执行 |
| `src/session/` | 消息排队和运行取消 |
| `src/settings/` | 本地设置、API Key 和配置 |
| `src/context/` | 对话历史、token 估算和上下文压缩 |
| `src/model/` | 模型目录、provider 注册表、Responses 协议和 HTTP/SSE 传输层 |
| `src/tools/` | 内置工作区读写工具 |
| `build.sh` | CLI 构建脚本 |
