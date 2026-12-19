import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  outputFileTracingIncludes: {
    '/api/**/*': ['./drizzle/**/*.sql', './vendor/supabase-prod-ca-2021.crt'],
  },
};

export default nextConfig;
