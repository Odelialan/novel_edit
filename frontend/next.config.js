const path = require('path')

const backendUrl = (process.env.BACKEND_URL || process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000').replace(/\/+$/, '')
const backendOrigin = new URL(backendUrl)

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  async rewrites() {
    return [
      {
        source: '/api/:path*',
        destination: `${backendUrl}/api/:path*`,
      },
    ]
  },
  images: {
    remotePatterns: [
      {
        protocol: backendOrigin.protocol.replace(':', ''),
        hostname: backendOrigin.hostname,
        port: backendOrigin.port,
        pathname: '/static/**',
      },
    ],
  },
  outputFileTracingRoot: path.resolve(__dirname),
}

module.exports = nextConfig
