# 对齐 Pi 的 Reasoning 上下文处理方案

- 状态：Proposed
- 日期：2026-11-26
- 范围：模型请求历史、reasoning 重放、上下文压缩；不涉及 UI 展示

## 1. 结论

对齐 Pi 的目标不是“在每个用户回合结束后删除 reasoning”，而是把历史记录和模型请求分开：

```text
完整历史记录
    |
    |  按目标模型投影
    v
模型请求输入
```

目标行为：

1. 完整保存 reasoning、assistant 正文、工具调用、工具结果和 usage。
2. `providerId + api + modelId` 与目标模型相同时，继续发送 reasoning。
3. 切换到其他 provider、API 或模型时，删除不兼容的 reasoning。
4. 上下文超过阈值后通过 compaction 压缩旧历史。
5. compaction 摘要只读取可见正文、工具调用和工具结果，不读取 thinking。
6. usage 只用于统计、成本和预算估算，永不发送给模型。
7. 不增加“按用户回合清空旧 reasoning”的特殊逻辑。

## 2. Pi 的参考行为

Pi 在消息请求边界检查 assistant 消息是否来自当前目标模型：

```ts
const isSameModel =
  assistant.provider === model.provider &&
  assistant.api === model.api &&
  assistant.model === model.id;
```

只有 `isSameModel` 为真时保留 thinking block，否则删除。

参考：

- `packages/ai/src/api/transform-messages.ts`
- `packages/ai/src/api/openai-responses-shared.ts`
- `packages/ai/src/api/openai-responses.ts`
- `packages/coding-agent/src/core/compaction/utils.ts`

Pi 处理 OpenAI Responses reasoning 时：

- 将完整 reasoning item 保存在 thinking block 的 `thinkingSignature` 中；
- 请求时不把 thinking 拼接进 assistant 正文；
- 把 reasoning 作为独立 input item 发送；
- 对支持的服务请求 `include: ["reasoning.encrypted_content"]`；
- 跨模型时删除 reasoning，并处理不兼容的 tool-call 元数据；
- 模型自身报告 `turn_boundary` 删除时不把它当作错误。

Pi 处理 usage 时：

- usage 保存在 assistant message 和会话统计账本中；
- usage 不参与 provider 消息序列化；
- usage 用于上下文估算、成本和 token 统计。

## 3. 当前 YAP 行为

| 行为 | 当前状态 | 是否与 Pi 一致 |
| --- | --- | --- |
| 完整保存 response output | 是 | 是 |
| 同模型重放 reasoning | 是 | 是 |
| 跨模型删除 reasoning | 否 | 否 |
| usage 不进入模型请求 | 是 | 是 |
| compaction 摘要排除 reasoning | 是 | 是 |
| 请求 encrypted reasoning | 否 | 部分不一致 |
| 失败或未完成响应进入历史 | 否 | 是 |

相关代码：

- `src/context/context.ts`
- `src/context/history.ts`
- `src/context/types.ts`
- `src/agent/run/request.ts`
- `src/model/catalog.ts`
- `src/model/types.ts`
- `src/model/api/responses/types.ts`
- `src/model/params.ts`
- `src/context/usage/estimates.ts`
- `src/context/compaction/plan.ts`
- `src/context/compaction/compact.ts`
- `src/context/compaction/summary.ts`

当前请求历史由 `toInput()` 无条件展开所有 output item：

```ts
for (const item of entry.output) {
  input.push(item);
}
```

因此：

- 同模型时，reasoning 会正确重放；
- 从 DeepSeek Flash 切到 DeepSeek Pro 时，旧模型 reasoning 仍会被发送；
- 从 DeepSeek 切到 GLM 时，旧 reasoning 也会被发送；
- 当前没有 source identity，无法在请求投影阶段执行 Pi 的模型匹配规则。

## 4. 目标数据模型

### 4.1 ModelIdentity

新增一个不依赖 agent/context 的模型身份类型：

```ts
export type ApiName = 'responses';

export interface ModelIdentity {
  readonly providerId: string;
  readonly api: ApiName;
  readonly modelId: string;
}
```

说明：

- `providerId` 对应 provider 注册表中的 ID；
- `api` 表示 Responses 等协议，不表示模型 ID，也不表示 adapter 实现；
- 在同一 `api` 下增加 provider 不需要扩展 `ApiName`；
- adapter 是 provider 的内部实现细节，不进入模型身份。

目标类型位于 `src/model/types.ts`，Responses 协议类型位于
`src/model/api/responses/types.ts`。

### 4.2 AgentModel

目标 `AgentModel` 需要携带完整的模型来源信息：

```ts
import type {
  ApiName,
  AgentModelParams,
} from './types.ts';
import type { ResponsesClient } from './api/responses/types.ts';

export interface AgentModel {
  id: string;
  providerId: string;
  api: ApiName;
  client: ResponsesClient;
  contextWindow: number;
  reasoningEfforts: readonly string[];
  params: AgentModelParams;
}
```

