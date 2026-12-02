import { useContext } from 'react';
import { ThemeContext } from '../theme/provider.tsx';

export default function useTheme() {
  return useContext(ThemeContext);
}
