# Provider Adapter 注入与模型身份解耦方案

- 状态：Provider adapter 注入与模型身份字段已实现；reasoning 请求投影仍为后续工作
- 日期：2026-11-26
- 范围：provider 注册、HTTP client 构造、Responses adapter 选择、模型身份

## 1. 目标

通用代码不应识别具体模型或模型系列，例如：

```ts
if (model.id === 'glm-5.3') {
  // ...
}
```

也不应通过集中式字符串联合选择 adapter：

```ts
export type AdapterName = 'openai' | 'glm';
```

目标边界：

```text
模型目录
  声明模型、provider 和模型参数

Provider 注册
  把 provider、API 与具体 ResponsesAdapter 实现组合起来

Provider Adapter
  处理某个接口的 wire-format 差异

Agent / Context / Compaction
  只依赖稳定接口，不识别模型名或 adapter 名称
```

具体模型系列名称和模型 ID，例如 `glm-5.3`、`deepseek-flash`，在生产代码中只允许出现在模型目录中。Provider 实现按 provider 和 wire-format 组织，不按模型系列组织。

## 2. 重构前设计的问题

重构前，代码通过字符串选择 adapter：

```ts
export type AdapterName = 'openai' | 'glm';
```

provider 配置保存字符串：

```ts
{
  id: 'zhipu',
  baseURL: 'https://open.bigmodel.cn/api/v1',
  adapter: 'glm',
}
```

client 创建时再根据字符串分派：

```ts
const adapter = getAdapter(options.adapter ?? 'openai');
```

重构前的相关路径（前三个已在当前工作区删除）：

- `src/model/provider/openai/types.ts`
- `src/model/provider/openai/adapter.ts`
- `src/agent/providers.ts`
- `src/agent/clients.ts`

这些代码现在分别由 `src/model/api/responses/types.ts`、
`src/model/api/responses/adapter.ts`、`src/model/registry.ts` 和
`src/agent/clients.ts` 承担。

这带来几个问题：

1. adapter 实现分类泄漏到通用类型中；
2. 增加新 adapter 必须修改中心联合类型；
3. 增加新 adapter 必须修改 `getAdapter()`；
4. 字符串值与实际 adapter 实现可能失配；
5. 通用代码可能逐渐出现 `adapter === 'glm'` 一类分支；
6. 模型系列名称和协议实现名称容易被混用。

`AdapterName` 同时混合了两个概念：

- provider 或模型系列；
- 请求和响应的编码方式。

这两个概念应分离。

## 3. 设计原则

### 3.1 Provider 负责组合实现

Provider 是组合边界，应直接声明使用哪个 adapter 实现：

```ts
export interface Provider {
  readonly id: string;
  readonly name: string;
  readonly baseURL: string;
  readonly api: 'responses';
  readonly adapter: ResponsesAdapter;
}
```

不再保存 `AdapterName` 字符串。

### 3.2 Client 接收实现，而不是选择实现

`createClient()` 不负责判断 provider 或协议，只负责使用传入的 adapter：

```ts
export interface ResponsesClientOptions {
  apiKey: string;
  baseURL: string;
  adapter: ResponsesAdapter;
  fetch?: typeof globalThis.fetch;
}
```

这样 client 不需要知道：

- 当前是 DeepSeek 还是 Zhipu；
- 当前是 GLM 还是其他模型；
- 当前 adapter 的字符串名称是什么。

### 3.3 Adapter 接口保持稳定

当前接口可以作为稳定边界：

```ts
export interface ResponsesAdapter {
  encodeRequest(params: AdapterRequest): unknown;
  normalizeResponse(value: unknown): unknown;
  normalizeEvent(
    value: Record<string, unknown>,
  ): Record<string, unknown>;
}
```

adapter 实现可以按 provider 或 wire-format 组织，但通用代码只调用这三个方法。

### 3.4 模型差异优先放在模型目录

模型特有参数应放在模型目录中：

```ts
{
  id: 'glm-5.3',
  providerId: 'zhipu',
  params: {
    max_output_tokens: 131_072,
    reasoning: {
      effort: 'max',
    },
  },
}
```

`api` 由 Provider 唯一声明，模型在运行时的 `AgentModel` 中继承该值，不在模型目录重复配置。

如果某个模型需要额外请求字段或能力，也优先通过该模型条目的参数声明，而不是在核心逻辑中判断模型 ID。

## 4. 目标 Provider 定义

实施后，Provider 直接引用 adapter 对象：

```ts
import { deepseek } from './providers/deepseek.ts';
import { zhipu } from './providers/zhipu.ts';

export const providers: readonly Provider[] = [
  deepseek,
  zhipu,
];
```

