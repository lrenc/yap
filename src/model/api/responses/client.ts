import { isObject, isSafeInteger } from '../../../utils/guards.ts';
import { postJson } from '../../transport/http.ts';
import { readSSE } from '../../transport/sse.ts';
import { cancellable } from '../../transport/stream.ts';
import { ResponsesError } from './errors.ts';
import type {
  AdapterRequest,
  ResponsesAdapter,
  ResponsesClient,
  ResponsesClientOptions,
  ResponsesResponse,
  RequestOptions,
  ResponseStreamEvent,
} from './types.ts';

const STATUSES = [
  'queued',
  'in_progress',
  'completed',
  'failed',
  'cancelled',
  'incomplete',
];

const TERMINAL_EVENTS = [
  'response.completed',
  'response.failed',
  'response.incomplete',
];

/**
 * 创建绑定认证信息和 provider adapter 的 Responses 客户端
 */
export function createClient(
  options: ResponsesClientOptions,
): ResponsesClient {
  const apiKey = options.apiKey.trim();
  if (!apiKey) {
    throw new ResponsesError('API Key must not be empty');
  }
  const baseURL = options.baseURL.trim().replace(/\/+$/, '');
  if (!baseURL) {
    throw new ResponsesError('Base URL must not be empty');
  }
  const endpoint = `${baseURL}/responses`;
  const adapter = options.adapter;

  function post(
    params: AdapterRequest,
    requestOptions: RequestOptions = {},
  ): Promise<Response> {
    return postJson(endpoint, adapter.encodeRequest(params), {
      fetch: options.fetch ?? globalThis.fetch,
      signal: requestOptions.signal ?? null,
      timeout: requestOptions.timeout,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: params.stream
          ? 'text/event-stream'
          : 'application/json',
      },
    });
  }

  return {
    endpoint,

    /**
     * 发送非流式 Responses 请求并校验返回结构
     */
    async create(params, requestOptions) {
      const response = await post({
        ...params,
        stream: false,
      }, requestOptions);
      return parseResponse(
        adapter.normalizeResponse(await response.json()),
      );
    },

    /**
     * 建立 SSE 连接并返回可取消的 Responses 事件流
     */
    async stream(params, requestOptions) {
      const response = await post({
        ...params,
        stream: true,
      }, requestOptions);
      const contentType = response.headers
        .get('content-type')
        ?.split(';')[0]
        ?.trim()
        .toLowerCase();
      if (!response.body || contentType !== 'text/event-stream') {
        await response.body?.cancel().catch(() => {});
        throw new ResponsesError(
          'Expected a text/event-stream response body',
        );
      }
      return streamResponse(
        response.body,
        {
          idleTimeout: requestOptions?.idleTimeout,
          signal: requestOptions?.signal,
        },
        adapter,
      );
    },
  };
}

/**
 * 将底层 SSE 响应转换为可取消的 Responses 事件流
 */
function streamResponse(
  body: ReadableStream<Uint8Array>,
  options: {
    idleTimeout?: number | undefined;
    signal?: AbortSignal | undefined;
  },
  adapter: ResponsesAdapter,
): AsyncGenerator<ResponseStreamEvent> {
  const source = readSSE(body, options);
  let closed = false;
  return cancellable(
    parseEvents(source, () => closed, adapter),
    () => {
      closed = true;
      return source.return(undefined);
    },
  );
}

/**
 * 解析 SSE 数据并在收到 Responses 终止事件后结束
 */
async function* parseEvents(
  source: AsyncGenerator<{ readonly data: string }>,
  closed: () => boolean,
  adapter: ResponsesAdapter,
): AsyncGenerator<ResponseStreamEvent> {
  for await (const { data } of source) {
    if (closed()) {
      return;
    }
    if (data === '[DONE]') {
      break;
    }
    const event = parseEvent(data, adapter);
    if (event === null) {
      continue;
    }
    yield event;
    if (TERMINAL_EVENTS.includes(event.type)) {
      return;
    }
  }
  if (!closed()) {
    throw new ResponsesError(
      'Responses stream has no terminal event',
    );
  }
}

/**
 * 将单条 SSE 数据归一化并校验为已知 Responses 事件
 */
