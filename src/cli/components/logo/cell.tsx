import { Text } from 'ink';

export default function LogoCell({ top, bottom, colored, palette }: {
  top: string;
  bottom: string;
  colored: boolean;
  palette: Readonly<Record<string, string>>;
}) {
  const upper = !colored && top === 'K' ? undefined : palette[top];
  const lower = !colored && bottom === 'K' ? undefined : palette[bottom];
  let char = ' ';

  if (upper && lower) {
    char = colored && upper !== lower ? '\u2580' : '\u2588';
  } else if (upper) {
    char = '\u2580';
  } else if (lower) {
    char = '\u2584';
  }

  const foreground = upper ?? lower;
  const background = char === '\u2580' && upper ? lower : undefined;

  return (
    <Text
      {...(colored && foreground ? { color: foreground } : {})}
      {...(colored && background ? { backgroundColor: background }: {})}
    >
      {char}
    </Text>
  );
}
