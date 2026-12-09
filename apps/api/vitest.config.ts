import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globalSetup: ["./test/global-setup.ts"],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
    env: {
      NODE_ENV: "test",
      API_PUBLIC_URL: "http://api.test",
      WEB_PUBLIC_URL: "http://web.test",
      CORS_ORIGINS: "http://web.test",
      JWT_SECRET: "test-secret-test-secret-test-secret",
      ENCRYPTION_KEY: "a".repeat(64),
      ENABLE_SANDBOX_PLATFORM: "true",
      META_APP_SECRET: "test-meta-app-secret",
      META_WEBHOOK_VERIFY_TOKEN: "test-verify-token",
    },
  },
});
