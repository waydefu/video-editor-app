import { realpath } from "node:fs/promises";
import path from "node:path";
import { isLocalAbsolutePath } from "../../shared/local-path";

/**
 * The real place of a file the user picked. Windows resolves a mapped drive (`Z:\a.mp3`) to `\\host\share\a.mp3`, and a
 * reopened project never opens such a path, so the drive letter is kept. Files without a drive letter are refused here
 * instead of getting lost when the project is opened again.
 */
export async function localRealpath(
  selected: string,
  resolve: (filePath: string) => Promise<string> = realpath,
  platform?: string,
): Promise<string> {
  const resolved = await resolve(selected);
  if (isLocalAbsolutePath(resolved, platform)) return resolved;
  if (isLocalAbsolutePath(selected, platform))
    return platform === "win32" ? path.win32.resolve(selected) : path.resolve(selected);
  throw new Error("不支援網路路徑。請先複製到這台電腦，或把網路資料夾對應成磁碟機代號再加入。");
}
