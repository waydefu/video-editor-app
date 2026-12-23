import { execSync } from "node:child_process";
import { pathToFileURL } from "node:url";

/**
 * Same rule as `npm audit --audit-level=high`, minus advisories that were looked at and have no usable fix yet.
 * Every exception names one advisory and ends on a date, so it has to be looked at again.
 */
export const EXCEPTIONS = [
  {
    // plist 3.x through @electron/packager. Build tool only, never shipped; packager reads plists only for macOS.
    // Every patched plist (>=5.0.1) dropped the default export that packager and osx-sign import.
    url: "https://github.com/advisories/GHSA-rwwr-mcmf-whxp",
    until: "2027-03-31",
  },
];

/** Splits the high and critical advisories of an `npm audit --json` report. Throws when it is not a usable report. */
export function reviewAudit(report, today = new Date().toISOString().slice(0, 10), exceptions = EXCEPTIONS) {
  if (!report?.vulnerabilities || !report.metadata?.vulnerabilities)
    throw new Error(`npm audit 沒有回傳可用的報告：${JSON.stringify(report?.error ?? report)}`);
  const advisories = new Map();
  for (const { via } of Object.values(report.vulnerabilities))
    for (const item of via)
      if (typeof item === "object" && ["high", "critical"].includes(item.severity)) advisories.set(item.url, item);
  const { high, critical } = report.metadata.vulnerabilities;
  if (high + critical > 0 && !advisories.size) throw new Error("npm audit 回報了高風險漏洞，但沒有列出公告。");
  const excepted = (item) => exceptions.some(({ url, until }) => url === item.url && today <= until);
  const found = [...advisories.values()];
  return { blocking: found.filter((item) => !excepted(item)), accepted: found.filter(excepted) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let output;
  try {
    output = execSync("npm audit --json", { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  } catch (error) {
    output = error.stdout; // npm exits with 1 when it finds anything; the report is still on stdout.
  }
  const { blocking, accepted } = reviewAudit(JSON.parse(output));
  for (const item of accepted) console.log(`已知例外：${item.name} ${item.range} ${item.url}`);
  for (const item of blocking) console.error(`${item.severity}：${item.name} ${item.range} ${item.title} ${item.url}`);
  if (blocking.length) process.exitCode = 1;
  else console.log("沒有其他高風險或重大漏洞。");
}
