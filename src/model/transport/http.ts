import { TimeoutError } from './errors.ts';

const MAX_MESSAGE_BODY = 200;

export type Fetch = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export class HttpError extends Error {
  status: number;
  body: string;
  headers: Headers;
  url: string;

  constructor(response: Response, body: string) {
    const text = body.trim();
    const detail = text.length > MAX_MESSAGE_BODY
      ? `${text.slice(0, MAX_MESSAGE_BODY)}...`
      : text;
    const reason = detail || response.statusText;
    super(`HTTP ${response.status}${reason ? `: ${reason}` : ''}`);
    this.name = 'HttpError';
    this.status = response.status;
    this.body = body;
    this.headers = response.headers;
    this.url = response.url;
  }
}

interface PostJsonOptions {
  headers?: HeadersInit;
  signal?: AbortSignal | null;
  fetch?: Fetch;
  timeout?: number | undefined;
}

/**
 * 合并调用方取消信号和可选的请求超时
 */
function withTimeout(
  timeout: number | undefined,
  signal: AbortSignal | null,
): {
  signal: AbortSignal | null;
  dispose: () => void;
} {
  if (timeout === undefined) {
    return {
      signal,
      dispose() {},
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(
      new TimeoutError(`Request timed out after ${timeout}ms`, timeout),
    );
  }, timeout);

  return {
    signal: signal
      ? AbortSignal.any([signal, controller.signal])
      : controller.signal,
    dispose() {
      clearTimeout(timer);
    },
  };
}

/**
 * 发送 JSON POST 请求，并统一处理超时与 HTTP 错误
 */
export async function postJson(
  url: string,
  body: unknown,
  options: PostJsonOptions = {},
): Promise<Response> {
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (!headers.has('Accept')) {
    headers.set('Accept', 'application/json');
  }

  const combined = withTimeout(options.timeout, options.signal ?? null);
  let response: Response;

  try {
    response = await (options.fetch ?? globalThis.fetch)(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: combined.signal,
    });
  } catch (error) {
    const reason = combined.signal?.reason;
    if (
      reason instanceof TimeoutError
      && !(error instanceof TimeoutError)
    ) {
      throw reason;
    }
    throw error;
  } finally {
    combined.dispose();
  }

  if (!response.ok) {
    throw new HttpError(response, await response.text());
  }
  return response;
}
