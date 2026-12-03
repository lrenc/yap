import { isObject, isSafeInteger } from '@/utils/guards.ts';
import { ResponsesError } from '@/model/api/responses/errors.ts';
import type {
  AdapterRequest,
  FunctionTool,
  ResponseInputItem,
  ResponseOutputMessage,
  ResponsesAdapter,
} from '@/model/api/responses/types.ts';
import type { Provider } from '@/model/types.ts';

type MutableRequest = AdapterRequest & {
  tools?: FunctionTool[];
};

/**
 * 将标准 Responses 请求转换为智谱支持的请求格式
 */
function encodeRequest(params: AdapterRequest): Record<string, unknown> {
  const request = structuredClone(params) as MutableRequest;
  Reflect.deleteProperty(request, 'parallel_tool_calls');
  Reflect.deleteProperty(request, 'include');

  const tools = request.tools?.map(tool => {
    const encoded = structuredClone(tool);
    Reflect.deleteProperty(encoded, 'strict');
    return encoded;
  });
  const input = typeof request.input === 'string'
    ? request.input
    : request.input.map(encodeInputItem).filter(item => item !== null);
  const toolChoice = request.tool_choice;

  if (
    toolChoice !== undefined
    && toolChoice !== 'auto'
    && toolChoice !== 'none'
  ) {
    throw new ResponsesError(
      'Responses supports only auto or none tool_choice',
    );
  }

  return {
    ...request,
    input,
    ...(tools === undefined ? {} : { tools }),
  };
}

/**
 * 转换智谱不兼容的输入项和 reasoning 内容
 */
function encodeInputItem(item: ResponseInputItem): unknown | null {
  if ('role' in item && 'content' in item) {
    return {
      type: 'message',
      role: item.role,
      content: encodeContent(item.content),
    };
  }

  switch (item.type) {
    case 'reasoning': {
      const text = item.content
        ?.filter(part => part.type === 'reasoning_text')
        .map(part => part.text)
        .join('\n\n')
        || item.summary.map(part => part.text).join('\n\n');
      return text
        ? {
          type: 'reasoning',
          content: {
            type: 'reasoning_text',
            text,
          },
        }
        : null;
    }
    case 'function_call':
      return {
        type: 'function_call',
        name: item.name,
        call_id: item.call_id,
        arguments: item.arguments,
      };
    case 'function_call_output':
      return {
        type: 'function_call_output',
        call_id: item.call_id,
        output: item.output,
      };
    default:
      return structuredClone(item);
  }
}

/**
 * 将响应内容片段转换为智谱可接受的 output_text
 */
function encodeContent(
  content: string | ResponseOutputMessage['content'],
): string | Record<string, unknown>[] {
  if (typeof content === 'string') {
    return content;
  }
  return content.map(part => (
    part.type === 'refusal'
      ? { type: 'output_text', text: part.refusal }
      : { type: 'output_text', text: part.text }
  ));
}

/**
 * 归一化智谱响应中的输出项和 reasoning 结构
 */
function normalizeResponse(value: unknown): unknown {
  if (!isObject(value) || !Array.isArray(value.output)) {
    return value;
  }
  return {
    ...structuredClone(value),
    output: value.output.map((item, index) => (
      normalizeOutputItem(item, index)
    )),
  };
}

/**
 * 按事件类型归一化智谱流式载荷
 */
function normalizeEvent(
  value: Record<string, unknown>,
): Record<string, unknown> {
  const event = structuredClone(value);
  if (event.type === 'response.output_item.done') {
    event.item = normalizeOutputItem(
      event.item,
      isSafeInteger(event.output_index)
        ? event.output_index
        : undefined,
    );
  } else if (
    event.type === 'response.completed'
    || event.type === 'response.failed'
    || event.type === 'response.incomplete'
  ) {
    event.response = normalizeResponse(event.response);
  }
  return event;
}

/**
 * 补全输出项 ID，并将对象形式的内容转换为数组
 */
function normalizeOutputItem(
  value: unknown,
  outputIndex: number | undefined,
): unknown {
  if (!isObject(value)) {
    return value;
  }

  const item = structuredClone(value);
  Reflect.deleteProperty(item, 'status');
  switch (item.type) {
    case 'message': {
      if (typeof item.id !== 'string') {
        item.id = `message_${outputIndex ?? 0}`;
      }
      if (isObject(item.content)) {
        item.content = [item.content];
      }
      return item;
    }
    case 'reasoning': {
      if (typeof item.id !== 'string') {
        item.id = `reasoning_${outputIndex ?? 0}`;
      }
      if (isObject(item.content)) {
        item.content = [item.content];
      }
      if (item.summary === undefined) {
        item.summary = [];
      }
      return item;
    }
    default: {
      return item;
    }
  }
}

const adapter: ResponsesAdapter = {
  encodeRequest,
  normalizeResponse,
  normalizeEvent,
};

export const zhipu: Provider = {
  id: 'zhipu',
  name: 'Zhipu',
  baseURL: 'https://open.bigmodel.cn/api/v1',
  api: 'responses',
  adapter,
};
