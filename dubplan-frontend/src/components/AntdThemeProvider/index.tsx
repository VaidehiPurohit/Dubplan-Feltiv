import React, { useEffect, useState } from 'react';
import { ConfigProvider, theme as antdTheme } from 'antd';
import { useTheme } from 'next-themes';

// Mirrors FeltivFront's src/components/AntdThemeProvider/index.tsx verbatim:
// swaps antd's light/dark algorithm based on next-themes' resolved theme,
// and forces the light algorithm until mounted to avoid an SSR/CSR mismatch.
type Props = { children: React.ReactNode };

export default function AntdThemeProvider({ children }: Props) {
  const { resolvedTheme } = useTheme(); // 'light' | 'dark' | undefined (until mounted)
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const { defaultAlgorithm, darkAlgorithm } = antdTheme;
  const algorithm = resolvedTheme === 'dark' ? darkAlgorithm : defaultAlgorithm;

  if (!mounted) {
    return <ConfigProvider theme={{ algorithm: defaultAlgorithm }}>{children}</ConfigProvider>;
  }

  return <ConfigProvider theme={{ algorithm }}>{children}</ConfigProvider>;
}
