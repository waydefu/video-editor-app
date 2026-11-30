/**
 * Development/QA environment hooks (`VITE_DEV_SERVER_URL`, `APP_*`) must not be a way to redirect or reconfigure a
 * shipped build: the dev origin receives the privileged preload bridge, and several hooks change the profile folder
 * or skip close confirmation. Unpackaged builds honour everything; packaged builds honour only the narrow trio the
 * packaged smoke test (`scripts/smoke-packaged.mjs`) needs, and only together.
 */
export interface RuntimeEnv {
  devServerUrl?: string;
  smoke: boolean;
  smokeMarkerPath?: string;
  screenshotPath?: string;
  subtitleUiQa: boolean;
  subtitleReviewQa: boolean;
  aiDiagnostic: boolean;
  testUserDataPath?: string;
}

/** Accepts only a loopback http origin with an explicit port, e.g. `http://127.0.0.1:5173/`. */
export function parseDevServerUrl(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" || (url.hostname !== "127.0.0.1" && url.hostname !== "localhost")) return undefined;
    if (!url.port || url.username || url.password) return undefined;
    const port = Number(url.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}

export function resolveRuntimeEnv(env: NodeJS.ProcessEnv, isPackaged: boolean): RuntimeEnv {
  const text = (value: string | undefined) => (value && value.length > 0 ? value : undefined);
  if (isPackaged) {
    // The packaged smoke test sets APP_SMOKE_TEST, APP_SMOKE_MARKER_PATH and APP_TEST_USER_DATA_PATH. The isolated
    // profile is honoured only as part of that smoke run so the variable cannot silently redirect a real user's data.
    const smoke = env.APP_SMOKE_TEST === "1";
    return {
      smoke,
      smokeMarkerPath: smoke ? text(env.APP_SMOKE_MARKER_PATH) : undefined,
      testUserDataPath: smoke ? text(env.APP_TEST_USER_DATA_PATH) : undefined,
      subtitleUiQa: false,
      subtitleReviewQa: false,
      aiDiagnostic: false,
    };
  }
  return {
    devServerUrl: parseDevServerUrl(env.VITE_DEV_SERVER_URL),
    smoke: env.APP_SMOKE_TEST === "1",
    smokeMarkerPath: text(env.APP_SMOKE_MARKER_PATH),
    screenshotPath: text(env.APP_SCREENSHOT_PATH),
    subtitleUiQa: env.APP_SUBTITLE_UI_QA === "1",
    subtitleReviewQa: Boolean(env.APP_SUBTITLE_REVIEW_QA),
    aiDiagnostic: env.APP_AI_DIAGNOSTIC === "1",
    testUserDataPath: text(env.APP_TEST_USER_DATA_PATH),
  };
}
