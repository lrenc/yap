import { useContext } from 'react';
import { ThemeContext } from '@/cli/theme/provider.tsx';

export default function useTheme() {
  return useContext(ThemeContext);
}
