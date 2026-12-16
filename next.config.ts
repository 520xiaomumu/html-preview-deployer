import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    unoptimized: true,
  },
  serverExternalPackages: ['@electric-sql/pglite', 'pg'],
};

export default nextConfig;