function parseEvent(
  data: string,
  adapter: ResponsesAdapter,
): ResponseStreamEvent | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch (error) {
    throw new ResponsesError('Invalid Responses event JSON', {
      cause: error,
    });
  }
  if (!isObject(parsed) || typeof parsed.type !== 'string') {
    throw new ResponsesError('Invalid Responses event');
  }
  const value = adapter.normalizeEvent(parsed);

  switch (value.type) {
    case 'response.output_text.delta':
    case 'response.function_call_arguments.delta': {
      validateStringFields(value, ['item_id', 'delta']);
      validateOutputIndex(value);
      return value as unknown as ResponseStreamEvent;
    }
    case 'response.output_text.done': {
      validateStringFields(value, ['item_id', 'text']);
      validateOutputIndex(value);
      return value as unknown as ResponseStreamEvent;
    }
    case 'response.refusal.delta': {
      validateStringFields(value, ['item_id', 'delta']);
      validateOutputIndex(value);
      return value as unknown as ResponseStreamEvent;
    }
    case 'response.refusal.done': {
      validateStringFields(value, ['item_id', 'refusal']);
      validateOutputIndex(value);
      return value as unknown as ResponseStreamEvent;
    }
    case 'response.function_call_arguments.done': {
      validateStringFields(value, ['item_id', 'arguments']);
      validateOutputIndex(value);
      return value as unknown as ResponseStreamEvent;
    }
    case 'response.output_item.done': {
      validateOutputItem(value.item);
      validateOutputIndex(value);
      return value as unknown as ResponseStreamEvent;
    }
    case 'response.completed':
    case 'response.failed':
    case 'response.incomplete': {
      const response = parseResponse(value.response);
      if (response.status !== value.type.slice('response.'.length)) {
        throw new ResponsesError('Responses event/status mismatch');
      }
      return value as unknown as ResponseStreamEvent;
    }
    case 'error': {
      const code = typeof value.code === 'string'
        ? value.code
        : undefined;
      throw new ResponsesError(
        `Responses error${code ? ` (${code})` : ''}: ${
          String(value.message)
        }`,
        {
          code,
        },
      );
    }
    default: {
      return null;
    }
  }
}

function validateOutputIndex(
  event: Record<string, unknown>,
): void {
  if (!isSafeInteger(event.output_index) || event.output_index < 0) {
    throw new ResponsesError('Invalid Responses output index');
  }
}

function validateStringFields(
  event: Record<string, unknown>,
  fields: readonly string[],
): void {
  for (const field of fields) {
    if (typeof event[field] !== 'string') {
      throw new ResponsesError(
        `Invalid Responses event: ${String(event.type)}`,
      );
    }
  }
}

/**
 * 校验 Responses 顶层结构和工具调用 ID 的唯一性
 */
function parseResponse(value: unknown): ResponsesResponse {
  if (
    !isObject(value)
    || typeof value.id !== 'string'
    || typeof value.status !== 'string'
    || !STATUSES.includes(value.status)
    || !Array.isArray(value.output)
  ) {
    throw new ResponsesError('Invalid Responses response');
  }

  const callIds = new Set<string>();
  for (const item of value.output) {
    validateOutputItem(item);
    if (item.type === 'function_call') {
      if (callIds.has(item.call_id)) {
        throw new ResponsesError(
          `Duplicate Responses tool call: ${item.call_id}`,
        );
      }
      callIds.add(item.call_id);
    }
  }
  return value as unknown as ResponsesResponse;
}

/**
 * 校验 Responses 输出项是否符合已支持的协议形状
 */
function validateOutputItem(value: unknown): void {
  if (!isObject(value)) {
    throw new ResponsesError('Invalid Responses output item');
  }

  switch (value.type) {
    case 'message': {
      if (
        typeof value.id === 'string'
        && value.role === 'assistant'
        && Array.isArray(value.content)
        && value.content.every(part => (
          isObject(part) && (
            (
              part.type === 'output_text'
              && typeof part.text === 'string'
            )
            || (
              part.type === 'refusal'
              && typeof part.refusal === 'string'
            )
          )
        ))
      ) {
        return;
      }
      break;
    }
    case 'function_call': {
      if (
        typeof value.call_id === 'string'
        && typeof value.name === 'string'
        && typeof value.arguments === 'string'
      ) {
        return;
      }
      break;
    }
    case 'reasoning': {
      if (
        typeof value.id === 'string'
        && Array.isArray(value.summary)
        && value.summary.every(
          part => (
            isObject(part)
            && part.type === 'summary_text'
            && typeof part.text === 'string'
          ),
        )
        && (
          value.content === undefined
          || (
            Array.isArray(value.content)
            && value.content.every(
              part => (
                isObject(part)
                && part.type === 'reasoning_text'
                && typeof part.text === 'string'
              ),
            )
          )
        )
      ) {
        return;
      }
      break;
    }
  }

  throw new ResponsesError(
    `Invalid Responses output item ${String(value.type)}`,
  );
}