实际代码中，`src/model/providers/deepseek.ts` 使用标准 Responses adapter，
`src/model/providers/zhipu.ts` 提供 Zhipu 自己的兼容 adapter，
`src/model/registry.ts` 只组合 provider 对象。

这里没有 adapter 名称字符串。Provider 名称使用 `deepseek`、`zhipu` 这样的 provider ID，不使用模型系列名称。

实施后的协议和 provider 目录：

```text
src/model/catalog.ts
src/model/types.ts
src/model/api/responses/adapter.ts
src/model/api/responses/client.ts
src/model/api/responses/errors.ts
src/model/api/responses/types.ts
src/model/providers/deepseek.ts
src/model/providers/zhipu.ts
src/model/registry.ts
src/model/transport/errors.ts
src/model/transport/http.ts
src/model/transport/sse.ts
src/model/transport/stream.ts
```

HTTP/SSE 等传输实现统一位于 `src/model/transport/`，Responses 协议和
adapter 接口位于 `src/model/api/responses/`。文件名使用单词形式。通用逻辑不识别
文件名，也不通过字符串分派。Provider 模块名称不使用模型系列名。

## 5. 目标 Client 构造

`ClientFactory` 从 provider 取得 adapter 对象并直接传入：

```ts
const provider = providers.find(item => item.id === providerId);
if (!provider) {
  throw new Error('Unknown provider');
}

const client = createClient({
  apiKey: key,
  baseURL: provider.baseURL,
  adapter: provider.adapter,
});
```

`createClient()` 内部不再做名称分派，而是直接使用：

```ts
const adapter = options.adapter;
```

因此以下代码可以删除：

- `AdapterName`；
- `getAdapter()`；
- adapter 字符串到实现的 switch；
- `Provider.adapter: AdapterName`。

## 6. 目标模型身份

模型身份不应包含 adapter 名称。身份中的 `api` 由 Provider 配置派生，模型目录只声明
`providerId`，避免维护两个可能冲突的 API 值。

建议：

```ts
export type ApiName = 'responses';

export interface ModelIdentity {
  readonly providerId: string;
  readonly api: ApiName;
  readonly modelId: string;
}
```

该类型定义在 `src/model/types.ts`。

例如：

```ts
{
  providerId: 'deepseek',
  api: 'responses',
  modelId: 'deepseek-flash',
}
```

```ts
{
  providerId: 'zhipu',
  api: 'responses',
  modelId: 'glm-5.3',
}
```

adapter 是 provider 的内部实现细节，不属于模型身份。

### 6.1 Reasoning 兼容判断

与 Pi 对齐的 reasoning 兼容判断使用：

```ts
source.providerId === target.providerId
&& source.api === target.api
&& source.modelId === target.modelId
```

不比较 adapter 名称。

如果 provider、协议和模型都相同，但 adapter 内部实现升级，历史 reasoning 仍属于同一个模型来源，应继续按 provider 的协议规则处理。

## 7. Adapter 所属层级

### 7.1 OpenAI-compatible 标准 Responses adapter

职责：

- 请求原样编码；
- 响应原样归一化；
- 事件原样归一化。

```ts
export const adapter: ResponsesAdapter = {
  encodeRequest: params => params,
  normalizeResponse: value => value,
  normalizeEvent: value => value,
};
```

该实现位于 `src/model/api/responses/adapter.ts`，由
`src/model/providers/deepseek.ts` 注入。

### 7.2 非标准 Responses wire-format adapter

职责示例：

- 删除 provider 不支持的请求字段；
- 转换 reasoning 的 wire shape；
- 将 content 对象规范化为数组；
- 补全缺失的 response item ID；
- 保留通用层的 canonical response 结构。

该实现可以位于具体 provider 模块，但需要保持：

- 不读取模型 ID 来分支；
- 不把 provider 逻辑写进 agent/context；
- 所有输入输出遵循 `ResponsesAdapter` 接口。

### 7.3 模型级差异

如果同一 provider 下不同模型确实有差异，可选择：

1. 在模型目录中声明不同的模型参数；
2. 为模型声明明确的 capability；
3. 在同一 provider 内提供不同 adapter 对象，但仍由 provider/model 注册处组合。

不采用：

```ts
if (model.id === 'glm-5.3') {
  // ...
}
```

## 8. 什么代码可以出现具体模型 ID

生产代码中，以下位置允许出现具体模型 ID 和模型系列名称：

- 模型目录中的模型 ID；
- 模型名称和展示文本；
- 模型默认参数和模型能力声明。

以下位置不应出现：

