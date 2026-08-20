/** @type {import('next').NextConfig} */

const env = {
  NEXT_PUBLIC_SERVER_URL: process.env.NEXT_PUBLIC_SERVER_URL,
  NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL,
  API_VERSION: process.env.API_VERSION,
};

const nextConfig = {
  env,
  reactStrictMode: false,
  eslint: {
    ignoreDuringBuilds: true,
  },
  // Build-only tuning: this environment's sandboxing kills Next's parallel
  // static-generation worker processes with SIGTERM once the page count grew
  // (confirmed not a code issue — TypeScript/webpack compile cleanly every
  // time, only the worker-pool page-data-collection phase hangs/gets
  // killed). Single-worker builds avoid that entirely; safe to remove if a
  // future environment doesn't hit this.
  experimental: {
    cpus: 1,
    workerThreads: false,
  },
  // NOTE: FeltivFront runs `output: 'export'` for its Azure Static Web Apps
  // deploy. Per the approved migration plan ("Frontend: New standalone
  // Next.js project" > "Streaming/async UX"), that flag is DEFERRED until
  // the actual FeltivFront merge — DubPlan has no static-export deployment
  // constraint yet. Every data-fetching page is still written with
  // client-side `useQuery` (never `getServerSideProps`), so static-export
  // compatibility is preserved by construction when this is eventually
  // flipped on.
};

module.exports = nextConfig;
