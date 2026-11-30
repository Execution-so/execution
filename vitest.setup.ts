// Server/shared test environment defaults — runs before each test file's module
// graph is imported (registered as test.setupFiles in vitest.config.ts).
//
// `server/lib/auth.ts` throws AT IMPORT if JWT_SECRET is unset (a boot guard).
// Any test whose import graph transitively reaches lib/auth (e.g. routes that
// import middleware/auth -> lib/auth, even when middleware/auth itself is
// mocked) crashes at collection in environments that don't export JWT_SECRET —
// notably CI and clean local shells. ESM hoists imports above in-file
// statements, so this can't be fixed with a top-of-file assignment in the test;
// it must happen before the graph loads. A setupFile is exactly that hook.
//
// Provide a deterministic, non-production default. Real values (if the shell or
// CI exports one) are preserved — we only fill the gap.
if (!process.env.JWT_SECRET) {
  process.env.JWT_SECRET = "test-jwt-secret-not-for-production";
}

// Same problem, same fix, for the AI provider seam (server/lib/ai/provider.ts,
// Pivot Phase 1 T1). getModelClient() throws when no Anthropic key is present -
// a runtime guard, not a test concern. Callers swept onto the factory (T2-T4)
// are unit-tested by mocking "@anthropic-ai/sdk" itself; without a key in
// scope the guard throws before the mock is ever reached. Fill the gap only
// when neither key is set - real values (shell/CI) are preserved.
//
// Live-eval suites (RUN_*_EVAL) get their real key from .env via dotenv, which
// will NOT override an already-set var. Never fill the gap for those runs.
const liveEval =
  process.env.RUN_RESOLVER_EVAL === "1" ||
  process.env.RUN_VERIFIER_EVAL === "1" ||
  process.env.RUN_PROVIDER_SMOKE === "1" ||
  process.env.RUN_STRATEGY_EVAL === "1" ||
  process.env.RUN_TOOLSEL_EVAL === "1" ||
  process.env.RUN_TASK_TOOL_EVAL === "1" ||
  process.env.RUN_MEMORY_EVAL === "1" ||
  process.env.RUN_NIGHTLY_EVAL === "1";
if (!liveEval && !process.env.MY_ANTHROPIC_KEY && !process.env.ANTHROPIC_API_KEY) {
  process.env.MY_ANTHROPIC_KEY = "test-anthropic-key-not-for-production";
}
