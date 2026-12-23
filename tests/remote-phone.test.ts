import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RemoteControlServer } from "../src/main/services/remote-control-server";
import { createPhoneBackend, withoutLocalPaths, type PhoneBackend } from "../src/main/services/remote-phone";
import { RememberedPhonesFile } from "../src/main/services/remote-sessions";
import { RenderCommandState } from "../src/main/services/render-command-state";

const CLIP = "a".repeat(64);
let folder: string;
const running: RemoteControlServer[] = [];

beforeEach(async () => {
  folder = await mkdtemp(path.join(tmpdir(), "remote-phone-"));
  await writeFile(path.join(folder, "video.mp4"), "0123456789");
});
afterEach(async () => {
  await Promise.all(running.splice(0).map((server) => server.stop()));
  await rm(folder, { recursive: true, force: true });
});

function serverWith(phone: Partial<PhoneBackend> = {}) {
  const server = new RemoteControlServer(
    new RenderCommandState("P"),
    () => ["127.0.0.1"],
    new RememberedPhonesFile(path.join(folder, "phones.json")),
  );
  const run = vi.fn(async (): Promise<unknown> => ({ name: "影片" }));
  server.setPhoneBackend({ run, picture: async () => path.join(folder, "video.mp4"), ...phone });
  running.push(server);
  return { server, run };
}

async function pair(server: RemoteControlServer) {
  const status = await server.start();
  const link = new URL(status.pairingUrl!);
  const response = await fetch(`${link.origin}/api/pair`, {
    method: "POST",
    headers: { Origin: link.origin },
    body: JSON.stringify({ token: decodeURIComponent(link.hash.slice("#pair=".length)) }),
  });
  const cookieHeader = response.headers.get("set-cookie")!;
  const body = (await response.json()) as { csrfToken: string; remembered: boolean };
  const cookie = cookieHeader.split(";")[0];
  return {
    origin: link.origin,
    cookieHeader,
    remembered: body.remembered,
    cookie,
    headers: { Origin: link.origin, Cookie: cookie, "X-Scenery-CSRF": body.csrfToken },
  };
}

const command = (origin: string, headers: Record<string, string>, name: string, args: unknown = {}) =>
  fetch(`${origin}/api/run`, { method: "POST", headers, body: JSON.stringify({ command: name, args }) });

describe("editing from the phone", () => {
  it("runs catalog commands for a paired phone only, without folder names in the answer", async () => {
    const { server, run } = serverWith();
    const phone = await pair(server);
    run.mockResolvedValue({ filePath: "C:\\Users\\me\\a.swproj", clips: [{ problem: "找不到 C:\\Media\\a.mp4" }] });
    const answer = await command(phone.origin, phone.headers, "clip_trim", { clipId: CLIP, inMs: 0, outMs: 5 });
    expect(await answer.json()).toEqual({ result: { clips: [{ problem: "找不到 [本機路徑已隱藏]" }] } });
    expect(run).toHaveBeenCalledWith("clip_trim", { clipId: CLIP, inMs: 0, outMs: 5 });

    run.mockClear();
    expect((await command(phone.origin, { Origin: phone.origin }, "project_get")).status).toBe(401);
    // The cookie alone is not enough to change anything.
    expect((await command(phone.origin, { Origin: phone.origin, Cookie: phone.cookie }, "undo")).status).toBe(401);
    expect((await command(phone.origin, phone.headers, 5 as never)).status).toBe(400);
    expect(run).not.toHaveBeenCalled();
  });

  it("streams pictures in parts, says when one is still being made, and refuses other sites", async () => {
    let ready = true;
    const { server } = serverWith({
      picture: async () => (ready ? path.join(folder, "video.mp4") : undefined),
    });
    const phone = await pair(server);
    const url = `${phone.origin}/media/${CLIP}/video`;
    const part = await fetch(url, { headers: { Cookie: phone.cookie, Range: "bytes=2-4" } });
    expect(part.status).toBe(206);
    expect(part.headers.get("content-range")).toBe("bytes 2-4/10");
    expect(await part.text()).toBe("234");
    expect((await fetch(url, { method: "HEAD", headers: { Cookie: phone.cookie } })).status).toBe(200);
    ready = false;
    expect((await fetch(url, { method: "HEAD", headers: { Cookie: phone.cookie } })).status).toBe(202);
    expect((await fetch(url)).status).toBe(401);
    const embedded = await fetch(url, { headers: { Cookie: phone.cookie, "Sec-Fetch-Site": "cross-site" } });
    expect(embedded.status).toBe(401);
    expect((await fetch(`${phone.origin}/media/..%2F..%2Fsecret/video`, { headers: phone.headers })).status).toBe(404);
  });

  it("tells the phone when the project changed on the computer", async () => {
    const { server } = serverWith();
    const phone = await pair(server);
    const abort = new AbortController();
    const events = await fetch(`${phone.origin}/api/events`, { headers: phone.headers, signal: abort.signal });
    const reader = events.body!.pipeThrough(new TextDecoderStream()).getReader();
    await reader.read();
    server.projectChanged("v2");
    expect((await reader.read()).value).toBe('event: project\ndata:{"updatedAt":"v2"}\n\n');
    abort.abort();
  });
});

