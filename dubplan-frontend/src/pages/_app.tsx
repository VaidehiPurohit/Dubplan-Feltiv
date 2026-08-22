import '@styles/globals.css';
import 'antd/dist/reset.css';
import type { AppProps } from 'next/app';
import { ThemeProvider } from 'next-themes';
import { ConfigProvider } from 'antd';
import { QueryClient, QueryClientProvider } from 'react-query';
import { AuthWrapper } from '@components/AuthWrapper';
import AntdThemeProvider from '@components/AntdThemeProvider';
import { AuthProvider } from '@contexts/AuthContext';

// react-query v3 client. Options match FeltivFront's real
// `src/pages/_app.tsx:87-95` exactly (retry disabled, 30s staleTime, no
// refetch-on-window-focus) so caching behaviour carries over unchanged when
// this app is folded into FeltivFront later.
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: false,
      staleTime: 30000,
      refetchOnWindowFocus: false,
    },
  },
});

// Auth is explicitly deferred for Phase 0 (see plan doc's "Auth seam"
// subsection) — no cookie/token redirect logic here yet, unlike
// FeltivFront's real `_app.tsx`, which gates every route through an
// `unProtectedPaths` allow-list. `AuthWrapper` renders children
// unconditionally in the meantime; this is the seam where that check gets
// reintroduced once real auth lands.
export default function App({ Component, pageProps }: AppProps) {
  return (
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem={true}>
      <AntdThemeProvider>
        <ConfigProvider theme={{ token: { colorPrimary: '#F0C530' } }}>
          <QueryClientProvider client={queryClient}>
            <main id="next-main">
              <AuthProvider>
                <AuthWrapper>
                  <Component {...pageProps} />
                </AuthWrapper>
              </AuthProvider>
            </main>
          </QueryClientProvider>
        </ConfigProvider>
      </AntdThemeProvider>
    </ThemeProvider>
  );
}
