import { getGraphemeLength } from '@/utils/text.ts';

const invalid = /[<>:"/\\|?*\p{Cc}\s]/u;
const reserved = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu;

export function isValidName(name: string) {
  const length = getGraphemeLength(name);
  return (
    length > 0
    && length <= 16
    && name !== 'default'
    && name !== '.'
    && name !== '..'
    && !name.endsWith('.')
    && !invalid.test(name)
    && !reserved.test(name)
  );
}

export function isValidContent(text: string) {
  return text.trim().length > 0;
}