describe("remembered phones", () => {
  it("signs a phone out when the app stops unless the user chose to remember phones", async () => {
    const { server } = serverWith();
    const phone = await pair(server);
    expect(phone.remembered).toBe(false);
    await server.stop();
    await expect(readFile(path.join(folder, "phones.json"))).rejects.toThrow();
  });

  it("keeps a phone signed in after a restart, saves only hashes, and forgets it when turned off", async () => {
    const first = serverWith().server;
    await first.setRemember(true);
    const phone = await pair(first);
    expect(phone).toMatchObject({ remembered: true });
    expect(phone.cookieHeader).toContain("Max-Age=2592000");
    const saved = await readFile(path.join(folder, "phones.json"), "utf8");
    expect(saved).not.toContain(phone.cookie.split("=")[1]);
    expect(saved).not.toContain(phone.headers["X-Scenery-CSRF"]);
    await first.stop();

    const { server: second, run } = serverWith();
    await second.setRemember(true);
    const { port } = await second.start();
    const origin = `http://127.0.0.1:${port}`;
    expect((await command(origin, { ...phone.headers, Origin: origin }, "project_get")).status).toBe(200);
    expect(run).toHaveBeenCalledTimes(1);

    const status = await second.setRemember(false);
    expect(status).toMatchObject({ enabled: true, remember: false });
    const after = `http://127.0.0.1:${status.port}`;
    expect((await command(after, { ...phone.headers, Origin: after }, "project_get")).status).toBe(401);
    await expect(readFile(path.join(folder, "phones.json"))).rejects.toThrow();
  });

  it("starts on another port when the usual one is taken", async () => {
    const [first, second] = [serverWith().server, serverWith().server];
    await first.setRemember(true);
    await second.setRemember(true);
    const [one, two] = [await first.start(), await second.start()];
    expect(two.enabled).toBe(true);
    expect(two.port).not.toBe(one.port);
  });

  it("follows the computer to another network and keeps the phone signed in", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      let addresses = ["127.0.0.1"];
      const server = new RemoteControlServer(new RenderCommandState("P"), () => addresses);
      server.setPhoneBackend({ run: async () => "ok", picture: async () => undefined });
      running.push(server);
      const phone = await pair(server);
      addresses = ["127.0.0.1", "127.0.0.2"];
      await vi.advanceTimersByTimeAsync(30_000);
      await vi.waitFor(() => expect(server.status().addresses).toEqual(addresses));
      expect((await command(phone.origin, phone.headers, "project_get")).status).toBe(200);
    } finally {
      vi.useRealTimers();
    }
  });
});

