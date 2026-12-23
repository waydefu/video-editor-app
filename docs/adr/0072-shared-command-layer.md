# ADR-0072：視窗以外的操作共用一層指令

- 狀態：Accepted
- 日期：2026-12-22

## 背景

這台電腦上的 AI 代理和手機都要能剪輯與輸出。各寫一套會讓檢查規則不同步，也會繞過專案切換、轉檔中等保護。

## 決定

- 指令只在 `src/shared/command-catalog.ts` 定義一次；命令列、MCP 與手機都從這裡產生。
- 指令透過 `registerIpc` 內的對照表呼叫視窗所用的同一個 handler，經過相同的參數檢查、`IpcActivityGate` 與 `ProjectAdmission`。會開對話框的操作改用抽出來的、接受路徑的版本。
- 輸出要求的組成（`render-request.ts`、`render-defaults.ts`）移到 `src/shared`，視窗與指令產生相同的要求。
- 本機端點預設關閉，只監聽 127.0.0.1；權杖每次啟動更換，存在使用者的 App Data。帶 `Origin` 或 `Host` 不符的要求一律拒絕，網頁無法呼叫。
- MCP 只用到 `initialize`、`ping`、`tools/list`、`tools/call`，自行實作，不增加相依套件。

## 影響

- 以同一個 Windows 帳號執行的程式都讀得到權杖，權限等同使用者本人；因此由使用者主動開啟，並在視窗列出最近的外部操作。
- `expectedVersion` 在執行前比對；比對與寫入之間仍有極短的空隙，影響僅限於可復原的單次修改。
- 已在 Linux 的實際 Electron App 驗證匯入、修剪、輸出與存檔；Windows 啟動檔（`.cmd`）尚未在實機執行。
