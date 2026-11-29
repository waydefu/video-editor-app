// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { REMOTE_HTML, REMOTE_JS } from "../src/main/services/remote-control-ui";

const snapshot = (revision: number, jobGeneration: number, state = "RUNNING") => ({
  revision,
  jobGeneration,
  projectName: "Project " + jobGeneration,
  state,
  prepared: false,
  progressPercent: revision,
});

async function setup() {
  document.body.innerHTML = new DOMParser().parseFromString(REMOTE_HTML, "text/html").body.innerHTML;
  sessionStorage.setItem("scenery-csrf", "csrf");
  let events!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      events = controller;
    },
  });
  let command!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    command = resolve;
  });
  const fetchMock = vi.fn(async (path: string) => {
    if (path === "/api/events") return new Response(stream);
    if (path.startsWith("/api/command/")) return pending;
    return Response.json({ render: snapshot(1, 1) });
  });
  vi.stubGlobal("fetch", fetchMock);
  const dialog = document.getElementById("cancelDialog") as HTMLDialogElement;
  dialog.showModal = vi.fn(() => {
    dialog.open = true;
  });
  dialog.close = vi.fn(() => {
    dialog.open = false;
    dialog.dispatchEvent(new Event("close"));
  });
  // Execute the actual served browser code, not a duplicate implementation.
  new Function(REMOTE_JS)();
  const button = (name: string) => document.querySelector<HTMLButtonElement>('[data-command="' + name + '"]')!;
  await vi.waitFor(() => expect(button("pause").disabled).toBe(false));
  return {
    button,
    command,
    fetchMock,
    push: (value: ReturnType<typeof snapshot>) =>
      events.enqueue(new TextEncoder().encode("data:" + JSON.stringify(value) + "\n\n")),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  sessionStorage.clear();
  document.body.innerHTML = "";
});

describe("remote browser job and revision coherence", () => {
  it("does not roll back a newer SSE snapshot when a delayed command response arrives", async () => {
    const { button, command, fetchMock, push } = await setup();
    button("pause").click();
    const body = JSON.parse(
      (fetchMock.mock.calls.find(([path]) => path === "/api/command/pause") as unknown as [string, RequestInit])[1]
        .body as string,
    );
    expect(body).toMatchObject({ expectedJobGeneration: 1 });
    push(snapshot(3, 2));
    await vi.waitFor(() => expect(document.getElementById("project")!.textContent).toBe("Project 2"));
    command(Response.json({ render: snapshot(2, 1, "PAUSED") }));
    await vi.waitFor(() => expect(button("pause").disabled).toBe(false));
    expect(document.getElementById("project")!.textContent).toBe("Project 2");
    expect(button("resume").hidden).toBe(true);
  });

  it("does not expose a late cancel confirmation for a replaced job", async () => {
    const { button, command, push } = await setup();
    const dialog = document.getElementById("cancelDialog") as HTMLDialogElement;
    const showModal = dialog.showModal;
    button("cancel").click();
    push(snapshot(3, 2));
    await vi.waitFor(() => expect(document.getElementById("project")!.textContent).toBe("Project 2"));
    command(Response.json({ cancelNonce: "old-job-nonce" }));
    await vi.waitFor(() => expect(button("pause").disabled).toBe(false));
    expect(showModal).not.toHaveBeenCalled();
    expect(dialog.open).toBe(false);
  });
});