- 通用 Context；
- 通用 Agent run；
- compaction；
- 请求投影；
- token 估算；
- `ClientFactory`；
- `createClient()`；
- 通用 provider 类型。
- provider adapter 实现；
- provider 模块文件名；
- provider capability 分支。

测试中使用具体模型 ID 时，应优先从模型目录导入或通过模型目录解析，而不是在测试代码中重复硬编码。需要使用独立 fixture 时，应使用 `test-model` 一类中性名称。

如果 provider 实现看起来必须识别具体模型，应先确认差异是否可以表达为模型参数或 capability，并放在模型目录中。

## 9. 迁移记录

### 阶段一：移除字符串分派

1. `Provider.adapter` 已改为 `ResponsesAdapter`。
2. `ResponsesClientOptions.adapter` 已改为必填的 `ResponsesAdapter`。
3. `AdapterName` 已删除。
4. `getAdapter()` 已删除。
5. provider 注册处直接注入 adapter 对象。

### 阶段二：整理 adapter 位置

1. 标准 Responses adapter 位于 `src/model/api/responses/adapter.ts`。
2. Zhipu 兼容实现位于 `src/model/providers/zhipu.ts`。
3. Provider 目录和文件名使用 provider ID，不直接使用模型系列名。
4. Adapter 实现中不再包含模型 ID 或模型系列判断。

### 阶段三：模型身份

1. `AgentModel` 已增加 `providerId` 和运行时的 `api`。
2. 已增加使用 `providerId + api + modelId` 的 `ModelIdentity`。
3. `api` 由 Provider 唯一声明，模型目录和 `Model` 不再重复配置。
4. Reasoning 投影设计不读取 adapter 字符串。
5. 历史记录来源身份仍待 reasoning 投影实现接入。

### 阶段四：当前验证边界

1. Provider 注册可选择任意 adapter 对象。
2. 增加一个测试 provider 不需要修改核心类型。
3. OpenAI-compatible provider 与自定义 adapter provider 均可正常工作。
4. reasoning 来源记录、请求投影和跨模型过滤不包含在本次实现中，按
   `docs/reasoning-context-alignment.md` 后续接入。

## 10. 测试计划

### Provider 注册

- DeepSeek provider 使用标准 adapter；
- Zhipu provider 使用自定义 adapter；
- adapter 对象按 provider 解析，不依赖字符串名称；
- 未知 provider 继续返回明确错误；
- 增加测试 provider 不需要修改 `ClientFactory` 的通用逻辑。

### Client

- `createClient()` 使用传入 adapter 的 `encodeRequest`；
- 响应通过同一 adapter 的 `normalizeResponse`；
- streaming 事件通过同一 adapter 的 `normalizeEvent`；
- 没有 adapter 名称时仍能创建 client；
- fetch、认证和 endpoint 行为保持不变。

### 模型身份

- DeepSeek Flash 与 DeepSeek Pro 身份不同；
- Zhipu GLM 与 DeepSeek 身份不同；
- adapter 实现升级不改变模型身份。

### Reasoning 投影（后续）

以下测试应在 reasoning 来源记录和请求投影接入后补充：

- 相同 provider/API/model 的 reasoning 保留；
- 不同模型或 provider 的 reasoning 不发送；
- source 缺失时默认不重放 reasoning。

### 架构边界

- 通用代码不包含 model ID 条件判断；
- 通用代码不包含 adapter 字符串 switch；
- 模型目录之外没有 `model.id === ...` 的分支；
- provider adapter 的文件位置符合 provider 边界。

## 11. 验收标准

完成后应满足：

- `AdapterName` 不存在；
- `getAdapter()` 不存在；
- Provider 直接持有 `ResponsesAdapter`；
- Client 不根据字符串选择 adapter；
- 通用代码不识别 `glm`、DeepSeek 或其他模型系列；
- 生产代码中的具体模型 ID 和模型系列名称只出现在模型目录中；
- Provider adapter 使用 provider 配置和 capability 工作，不判断模型名称；
- 模型目录不重复声明由 Provider 拥有的 `api`；
- `ModelIdentity` 使用 `providerId + api + modelId`；
- 新增模型或 provider 不需要修改中心 adapter 枚举；
- OpenAI-compatible 请求和特定 wire-format 请求仍有清晰边界。

## 12. 不在本方案内

以下内容暂不包含：

- 新增具体 provider；
- 修改 GLM 请求格式；
- 修改 reasoning 投影算法；
- 修改 compaction 策略；
- 引入动态插件加载；
- 将 provider 配置持久化到用户配置文件。

如果未来 provider 需要通过插件动态加载，可以在当前设计上增加 adapter factory：

```ts
adapter: () => ResponsesAdapter
```

但默认实现不需要延迟创建，直接注入 adapter 对象即可。
