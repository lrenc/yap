import { Fragment } from 'react';
import { Text } from 'ink';
import { useTheme } from '@/cli/theme/index.ts';
import LogoCell from './cell.tsx';

const logoRows: readonly [string, string][] = [
  ['.BWWWWB.', 'BBWWWWBB'],
  ['BWKWWKWB', 'BWWKKWWB'],
  ['.WWRRWW.', '..G..G..'],
];

export default function Logo() {
  const theme = useTheme();
  const colored = !process.env.NO_COLOR && process.env.FORCE_COLOR !== '0';
  const palette: Record<string, string> = {
    R: theme.colors.brand.logo.red,
    G: theme.colors.brand.logo.green,
    B: theme.colors.brand.logo.blue,
    W: theme.colors.brand.logo.white,
    K: theme.colors.brand.logo.black,
  };

  return (
    <Text>
      {logoRows.map(([top, bottom], index) => (
        <Fragment key={index}>
          {index > 0 && '\n'}
          {Array.from(top, (pixel, column) => (
            <LogoCell
              key={column}
              top={pixel}
              bottom={bottom.charAt(column)}
              colored={colored}
              palette={palette}
            />
          ))}
        </Fragment>
      ))}
    </Text>
  );
}
