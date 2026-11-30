/** Loopback sources Vite's HMR needs. Added to the page only while the dev server is serving it. */
export const DEV_CONNECT_SOURCES = "http://127.0.0.1:5173 ws://127.0.0.1:5173";

export function injectDevCsp(html: string): string {
  return html.replace("connect-src 'self'", `connect-src 'self' ${DEV_CONNECT_SOURCES}`);
}