`ClientFactory.getModel()` 创建模型对象时填入 `providerId` 和 `api`。

### 4.3 Response history source

请求历史需要保存产生该响应的模型身份。建议直接放在 response history entry 上，避免依赖可选的请求元数据：

```ts
{
  type: 'response',
  source: {
    providerId: 'deepseek',
    api: 'responses',
    modelId: 'deepseek-flash',
  },
  output: [...],
  usage: ...,
}
```

`RequestInfo` 可以继续只负责 endpoint、签名、context start 和 usage 校准。即使请求元数据缺失，响应记录本身仍应能够完成 reasoning 投影。

## 5. 请求投影设计

保留完整 HistoryEntry，不修改持久化内容。新增请求投影函数：

```ts
export function toRequestInput(
  history: HistoryEntry[],
  target: ModelIdentity,
): ResponseInputItem[] {
  const input: ResponseInputItem[] = [];

  for (const entry of history) {
    if (entry.type === 'user') {
      input.push(entry.message);
      continue;
    }

    if (entry.type === 'toolResult') {
      input.push(entry.result);
      continue;
    }

    const sameModel = entry.source !== undefined
      && entry.source.providerId === target.providerId
      && entry.source.api === target.api
      && entry.source.modelId === target.modelId;

    for (const item of entry.output) {
      const projected = projectOutputItem(item, sameModel, target);
      if (projected !== null) {
        input.push(projected);
      }
    }
  }

  return input;
}
```

投影规则：

| Output item | 同模型 | 跨模型 |
| --- | --- | --- |
| `reasoning` | 原样保留 | 删除 |
| `message` | 保留 | 保留 |
| `function_call` | 保留 | 保留调用，处理 provider-specific ID |
| `function_call_output` | 保留 | 保留 |

没有 source identity 的旧历史采用保守策略：删除 reasoning，保留正文和工具轨迹。

### 5.1 Tool call 兼容

只过滤 reasoning 不足以覆盖所有跨模型情况。

Pi 在跨模型时还会：

- 删除 provider-specific 的 `thoughtSignature`；
- 必要时规范化 tool-call ID；
- OpenAI Responses 跨模型时省略旧模型的 `function_call.id`，避免 reasoning 配对校验失败。

YAP 当前没有 `thoughtSignature`，但 `FunctionCall.id` 可能仍携带旧模型信息。

建议在投影层定义一个最小的 adapter 扩展点：

```ts
interface ReasoningProjectionOptions {
  readonly sameModel: boolean;
  readonly target: ModelIdentity;
}
```

默认策略：

- 同模型：保持 item 不变；
- 跨模型：删除 reasoning；
- 跨模型 function call：保留 `call_id`，删除 `id`；
- 后续如发现 call ID 格式不兼容，再由 adapter 规范化 `call_id`。

不要直接在持久化历史中删除这些字段，只在请求投影副本中处理。

## 6. Context 与调用链接入

### 6.1 Context

将目标模型传入请求构造路径：

```ts
Context.toInput(target: ModelIdentity)
Context.pendingInput(target: ModelIdentity)
Context.preview(plan, summary, target)
```

`getHistory()` 继续返回未投影的完整历史，供持久化、审计和调试使用。

可以在内部保留两个明确入口：

```ts
toHistoryInput(history)                  // 原始历史展开
toRequestInput(history, target)          // 目标模型投影
```

避免将来把“请求输入”误用于持久化导出。

### 6.2 Run

`Run.#buildRequest()` 使用当前模型身份生成请求：

```ts
const source: ModelIdentity = {
  providerId: config.model.providerId,
  api: config.model.api,
  modelId: config.model.id,
};

const input = this.#context.toInput(source);
```

`Context.addResponse()` 接收并保存产生响应的 source；`captureRequest()` 可以继续只保存请求匹配信息。

### 6.3 Compaction

compaction 需要接收当前目标模型身份：

- 选择待摘要历史时使用同一套请求投影；
- `summary` 继续明确过滤 reasoning；
- `preview()` 使用投影后的请求输入；
- 压缩前后预算比较必须基于真实请求输入。

当前 summary 中的 reasoning 过滤保持不变：

```ts
const messages = prefix.filter(item => item.type !== 'reasoning');
```

即使请求投影已经移除了跨模型 reasoning，这层过滤仍应保留，作为 compaction 的独立不变量。

## 7. Token 估算

投影后必须保证预算计算与真实请求一致。

需要检查以下路径：

1. `Context.estimate()`：最终应使用实际构造的请求参数；
2. `Context.plan()`：选择近期保留消息时，不应把请求中已删除的 reasoning 计入成本；
3. `compact()`：压缩前后比较应使用目标模型投影；
4. usage 校准仍只使用完整历史中兼容的历史响应。

建议给压缩规划增加 target 投影，而非直接从 HistoryEntry 计算原始 JSON 大小。

如果暂时不修改 `planCompaction()`，至少保证：

