// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { REMOTE_HTML, REMOTE_JS } from "../src/main/services/remote-control-ui";
import { REMOTE_EDIT_JS } from "../src/main/services/remote-edit-ui";

const video = (clipId: string, overrides = {}) => ({
  clipId,
  fileName: `${clipId}.mp4`,
  kind: "VIDEO",
  sourceDurationMs: 10_000,
  inMs: 1_000,
  outMs: 6_000,
  cutRanges: [],
  volumeSegments: [],
  ...overrides,
});
const project = (version: string, clips: unknown[]) => ({
  version,
  updatedAt: version,
  outputDurationMs: 12_000,
  clips,
  pendingClips: [{ clipId: "p", fileName: "p.mp4" }],
  music: [{ trackId: "m", fileName: "song.mp3", volumePercent: 35 }],
  canUndo: true,
  canRedo: false,
});

let push: (packet: string) => void;
let runs: { command: string; args: Record<string, unknown> }[];
let answer: (command: string) => unknown;

beforeEach(async () => {
  document.body.innerHTML = new DOMParser().parseFromString(REMOTE_HTML, "text/html").body.innerHTML;
  sessionStorage.setItem("scenery-csrf", "csrf");
  HTMLMediaElement.prototype.load = vi.fn();
  HTMLMediaElement.prototype.pause = vi.fn();
  Element.prototype.scrollIntoView = vi.fn();
  runs = [];
  answer = () => project("v1", [video("a"), video("b")]);
  const stream = new ReadableStream<Uint8Array>({
    start: (controller) => {
      push = (packet) => controller.enqueue(new TextEncoder().encode(packet));
    },
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, options: RequestInit = {}) => {
      if (path === "/api/events") return new Response(stream);
      if (path.startsWith("/media/")) return new Response(null, { status: 200 });
      if (path === "/api/run") {
        const request = JSON.parse(options.body as string) as (typeof runs)[number];
        runs.push(request);
        try {
          return Response.json({ result: answer(request.command) });
        } catch (error) {
          return Response.json({ error: (error as Error).message }, { status: 400 });
        }
      }
      return Response.json({ render: { revision: 1, jobGeneration: 1, state: "IDLE", projectName: "P" } });
    }),
  );
  // The scripts exactly as they are served.
  new Function(REMOTE_JS)();
  new Function(REMOTE_EDIT_JS)();
  await vi.waitFor(() => expect(clips()).toEqual(["a.mp4", "b.mp4"]));
});
afterEach(async () => {
  // Let the last answer be drawn before the page goes away.
  await new Promise((resolve) => setTimeout(resolve, 50));
  vi.unstubAllGlobals();
  sessionStorage.clear();
  document.body.innerHTML = "";
});

const clips = () =>
  [...document.querySelectorAll("#strip button")].map((item) => item.getAttribute("aria-label")!.split(" ")[3]);
const button = (name: string) => document.querySelector<HTMLButtonElement>(`[data-edit="${name}"]`)!;
const note = () => document.getElementById("editNote")!.textContent;
const last = () => runs.at(-1);

describe("phone editing page", () => {
  it("cuts, splits and moves the selected clip, always against the version on screen", async () => {
    const player = document.getElementById("video") as HTMLVideoElement;
    await vi.waitFor(() => expect(player.hidden).toBe(false));
    expect(player.src).toContain("/media/a/video");
    player.currentTime = 2.5;
    answer = () => project("v2", [video("a", { inMs: 2_500 }), video("b")]);
    button("in").click();
    expect(last()).toEqual({
      command: "clip_trim",
      args: { clipId: "a", inMs: 2_500, outMs: 6_000, expectedVersion: "v1" },
    });
    // Nothing else can be pressed until the computer has answered.
    expect(button("split").disabled).toBe(true);
    await vi.waitFor(() => expect(button("split").disabled).toBe(false));
    expect(document.getElementById("clipTime")!.textContent).toBe("0:02.5 – 0:06.0");

    player.currentTime = 4;
    answer = () => ({ addedClipId: "a2", project: project("v3", [video("a"), video("a2"), video("b")]) });
    button("split").click();
    expect(last()).toMatchObject({ command: "clip_split", args: { atMs: 4_000, expectedVersion: "v2" } });
    await vi.waitFor(() => expect(document.querySelector("#strip .is-selected")).toHaveProperty("dataset.id", "a2"));
    button("later").click();
    expect(last()).toMatchObject({ command: "clip_move", args: { clipId: "a2", toIndex: 2 } });
  });

  it("shows the newest film when the computer changed it, and says so when an edit was too late", async () => {
    answer = () => project("v2", [video("b")]);
    push('event: project\ndata:{"updatedAt":"v2"}\n\n');
    await vi.waitFor(() => expect(clips()).toEqual(["b.mp4"]));
    answer = (command) => {
      if (command === "clip_remove") throw new Error("專案剛才在別處已經改過");
      return project("v3", [video("b"), video("c")]);
    };
    button("remove").click();
    await vi.waitFor(() => expect(note()).toContain("已經改過"));
    await vi.waitFor(() => expect(clips()).toEqual(["b.mp4", "c.mp4"]));
  });

  it("reorders by holding a picture and dragging it, and only scrolls without the hold", async () => {
    const items = [...document.querySelectorAll<HTMLElement>("#strip li")];
    items.forEach((item, index) => {
      item.getBoundingClientRect = () => ({ left: index * 120, width: 112 }) as DOMRect;
    });
    const strip = document.getElementById("strip")!;
    strip.getBoundingClientRect = () => ({ left: -100, right: 1_000 }) as DOMRect;
    const pointer = (type: string, target: EventTarget, clientX: number) =>
      target.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX, button: 0 }));
    const before = runs.length;
    pointer("pointerdown", items[0], 50);
    pointer("pointermove", window, 220);
    await new Promise((resolve) => setTimeout(resolve, 350));
    pointer("pointerup", window, 220);
    expect(runs).toHaveLength(before);

    pointer("pointerdown", items[0], 50);
    await new Promise((resolve) => setTimeout(resolve, 350));
    pointer("pointermove", window, 220);
    pointer("pointerup", window, 220);
    expect(last()).toMatchObject({ command: "clip_move", args: { clipId: "a", toIndex: 1 } });
  });

  it("asks before starting the output and shows the warnings first", async () => {
    const dialog = document.getElementById("startDialog") as HTMLDialogElement;
    dialog.showModal = vi.fn();
    dialog.close = vi.fn();
    const start = document.getElementById("openStart") as HTMLButtonElement;
    await vi.waitFor(() => expect(start.disabled).toBe(false));
    (document.getElementById("resolution") as HTMLSelectElement).value = "4K";
    answer = () => ({ canRender: true, warnings: ["空間偏少"], durationMs: 1, estimatedBytes: 1, freeBytes: 1 });
    start.click();
    await vi.waitFor(() => expect(dialog.showModal).toHaveBeenCalled());
    expect(last()).toEqual({ command: "render_check", args: { resolution: "4K" } });
    expect(document.getElementById("checkWarnings")!.textContent).toContain("空間偏少");
    document.getElementById("confirmStart")!.click();
    expect(last()).toEqual({ command: "render_start", args: { resolution: "4K", acceptWarnings: true } });
  });
});
