import { fireEvent, screen, within } from "@testing-library/react";

/** Opens a MenuButton by its trigger name (if closed) and chooses one of its menu items. */
async function chooseMenuItem(trigger: string, item: string | RegExp): Promise<void> {
  const button = await screen.findByRole("button", { name: trigger });
  if (button.getAttribute("aria-expanded") !== "true") fireEvent.click(button);
  fireEvent.click(await screen.findByRole("menuitem", { name: item }));
}

async function openMenu(trigger: string): Promise<HTMLElement> {
  const button = await screen.findByRole("button", { name: trigger });
  if (button.getAttribute("aria-expanded") !== "true") fireEvent.click(button);
  return screen.findByRole("menu");
}

/** 頂欄的五個分頁；「浮水印」「發布設定」「AI 發布素材」是分頁下的第二層。 */
export async function openTab(tab: string, page?: string): Promise<void> {
  const nav = await screen.findByRole("navigation", { name: "主要工作區" });
  fireEvent.click(within(nav).getByRole("button", { name: tab }));
  if (page) fireEvent.click(await screen.findByRole("button", { name: page }));
}

export const openOutput = async () => fireEvent.click(await screen.findByRole("button", { name: "輸出影片" }));

/** 播放器下方工具列的「更多」：片段的進階設定。 */
export async function openClipSettings(): Promise<HTMLElement> {
  const button = await screen.findByRole("button", { name: "更多" });
  if (button.getAttribute("aria-expanded") !== "true") fireEvent.click(button);
  return screen.findByRole("complementary", { name: "更多設定" });
}

/** 頂欄的 ⚙ 設定選單（顯示／AI 帳號與故事／播放設定／平台上傳設定／遠端控制／預覽檔案庫／版本與更新）。 */
export const chooseSettingsItem = (item: string | RegExp) => chooseMenuItem("設定", item);
export const openSettingsMenu = () => openMenu("設定");