- 请求预估仍以实际投影后的 params 为准；
- 跨模型切换时不会错误复用旧模型的 usage 校准；
- compaction 为提前触发，而不是超出上下文限制后失败。

## 8. Provider 能力

请求 encrypted reasoning 属于 provider/model 能力，不应全局启用。

目标：

- 支持 `reasoning.encrypted_content` 的 provider 在 reasoning 开启时设置；
- 不支持该字段的 provider 不设置；
- Zhipu provider adapter 可以在 `encodeRequest` 时继续删除不支持的字段；
- provider 未请求 encrypted content 时，reasoning replay 能力应视为受限。

推荐将能力声明放在模型参数：

```ts
params: {
  max_output_tokens: 16_384,
  reasoning: { effort: 'high' },
  include: ['reasoning.encrypted_content'],
}
```

或在 `AgentModel` 上增加明确能力字段：

```ts
supportsEncryptedReasoningReplay: boolean;
```

由 `src/model/params.ts` 中的 `buildModelParams()` 根据能力生成 `include`。

不建议直接对所有模型添加 include，因为不同 OpenAI-compatible 服务对未知字段的容忍度不同。

## 9. 持久化策略

当前 Context 在内存中，但方案应为未来持久化保留完整信息：

保存：

- user message；
- 完整 response output；
- reasoning 的 `id`、`summary`、`content`、`encrypted_content`；
- 来源 `providerId`、`api` 和 `modelId`；
- usage；
- tool calls 和 tool results；
- response/request 元数据。

不保存到模型请求：

- usage；
- 不兼容模型的 reasoning；
- provider-specific 的无效签名和 item ID。

如果未来读取旧版本会话：

- source 缺失时，默认不重放 reasoning；
- source 完整时，执行同模型匹配；
- 不通过猜测 provider 来重放加密 reasoning。

## 10. 测试计划

### Context 与投影

- 同 `providerId`、`api`、`modelId`：reasoning 保留；
- 同 provider 不同 model：旧 reasoning 删除；
- 不同 provider：旧 reasoning 删除；
- 切换模型后 assistant 正文保留；
- 切换模型后 tool call 和 tool result 顺序保持；
- 跨模型 function call 不携带不兼容的 provider item ID；
- source 缺失时默认不发送 reasoning。

### Run

- 构造下一轮请求时，使用当前模型身份进行投影；
- 同一 Run 内工具调用链仍保留当前一轮 reasoning；
- 从 Flash 切到 Pro 后不发送旧模型 reasoning；
- 从 DeepSeek 切到 GLM 后不发送旧 reasoning；
- 跨模型切换不影响工具结果对 `call_id` 的关联。

### Usage

- usage 保存在历史中；
- usage 不进入 `ResponseInputItem[]`；
- usage 仍可参与校准、成本和预算统计；
- 投影后实际请求的 token 估算不会把已删除的 reasoning 算入。

### Compaction

- summary 请求不包含 reasoning；
- 已经过期的 reasoning 不会通过摘要重新进入上下文；
- 压缩后近期保留消息仍遵循目标模型投影；
- compaction 前后预算使用同一投影规则。

### Provider

- 支持 encrypted reasoning 的模型请求包含 `include`；
- 不支持该字段的模型没有 `include`；
- Zhipu provider adapter 的现有转换行为不回归；
- 同一模型 reasoning item 仍以独立 item 重放，不合并到 assistant content。

## 11. 实施顺序

### 阶段一：模型身份

1. 新增 `ModelIdentity`。
2. 给 `AgentModel` 增加 `providerId` 和 `api`。
3. response history 保存 source。
4. 保持现有历史格式兼容。

### 阶段二：请求投影

1. 新增 `toRequestInput(history, target)`。
2. 同模型保留全部 output item。
3. 跨模型删除 reasoning。
4. 跨模型处理 function call ID。
5. 将 Run 的请求构造改为使用投影输入。

### 阶段三：压缩预算

1. compaction 使用同一目标模型投影。
2. 近期历史 token 估算考虑投影后的内容。
3. 保持 summary 的 reasoning 过滤。
4. 验证 usage 校准和模型切换的组合行为。

### 阶段四：Provider 能力

1. 为需要 encrypted reasoning 的模型声明能力。
2. 在 `buildModelParams()` 中生成 `include`。
3. 增加 provider payload 测试。

### 阶段五：回归验证

1. 覆盖 Context、Run、compaction 和 provider 的测试。
2. 分别验证同模型、同 provider 不同模型、跨 provider 三种情况。
3. 更新相关设计或 README。

## 12. 验收标准

方案完成后应满足：

- 完整历史仍然可恢复和审计；
- 同模型 reasoning 原样重放；
- 跨模型 reasoning 永远不发送；
- assistant 正文、工具调用和工具结果不因过滤而丢失；
- compaction 摘要不包含 reasoning；
- usage 永不进入模型请求；
- 支持 encrypted reasoning 的模型请求字段正确；
- 不把“出现新的用户消息”作为删除 reasoning 的条件；
- 不引入按用户回合删除 reasoning 的额外策略。
