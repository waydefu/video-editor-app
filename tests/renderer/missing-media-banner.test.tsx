// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { MissingMediaBanner } from "../../src/renderer/app/MissingMediaBanner";
import { soundsChanged } from "../../src/renderer/film/sound-urls";
import type { ProjectManifest } from "../../src/shared/domain";

afterEach(cleanup);

const project = { id: "p", sources: [], bgmTracks: [] } as unknown as ProjectManifest;
const lost = (id: string) => ({ id, type: "SOURCE" as const, fileName: `${id}.mp4`, filePath: `E:\\trip\\${id}.mp4` });

function mount(api: Record<string, unknown>) {
  Object.defineProperty(window, "sourceApp", { configurable: true, value: api });
  const setProject = vi.fn();
  const setNotice = vi.fn();
  render(<MissingMediaBanner project={project} setProject={setProject} setNotice={setNotice} />);
  return { setProject, setNotice };
}

it("lists the lost files, keeps the rest after a partial find and closes once all are back", async () => {
  let missing = [lost("a"), lost("b")];
  const relinkMedia = vi.fn(async (_id?: string) => {
    missing = missing.slice(1);
    return { project, relinkedCount: 1, missing, stoppedEarly: false };
  });
  const { setProject, setNotice } = mount({ listMissingMedia: vi.fn(async () => missing), relinkMedia });
  fireEvent.click(await screen.findByRole("button", { name: "重新連結…" }));
  expect(screen.getByText("E:\\trip\\a.mp4")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "選擇資料夾，一次找回…" }));
  expect(await screen.findByText("已找回 1 個，還有 1 個找不到。")).toBeInTheDocument();
  expect(relinkMedia).toHaveBeenLastCalledWith(undefined);
  fireEvent.click(screen.getByRole("button", { name: "指定這個檔案…" }));
  await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
  expect(relinkMedia).toHaveBeenLastCalledWith("b");
  expect(setProject).toHaveBeenCalledTimes(2);
  expect(setNotice).toHaveBeenCalledWith(expect.stringContaining("已找回全部"));
});

it("checks again when the window gets focus and stays hidden while nothing is missing", async () => {
  const listMissingMedia = vi.fn(async () => [lost("a")]).mockResolvedValueOnce([]);
  mount({ listMissingMedia });
  await waitFor(() => expect(listMissingMedia).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  fireEvent.focus(window);
  expect(await screen.findByRole("alert")).toHaveTextContent("找不到 1 個檔案：a.mp4");
});

it("says what is wrong when only the camera sound is gone", async () => {
  const sound = { id: "photo-sound", type: "SFX" as const, fileName: "camera-shutter-click-14671.mp3", filePath: "" };
  mount({ listMissingMedia: vi.fn(async () => [sound]) });
  expect(await screen.findByRole("alert")).toHaveTextContent("找不到照片的拍照音效檔");
  fireEvent.click(screen.getByRole("button", { name: "選擇音效檔…" }));
  expect(screen.getByText(/pixabay\.com/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "選擇資料夾，一次找回…" })).not.toBeInTheDocument();
});

it("names the camera sound on its own next to lost files, and takes any chosen sound", async () => {
  const sound = { id: "photo-sound", type: "SFX" as const, fileName: "camera-shutter-click-14671.mp3", filePath: "" };
  const relinkMedia = vi.fn(async () => ({ project, relinkedCount: 1, missing: [lost("a")], stoppedEarly: false }));
  mount({ listMissingMedia: vi.fn(async () => [lost("a"), sound]), relinkMedia });
  const [files, camera] = await screen.findAllByRole("alert");
  expect(files).toHaveTextContent("找不到 1 個檔案：a.mp4。");
  expect(camera).toHaveTextContent("照片不會有拍照聲");
  fireEvent.click(within(camera).getByRole("button", { name: "選擇音效檔…" }));
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "選擇音效檔…" }));
  await waitFor(() => expect(relinkMedia).toHaveBeenCalledWith("photo-sound"));
});

it("checks again after a sound was chosen somewhere else", async () => {
  const listMissingMedia = vi.fn(async () => []);
  mount({ listMissingMedia });
  await waitFor(() => expect(listMissingMedia).toHaveBeenCalledTimes(1));
  act(() => soundsChanged());
  await waitFor(() => expect(listMissingMedia).toHaveBeenCalledTimes(2));
});
