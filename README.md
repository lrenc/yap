<div align="center">
  <img src="./assets/logo.svg" width="78" alt="YAP logo" />

  <h1>YAP</h1>

  <p><strong>A local-first harness for terminal AI agents.</strong></p>

  <p>
    <img alt="Early development" src="https://img.shields.io/badge/status-early%20development-orange?style=flat-square" />
    <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat-square&logo=typescript&logoColor=white" />
    <img alt="Node.js" src="https://img.shields.io/badge/Node.js-22%2B-5FA04E?style=flat-square&logo=node.js&logoColor=white" />
    <a href="https://www.npmjs.com/package/@lrenc/yap"><img alt="npm version" src="https://img.shields.io/npm/v/@lrenc/yap?style=flat-square" /></a>
  </p>

  <p><a href="./README.zh-CN.md">简体中文</a></p>
</div>

---

YAP is a local-first harness for terminal AI agents. The terminal is its primary
interface, while the core of the project is an interruptible Agent runtime with
streamed model output, validated tool calls, loop protection, message
queueing, and context budgeting.

Around that runtime, YAP provides reusable Prompts, per-model reasoning controls,
and local model and credential management. It is designed to cover the key
capabilities of a modern Agent harness, including clear execution boundaries,
reproducible configuration, recoverable sessions, permission-controlled
actions, and extensible integrations.

## Features

- [x] **Interruptible execution** — Cancel active work or queue follow-up
  messages.
- [x] **Tool-aware Agent loop** — Run validated tools and detect stalled
  execution.
- [x] **Context management** — Budget tokens and compact long conversations.
- [x] **Reusable Prompts** — Manage and switch local Markdown Prompts.
- [x] **Model and provider support** — Use DeepSeek or Zhipu GLM with
  configurable reasoning.
- [x] **Local-first configuration** — Keep settings, Prompts, and credentials on
  your machine.
- [x] **Structured run events** — Follow model turns, tools, compaction, and
  completion state.
- [x] **Terminal transcript** — Read streamed Markdown and browse earlier output.
- [x] **Read-only workspace tools** — Inspect files and search content with
  `read_directory`, `read_file`, and `search_content`.
- [x] **Whole-file writes** — Create or replace UTF-8 text files with
  `write_file`, including missing parent directories.
- [x] **Precise file editing** — Replace exact UTF-8 text inside workspace
  files with `edit_file`, using atomic writes that preserve file permissions.
- [x] **Approval-controlled commands** — Run workspace shell commands only
  after an explicit user approval, with complete oversized output saved
  locally for inspection.
- [ ] **Workspace recovery** — Add tools for recovering safely from failed
  workspace operations.
- [ ] **Durable sessions** — Save and resume conversations, state, and
  checkpoints.
- [ ] **Project-aware context** — Load project rules and retrieve relevant
  repository context.
- [ ] **Extensible integrations** — Add MCP, hooks, plugins, skills, and custom
  tools.
- [ ] **Parallel agents** — Run isolated subagents and coordinate shared work.
- [ ] **Evaluation and replay** — Trace, replay, and benchmark Agent runs.

## Quick Start

Requires Node.js 22 or newer.

Run YAP in an interactive terminal; redirected input and output are rejected.

```bash
npm install -g @lrenc/yap
yap
```

You can also run it without a global install:

```bash
npx @lrenc/yap
```

On the first run:

1. Enter `/model` and choose a DeepSeek or GLM model.
2. Enter `/config`.
3. Select `API Key` and save the key for the selected provider.
4. Start typing a message.

## Commands

| Command | Description |
| --- | --- |
| `/config` | Manage the API key and reasoning effort. |
| `/model` | Open the model picker. |
| `/prompt` | Manage and select prompts. |
| `/tools` | Enable or disable built-in tools. |
| `/new` | Start a new conversation. |

Type `/` to open the command palette.

