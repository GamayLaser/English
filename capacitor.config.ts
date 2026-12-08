import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.gamay.english",
  appName: "每日英语",
  webDir: "dist/client",
  server: {
    androidScheme: "https",
    cleartext: true,
    allowNavigation: ["*"],
  },
};

export default config;
