import { describe, expect, it } from "vitest";
// @ts-expect-error plain build script without type declarations
import { reviewAudit } from "../scripts/audit.mjs";

const plist = {
  name: "plist",
  severity: "high",
  range: "<5.0.1",
  title: "recursion",
  url: "https://github.com/advisories/GHSA-rwwr-mcmf-whxp",
};
const other = {
  ...plist,
  name: "other",
  severity: "critical",
  url: "https://github.com/advisories/GHSA-fake-fake-fake",
};
const report = (...via: unknown[]) => ({
  vulnerabilities: { plist: { via }, "@electron/packager": { via: ["plist"] } },
  metadata: { vulnerabilities: { high: 2, critical: 0 } },
});

describe("dependency audit", () => {
  it("accepts only the reviewed advisory, and only until its date", () => {
    expect(reviewAudit(report(plist), "2027-03-31")).toEqual({ blocking: [], accepted: [plist] });
    expect(reviewAudit(report(plist), "2027-04-01").blocking).toEqual([plist]);
    expect(reviewAudit(report(plist, other), "2027-01-01").blocking).toEqual([other]);
    expect(reviewAudit(report({ ...other, severity: "moderate" }, plist), "2027-01-01").blocking).toEqual([]);
  });

  it("fails instead of passing when the report cannot be used", () => {
    expect(() => reviewAudit({ error: { code: "ENOTFOUND" } })).toThrow(/沒有回傳/);
    expect(() => reviewAudit(report())).toThrow(/沒有列出公告/);
  });
});
