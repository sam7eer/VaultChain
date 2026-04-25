/** @type {import('next').NextConfig} */
const nextConfig = {
    eslint: {
        ignoreDuringBuilds: true,
    },
    typescript: {
        ignoreBuildErrors: true,
    },
    images: {
        unoptimized: true,
    },
    // Add this section to proxy API requests to your Go Backend
    async rewrites() {
        return [
            {
                source: "/api/v1/:path*",
                destination:
                    "https://trek-hay-called-kodak.trycloudflare.com/api/v1/:path*", // Forward requests to Go backend
            },
        ];
    },
};

export default nextConfig;