Commands must match exactly. Text containing a command plus additional content
is sent as a message. Other text beginning with `/` is also sent as a message.
Prefix `/` with another `/` to send exact command text literally.

## Terminal Colors

YAP includes coordinated light and dark themes. At startup it selects one from
the terminal background when possible and falls back to `COLORFGBG` or the dark
theme. The selected theme provides matching input and message surfaces.

The YAP logo uses a fixed brand palette and does not change with the terminal
or UI theme.

## Models

Supported models:

- DeepSeek Flash (`deepseek-flash`)
- DeepSeek Pro (`deepseek-v4-pro`)
- GLM-5.4 (`glm-5.4`)

Use `/model` to open the model picker.

## Tools

`write_file` creates or replaces complete UTF-8 text files inside the
workspace and creates missing parent directories. Existing files keep their
mode bits, and writes are atomic. The tool refuses binary files and files over
1 MiB, along with paths that describe a directory. New files and parent
directories respect the process umask.

By default, `edit_file` can modify existing UTF-8 files inside the workspace
by replacing exact text. It requires a unique match unless `replace_all` is
set, refuses Git metadata, binary files, files over 1 MiB, and writes
atomically while preserving file mode bits.
Successful edits show a compact diff of up to 12 lines in the terminal,
plus added and removed line counts (`+N -M`). The preview is display-only
and never enters the conversation context.

`search_content` relies on the external `rg` command from
[ripgrep](https://github.com/BurntSushi/ripgrep).
Install ripgrep and ensure `rg` is available on your `PATH`; otherwise, the
tool is unavailable. Use `/tools` to enable or disable tools.

`run_command` runs one shell command from the workspace after an explicit
approval. The command inherits the current user's permissions, is not
sandboxed, and can access paths outside the workspace. It has no timeout, and
standard input is unavailable. It returns the exit code, standard output, and
separately labeled standard error. Cancelling the run terminates the command
and its child processes. Execution time is shown after approval and excludes
time spent waiting for the approval, then stops when the command exits. Long
commands must be scrolled to the end before approval is enabled. Results over
16 KiB are truncated in the transcript, while the complete output is streamed
to the tool result store for later inspection.

While a command is awaiting approval, use the arrow keys to choose whether to
allow or deny it and press Enter to confirm. Press Esc to write guidance
instead; submitting that message queues it for the agent and restores the
approval choices.

## Prompts

Prompts are plain Markdown files and can be created, edited, selected, or
deleted with `/prompt`.

## Configuration and Data

YAP stores local data under `~/.yap` by default:

```text
~/.yap/
├── config.json
├── secrets.json
└── prompts/
    └── <name>.md
```

- `config.json` contains the active model, reasoning effort, and selected
  Prompt.
- `secrets.json` contains provider API keys.
- `prompts/` contains user-created Prompt files.

## Development

Source development requires [Bun](https://bun.sh/) 1.4 or newer. The published
CLI runs on Node.js and does not require Bun.

```bash
git clone https://github.com/lrenc/yap.git
cd yap
bun install
bun run start
```

Build the Node-compatible CLI:

```bash
bun run build
node dist/cli.js
```

Quality checks:

```bash
bun run typecheck
bun test
```

For coverage, run `bun run test:coverage`.

### Project Layout

| Path | Purpose |
| --- | --- |
| `src/cli/` | Terminal client, input handling, and Markdown rendering |
| `src/app/` | Harness input flow, terminal commands, and Agent lifecycle orchestration |
| `src/agent/` | Agent admission, model clients, and orchestration |
| `src/run/` | Run lifecycle, streaming, history, and tool execution |
| `src/session/` | Message queueing and run cancellation |
| `src/settings/` | Local settings, API keys, and configuration |
| `src/context/` | Conversation history, token estimates, and compaction |
| `src/model/` | Model catalog, provider registry, Responses protocol, and HTTP/SSE transport |
| `src/tools/` | Built-in workspace read and edit tools |
| `build.sh` | CLI build script |
