import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // PGlite (embedded Postgres for local dev and e2e) loads its own WebAssembly files and must not be bundled.
  serverExternalPackages: ['@electric-sql/pglite'],
  // The address of this page holds a one-time link, so no other site may be told it.
  headers: async () => [{ source: '/login/reset', headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }] }],
};

export default nextConfig;
