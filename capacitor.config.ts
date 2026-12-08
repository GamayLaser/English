import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.gamay.english",
  appName: "Cadence",
  webDir: "dist/client",
  server: {
    androidScheme: "https",
    cleartext: true,
    allowNavigation: ["*"],
  },
};

export default config;
