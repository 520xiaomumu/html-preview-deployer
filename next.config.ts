import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    unoptimized: true,
  },
  serverExternalPackages: ['@electric-sql/pglite', 'pg'],
  async rewrites() {
    return [{ source: '/openapi.json', destination: '/api/openapi' }];
  },
};

export default nextConfig;
