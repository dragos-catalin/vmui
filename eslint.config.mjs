// Minimal flat config — keeps `pnpm lint` working without extra deps.
// Add `eslint-plugin-next` rules later if you want stricter checks.
const config = [
  {
    ignores: [
      ".next/**",
      "node_modules/**",
      "drizzle/**",
      "vmui.db*",
      "next-env.d.ts",
      "scripts/**",
      ".copilot-tmp/**",
      "**/dist/**",
      "**/src-tauri/target/**",
      // Rust lets a build use a suffixed target dir (CARGO_TARGET_DIR=target-p9, and the macOS
      // cross-builds do exactly that). Those hold tauri-codegen bundles whose JS carries a BOM,
      // which ESLint reports as "Parsing error: Unexpected character '\uFEFF'" — a red `pnpm lint`
      // for anyone who has built the desktop app, with nothing wrong in any source file.
      "**/src-tauri/target-*/**",
    ],
  },
  {
    files: ["**/*.{js,mjs}"],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "module",
    },
    rules: {
      "no-unused-vars": ["warn", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "no-undef": "off",
      "no-empty": ["warn", { allowEmptyCatch: true }],
    },
  },
];

export default config;
