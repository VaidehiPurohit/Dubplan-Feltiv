import Document, { Html, Head, Main, NextScript } from 'next/document';

// Kept intentionally minimal for Phase 0 — FeltivFront's real _document.tsx
// also wires up `@ant-design/cssinjs`'s `StyleProvider` for SSR style
// extraction plus a few third-party script tags; neither is needed until
// this app grows server-rendered antd pages or those integrations.
export default class MyDocument extends Document {
  render() {
    return (
      <Html lang="en">
        <Head />
        <body>
          <Main />
          <NextScript />
        </body>
      </Html>
    );
  }
}
