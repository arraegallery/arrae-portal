import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: { unoptimized: true },
  // FIU's fillable internship contract is read from disk when a contract or packet is built.
  outputFileTracingIncludes: {
    "/api/interns/**": ["./src/lib/fiu/*.pdf"],
  },
};

export default nextConfig;
