import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // PGlite (embedded Postgres for local dev and e2e) loads its own WebAssembly files and must not be bundled.
  serverExternalPackages: ['@electric-sql/pglite'],
};

export default nextConfig;
