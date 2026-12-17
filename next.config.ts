import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["@prisma/client", "@ckb-ccc/core", "@ckb-ccc/fiber", "isomorphic-ws"],
  poweredByHeader: false,
};

export default nextConfig;