it("starts by itself once the network is ready, unless it was turned off", async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  let addresses = ["192.0.2.1"]; // Reserved for documentation: no computer can listen there.
  const server = new RemoteControlServer(new RenderCommandState("P"), () => addresses);
  running.push(server);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await server.startInBackground();
    expect(server.status().enabled).toBe(false);
    addresses = ["127.0.0.1"];
    vi.advanceTimersByTime(30_000);
  } finally {
    vi.useRealTimers();
  }
  await vi.waitFor(() => expect(server.status().enabled).toBe(true));

  await server.stop();
  addresses = ["192.0.2.1"];
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await server.startInBackground();
    await server.stop();
    addresses = ["127.0.0.1"];
    vi.advanceTimersByTime(60_000);
  } finally {
    vi.useRealTimers();
  }
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(server.status().enabled).toBe(false);
});

describe("createPhoneBackend", () => {
  it("gives up a preview copy shortly after the phone went to another clip, without holding up thumbnails", async () => {
    vi.useFakeTimers();
    try {
      const make = vi.fn(() => new Promise<void>(() => undefined));
      const cancel = vi.fn();
      const backend = createPhoneBackend({
        run: async () => undefined,
        find: async () => Promise.reject(new Error("沒有")),
        make,
        cancel,
      });
      const left = new AbortController();
      const film = backend.picture("a", "VIDEO_PROXY", left.signal);
      await vi.advanceTimersByTimeAsync(0);
      expect(await backend.picture("b", "VIDEO_PROXY")).toBeUndefined();
      void backend.picture("c", "THUMBNAIL");
      await vi.advanceTimersByTimeAsync(0);
      expect(make.mock.calls).toEqual([
        ["a", "VIDEO_PROXY"],
        ["c", "THUMBNAIL"],
      ]);

      left.abort();
      expect(await film).toBeUndefined();
      await vi.advanceTimersByTimeAsync(3_000);
      // Asking again keeps it going; the second time nobody asks.
      const back = new AbortController();
      const again = backend.picture("a", "VIDEO_PROXY", back.signal);
      await vi.advanceTimersByTimeAsync(6_000);
      expect(cancel).not.toHaveBeenCalled();
      back.abort();
      await again;
      await vi.advanceTimersByTimeAsync(6_000);
      expect(cancel).toHaveBeenCalledExactlyOnceWith("a", "VIDEO_PROXY");
      void backend.picture("b", "VIDEO_PROXY");
      await vi.advanceTimersByTimeAsync(0);
      expect(make).toHaveBeenLastCalledWith("b", "VIDEO_PROXY");
    } finally {
      vi.useRealTimers();
    }
  });

  it("makes a missing picture once and at most two at a time", async () => {
    const made = new Set<string>();
    const finish: (() => void)[] = [];
    const make = vi.fn(
      (clipId: string) =>
        new Promise<void>((resolve) =>
          finish.push(() => {
            made.add(clipId);
            resolve();
          }),
        ),
    );
    const backend = createPhoneBackend({
      run: async () => undefined,
      find: async (clipId) => {
        if (!made.has(clipId)) throw new Error("沒有");
        return `/cache/${clipId}`;
      },
      make,
      cancel: () => undefined,
    });
    const first = backend.picture("a", "THUMBNAIL");
    const again = backend.picture("a", "THUMBNAIL");
    const other = backend.picture("b", "THUMBNAIL");
    await vi.waitFor(() => expect(make).toHaveBeenCalledTimes(2));
    expect(await backend.picture("c", "THUMBNAIL")).toBeUndefined();
    finish.forEach((done) => done());
    expect(await Promise.all([first, again, other])).toEqual(["/cache/a", "/cache/a", "/cache/b"]);
    expect(make).toHaveBeenCalledTimes(2);
  });
});

it("withoutLocalPaths keeps everything except places on the computer", () => {
  expect(withoutLocalPaths({ a: 1, b: null, outputPath: "D:\\x.mp4", c: ["正常", "D:\\x\\y.mp4"] })).toEqual({
    a: 1,
    b: null,
    c: ["正常", "[本機路徑已隱藏]"],
  });
});
