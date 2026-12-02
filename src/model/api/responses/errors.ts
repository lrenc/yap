export class ResponsesError extends Error {
  code: string | undefined;

  constructor(
    message: string,
    options: {
      code?: string | undefined;
      cause?: unknown;
    } = {},
  ) {
    super(message, {
      cause: options.cause,
    });
    this.name = 'ResponsesError';
    this.code = options.code;
  }
}
