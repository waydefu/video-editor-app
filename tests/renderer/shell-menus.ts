import { fireEvent, screen } from "@testing-library/react";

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

/** 素材清單工具列的「更多」選單（素材工作區／產出串連預覽／AI 精彩片頭／配樂／CC 字幕）。 */
export const chooseMoreItem = (item: string | RegExp) => chooseMenuItem("更多", item);
export const openMoreMenu = () => openMenu("更多");

/** 頂欄的 ⚙ 設定選單（顯示／AI 帳號與故事／播放設定／平台上傳設定／iPhone 遠端／預覽檔案庫／版本與更新）。 */
export const chooseSettingsItem = (item: string | RegExp) => chooseMenuItem("設定", item);
export const openSettingsMenu = () => openMenu("設定");

/** 頂欄「檔案」選單。 */
export const openFileMenu = () => openMenu("檔案");
