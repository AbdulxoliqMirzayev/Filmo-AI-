/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,

  /**
   * Workspace packages ship as TypeScript source, so Next compiles them with
   * the app. That keeps `pnpm dev` free of a build step in the dependency
   * chain and makes Vercel builds self-contained.
   */
  transpilePackages: ['@filmo/ui', '@filmo/shared', '@filmo/i18n'],

  eslint: {
    // Linting runs as its own CI step; keeping it out of `next build` means a
    // style nit cannot block a deploy.
    ignoreDuringBuilds: true,
  },

  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=(), interest-cohort=()',
          },
        ],
      },
    ];
  },

  async redirects() {
    return [
      // Bare paths are locale-prefixed by middleware; this covers the root.
      { source: '/dashboard', destination: '/uz/dashboard', permanent: false },
    ];
  },
};

export default nextConfig;
