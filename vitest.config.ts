import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // `@pascal-app/*` ship ESM with extensionless relative imports, which Node's
    // resolver rejects. Inlining routes them through Vite's resolver instead,
    // the same way the editor host bundles them.
    server: { deps: { inline: [/@pascal-app\//] } },
  },
})
