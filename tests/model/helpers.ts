export interface StreamOptions {
  close?: boolean;
  onCancel?: (reason: unknown) => void;
}

export function byteStream(
  chunks: readonly (string | Uint8Array)[],
  options: StreamOptions = {},
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(
          typeof chunk === 'string'
            ? encoder.encode(chunk)
            : chunk,
        );
      }
      if (options.close ?? true) {
        controller.close();
      }
    },
    cancel(reason) {
      options.onCancel?.(reason);
    },
  });
}

export function sseEvent(value: unknown): string {
  return `data: ${JSON.stringify(value)}\n\n`;
}
