import { History } from '../run/history.ts';
import { Run } from '../run/run.ts';
import type {
  AgentEvent,
  AgentResult,
  RunConfigResolver,
  RunOptions,
} from '../run/types.ts';
import type {
  SessionRun,
  SessionOptions,
} from './types.ts';

interface QueuedRun {
  run: Run;
  messages: string[];
  onAbort: () => void;
}

interface SubmittedRun {
  runId: number;
  run: Run;
}

export class Session {
  id: number;
  #runQueue: QueuedRun[] = [];
  #history = new History();
  #resolveRunConfig: RunConfigResolver;
  #allocateRunId: (() => number) | null;

  #cancelling = false;
  #nextRunId = 0;
  #active: Run | null = null;
  #pendingMessages: string[] = [];
  #draining = false;

  constructor(options: SessionOptions) {
    this.id = options.id ?? 0;
    this.#resolveRunConfig = options.resolveRunConfig;
    this.#allocateRunId = options.allocateRunId ?? null;
  }

  run(
    content: string | readonly string[],
    options: RunOptions = {},
  ): Promise<AgentResult> {
    const messages = typeof content === 'string' ? [content] : content;
    return this.#submit(messages, false, options).run.result;
  }

  runStream(
    content: string | readonly string[],
    options: RunOptions = {},
  ): AsyncIterableIterator<AgentEvent> {
    const messages = typeof content === 'string' ? [content] : content;
    return this.#submit(messages, true, options).run.stream;
  }

  submitStream(
    content: string | readonly string[],
    options: RunOptions = {},
  ): SessionRun {
    const messages = typeof content === 'string' ? [content] : content;
    const submitted = this.#submit(messages, true, options);
    return {
      runId: submitted.runId,
      stream: submitted.run.stream,
    };
  }

  cancel(): void {
    this.#cancelling = true;
    this.#pendingMessages = [];
    try {
      this.#active?.cancel();
      for (const { run } of [...this.#runQueue]) {
        run.cancel();
      }
    } finally {
      this.#cancelling = false;
    }
    this.#schedule();
  }

  #submit(
    input: readonly string[],
    streaming: boolean,
    options: RunOptions,
  ): SubmittedRun {
    const messages = [...input];
    if (
      messages.length === 0
      || messages.some(content => !content.trim())
    ) {
      throw new Error('Message must not be empty');
    }
    const runId = this.#allocateRunId?.() ?? ++this.#nextRunId;
    const run = new Run(this.#history, {
      ...options,
      resolveRunConfig: this.#resolveRunConfig,
      streaming,
    });
    if (run.signal.aborted) {
      run.finish({
        stopReason: 'cancelled',
        response: null,
        turns: 0,
      });
      return { runId, run };
    }
    const item: QueuedRun = {
      run,
      messages,
      onAbort: () => this.#cancelQueued(item),
    };
    this.#runQueue.push(item);
    run.signal.addEventListener('abort', item.onAbort, { once: true });
    this.#schedule();
    return { runId, run };
  }

  #cancelQueued(item: QueuedRun): void {
    const index = this.#runQueue.indexOf(item);
    if (index < 0) {
      return;
    }
    this.#runQueue.splice(index, 1);
    item.run.signal.removeEventListener('abort', item.onAbort);
    item.run.finish({
      stopReason: 'cancelled',
      response: null,
      turns: 0,
    });
    if (!this.#cancelling) {
      this.#schedule();
    }
  }

  #rejectQueued(index: number, error: unknown): void {
    const [item] = this.#runQueue.splice(index, 1);
    if (!item) {
      return;
    }
    item.run.signal.removeEventListener('abort', item.onAbort);
    item.run.finish({
      stopReason: 'error',
      response: null,
      turns: 0,
      error,
    });
  }

  #schedule(): void {
    if (this.#runQueue.length === 0) {
      return;
    }
    this.#active?.interrupt();
    if (!this.#draining) {
      this.#draining = true;
      void Promise.resolve().then(() => this.#drain());
    }
  }

  async #drain(): Promise<void> {
    let batch: QueuedRun[] = [];
    try {
      while (this.#runQueue.length > 0) {
        batch = this.#runQueue.splice(0);
        const run = batch.at(-1)?.run;
        if (!run) {
          break;
        }
        for (const item of batch) {
          const input = item.run;
          input.signal.removeEventListener('abort', item.onAbort);
          if (input !== run) {
            input.finish({
              stopReason: input.signal.aborted ? 'cancelled' : 'interrupted',
              response: null,
              turns: 0,
            });
          }
        }
        this.#active = run;
        this.#pendingMessages.push(...batch.flatMap(item => item.messages));
        await run.execute(this.#pendingMessages);
        if (!run.hasPendingInput) {
          this.#pendingMessages = [];
        }
        this.#active = null;
        batch = [];
      }
    } catch (error) {
      this.#pendingMessages = [];
      for (const item of batch) {
        item.run.finish({
          stopReason: item.run.signal.aborted ? 'cancelled' : 'error',
          response: null,
          turns: 0,
          error,
        });
      }
      for (let index = this.#runQueue.length - 1; index >= 0; index -= 1) {
        this.#rejectQueued(index, error);
      }
    } finally {
      this.#active = null;
      this.#draining = false;
      if (this.#runQueue.length > 0) {
        this.#schedule();
      }
    }
  }
}
