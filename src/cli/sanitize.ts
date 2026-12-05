const UNSAFE = /[\u0000-\u001F\u007F-\u009F\u2028\u2029\p{Cf}]/gu;
const UNSAFE_MULTILINE =
  /[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u2028\u2029\p{Cf}]/gu;
const REPLACEMENT = '\uFFFD';

/**
 * 清理终端展示中的控制字符，避免控制序列注入
 */
export function sanitizeText(
  text: string, multiline = false,
): string {
  const pattern = multiline ? UNSAFE_MULTILINE : UNSAFE;

  return text.replace(pattern, character => (
    character === '\t' ? '    ' : REPLACEMENT
  ));
}
