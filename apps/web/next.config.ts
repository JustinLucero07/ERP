import path from 'node:path';
import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

const API_URL = process.env.API_URL ?? 'http://localhost:3001';

const config: NextConfig = {
  // Same-origin proxy to the API: the httpOnly refresh cookie (path /api/v1/auth) works without CORS.
  async rewrites() {
    return [{ source: '/api/v1/:path*', destination: `${API_URL}/api/v1/:path*` }];
  },
  poweredByHeader: false,
  // the AI assistant streams answers that may take minutes on a small server (default proxy limit: 30 s)
  experimental: { proxyTimeout: 10 * 60_000 },
  // Docker images: a self-contained server with only the files it needs (traced from the monorepo root)
  ...(process.env.NEXT_OUTPUT === 'standalone' ? { output: 'standalone' as const, outputFileTracingRoot: path.resolve(process.cwd(), '../..') } : {}),
};

export default createNextIntlPlugin('./i18n/request.ts')(config);
