import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

const API_URL = process.env.API_URL ?? 'http://localhost:3001';

const config: NextConfig = {
  // Same-origin proxy to the API: the httpOnly refresh cookie (path /api/v1/auth) works without CORS.
  async rewrites() {
    return [{ source: '/api/v1/:path*', destination: `${API_URL}/api/v1/:path*` }];
  },
  poweredByHeader: false,
};

export default createNextIntlPlugin('./i18n/request.ts')(config);
