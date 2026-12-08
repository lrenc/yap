import { Fragment } from 'react';
import { Text } from 'ink';
import { isColorEnabled } from '@/utils/env.ts';
import LogoCell from './cell.tsx';

const logoRows: readonly [string, string][] = [
  ['.BWWWWB.', 'BBWWWWBB'],
  ['BWKWWKWB', 'BWWKKWWB'],
  ['.WWRRWW.', '..G..G..'],
];

/**
 * Logo 使用固定品牌色，不随终端或界面主题变化。
 */
export const LOGO_PALETTE = {
  R: '#E18B91',
  G: '#8FBC9B',
  B: '#86AAD6',
  W: '#E7E4DC',
  K: '#27303B',
} as const satisfies Record<string, string>;

export default function Logo() {
  const colored = isColorEnabled();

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
              palette={LOGO_PALETTE}
            />
          ))}
        </Fragment>
      ))}
    </Text>
  );
}
