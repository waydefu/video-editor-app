/** Report-only architecture rules (issue #61). Severity "warn" everywhere: nothing here fails CI. */
module.exports = {
  forbidden: [
    {
      name: "no-circular",
      severity: "warn",
      comment: "Circular dependencies make load order and tests fragile.",
      from: {},
      to: { circular: true },
    },
    {
      name: "renderer-not-import-main",
      severity: "warn",
      comment: "src/renderer runs in the browser context and must only reach main through the preload API.",
      from: { path: "^src/renderer" },
      to: { path: "^src/main" },
    },
    {
      name: "main-not-import-renderer",
      severity: "warn",
      comment: "src/main must not depend on UI code.",
      from: { path: "^src/main" },
      to: { path: "^src/renderer" },
    },
    {
      name: "shared-not-import-main-or-renderer",
      severity: "warn",
      comment: "src/shared is the neutral layer used by both sides.",
      from: { path: "^src/shared" },
      to: { path: "^src/(main|renderer)" },
    },
    {
      name: "not-to-test",
      severity: "warn",
      comment: "Production code must not import tests.",
      from: { path: "^src" },
      to: { path: "^tests" },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    parser: "swc",
    tsPreCompilationDeps: true,
    tsConfig: { fileName: "tsconfig.renderer.json" },
    exclude: { path: "(^|/)(dist|dist-electron|node_modules)(/|$)" },
  },
};
