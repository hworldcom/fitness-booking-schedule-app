import type { NextConfig } from "next";
import { discoveryPilotConfiguration } from "./src/server/discovery-pilot-config";

import { personalPilotConfiguration } from "./src/server/personal-pilot-config";
import { studioPilotConfiguration } from "./src/server/studio-pilot-config";

const nextConfig: NextConfig = {
  // Proxy must preserve absolute redirects across the pilot origins.
  skipProxyUrlNormalize:
    discoveryPilotConfiguration() !== null ||
    personalPilotConfiguration() !== null ||
    studioPilotConfiguration() !== null,
  logging: {
    incomingRequests: {
      ignore: [
        /^\/auth\/callback(?:\?|$)/,
        /^\/auth\/google-calendar\/callback(?:\?|$)/,
      ],
    },
  },
  images: {
    qualities: [75, 85, 95],
    deviceSizes: [640, 750, 828, 960, 1080, 1200, 1440, 1920, 2048, 2880, 3840],
  },
};

export default nextConfig;
