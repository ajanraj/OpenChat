import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import { devtools } from "@tanstack/devtools-vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact, { reactCompilerPreset } from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite";
import oxlintPlugin from "vite-plugin-oxlint";
import { VitePWA } from "vite-plugin-pwa";

const config = defineConfig({
  resolve: {
    tsconfigPaths: true,
  },
  plugins: [
    devtools(),
    oxlintPlugin(),
    nitro({
      compatibilityDate: "2025-12-24",
      vercel: {
        functions: {
          maxDuration: 300,
        },
      },
    }),
    tailwindcss(),
    tanstackStart(),
    viteReact(),
    babel({
      // https://react.dev/learn/react-compiler
      presets: [reactCompilerPreset()],
    }),
    VitePWA({
      outDir: ".output/public",
      registerType: "autoUpdate",
      includeAssets: ["favicon.ico", "apple-icon.png"],
      manifest: false,
      devOptions: {
        enabled: true,
        suppressWarnings: true,
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,ico,png,svg,woff2}"],
        // Load the sandbox only when the first interactive answer is in view.
        globIgnores: ["**/node_modules/**/*", "**/answer.worker-*.js"],
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
        navigateFallback: null,
        runtimeCaching: [
          {
            urlPattern: ({ request, sameOrigin, url }) =>
              sameOrigin &&
              request.destination === "worker" &&
              /^\/assets\/answer\.worker-[\w-]+\.js$/u.test(url.pathname),
            handler: "CacheFirst",
            options: {
              cacheName: "interactive-answer-workers",
              expiration: { maxEntries: 2 },
            },
          },
          {
            urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/iu,
            handler: "CacheFirst",
            options: {
              cacheName: "google-fonts-stylesheets",
              expiration: {
                maxEntries: 10,
                maxAgeSeconds: 60 * 60 * 24 * 365,
              },
            },
          },
          {
            urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/iu,
            handler: "CacheFirst",
            options: {
              cacheName: "google-fonts-webfonts",
              expiration: {
                maxEntries: 20,
                maxAgeSeconds: 60 * 60 * 24 * 365,
              },
            },
          },
        ],
      },
    }),
  ],
  // Fix for packages with ESM directory imports during SSR
  ssr: {
    noExternal: [/@phosphor-icons\/.*/u, /@ridemountainpig\/.*/u],
  },
  // Pre-bundle icon packages for faster dev server startup
  optimizeDeps: {
    include: [
      "@phosphor-icons/react",
      "lucide-react",
      "@ridemountainpig/svgl-react",
      "swr",
      "@pierre/words/react",
      "@pierre/words/highlights",
      "@pierre/words/mermaid",
      "pele",
    ],
  },
});

export default config;
