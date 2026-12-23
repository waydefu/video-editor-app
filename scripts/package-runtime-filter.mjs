// electron-packager evaluates these against slash-normalized paths relative to appRoot.
// The application runtime is compiled into these directories; licensed resources and the
// public update trust anchor are copied separately after packaging. Never copy arbitrary
// root files, including developer-local OAuth credentials, dotenv files or private keys.
export const runtimePackageIgnore = [
  // Native libraries cannot be loaded from app.asar; package-win.mjs copies them beside it.
  /^\/node_modules\/sherpa-onnx-[^/]+(?:\/|$)/,
  /^\/(?!package\.json$|(?:dist|dist-electron|node_modules)(?:\/|$)).+/,
  /^\/(?:dist|dist-electron)\/(?:.*\/)?(?:\.env(?:\.[^/]*)?|[^/]+\.(?:pem|key|pfx|p12))$/i,
];
