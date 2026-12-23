import { expect, it } from "vitest";
import { SharedJobs } from "../src/main/ipc/shared-jobs";

const pending = (signal: AbortSignal) =>
  new Promise<string>((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("aborted"))));

it("runs the same preview once and stops it only when nobody wants it any more", async () => {
  const jobs = new SharedJobs();
  let starts = 0;
  const start = (signal: AbortSignal) => {
    starts += 1;
    return pending(signal);
  };
  const card = jobs.run("a:THUMBNAIL", start);
  const timeline = jobs.run("a:THUMBNAIL", start);
  expect(starts).toBe(1);
  jobs.cancel("a:THUMBNAIL");
  expect(jobs.size).toBe(1);
  jobs.cancel("a:THUMBNAIL");
  await expect(card).rejects.toThrow("aborted");
  await expect(timeline).rejects.toThrow("aborted");
  const again = jobs.run("a:THUMBNAIL", async () => "done");
  await expect(again).resolves.toBe("done");
  expect(jobs.size).toBe(0);
  jobs.cancel("a:THUMBNAIL");
});
