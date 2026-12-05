import { MAX_OUTPUT_BYTES } from './limits.ts';
import { createLineBreakMatcher } from './textLines.ts';

/**
 * 流式统计文本总行数，同时保留指定范围内的完整行
 */
export class TextPage {
  #start: number;
  #limit: number;
  #lines: string[] = [];

  #bytes = 0;
  #byteLimitReached = false;

  #line = '';
  #lineBytes = 0;
  #hasContent = false;

  #totalLines = 0;
  #pendingCR = false;

  constructor({ start, limit }: { start: number; limit: number }) {
    this.#start = start;
    this.#limit = limit;
  }

  append(text: string): void {
    let offset = 0;
    if (this.#pendingCR) {
      if (text.startsWith('\n')) {
        this.#appendText('\n');
        offset = 1;
      }
      this.#finishLine();
      this.#pendingCR = false;
    }
    const endings = createLineBreakMatcher();
    endings.lastIndex = offset;
    for (const match of text.matchAll(endings)) {
      const end = match.index + match[0].length;
      this.#appendText(text.slice(offset, end));
      offset = end;
      if (match[0] === '\r' && end === text.length) {
        this.#pendingCR = true;
      } else {
        this.#finishLine();
      }
    }
    this.#appendText(text.slice(offset));
  }

  finish() {
    if (this.#hasContent) {
      this.#finishLine();
    }
    return {
      content: this.#lines.join(''),
      lineCount: this.#lines.length,
      totalLines: this.#totalLines,
    };
  }

  #appendText(text: string): void {
    if (!text) {
      return;
    }
    this.#hasContent = true;
    if (
      this.#totalLines < this.#start
      || this.#lines.length >= this.#limit
      || this.#byteLimitReached
    ) {
      return;
    }
    const size = Buffer.byteLength(text, 'utf8');
    if (this.#bytes + this.#lineBytes + size > MAX_OUTPUT_BYTES) {
      if (this.#lines.length === 0) {
        throw new Error(
          `Line ${this.#start + 1} exceeds the ${MAX_OUTPUT_BYTES / 1024} KiB output limit`,
        );
      }
      this.#byteLimitReached = true;
      this.#line = '';
      return;
    }
    this.#line += text;
    this.#lineBytes += size;
  }

  #finishLine(): void {
    if (this.#line) {
      this.#lines.push(this.#line);
      this.#bytes += this.#lineBytes;
    }
    this.#totalLines += 1;
    this.#line = '';
    this.#lineBytes = 0;
    this.#hasContent = false;
  }
}
