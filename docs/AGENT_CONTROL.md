# 讓 AI 代理與指令操作 App

App 開著時，這台電腦上的程式可以匯入、剪輯、調整順序和輸出。每個修改都走和視窗相同的檢查，會立刻出現在畫面上，也能復原。

## 開啟

「設定 → 遠端控制 → 讓這台電腦的 AI 代理操作」。預設關閉。打開後會顯示啟動檔位置，並可複製 MCP 設定。啟動檔的位置不會因為 App 更新而改變。

## 使用

MCP（Claude Desktop、Claude Code 等）：把複製的設定貼進代理程式的 MCP 設定檔。

命令列（`scenerywalker` 是畫面上顯示的啟動檔）：

```
scenerywalker help
scenerywalker help clip_trim
scenerywalker project_get
scenerywalker media_import --paths "D:\旅行"
scenerywalker clip_trim --clipId <id> --inMs 1000 --outMs 8000
scenerywalker render_check --resolution 4K
scenerywalker render_start --resolution 4K
scenerywalker render_status
```

成功時把 JSON 寫到標準輸出；失敗時把原因寫到標準錯誤，結束代碼為 1。

## 規則

- 時間一律是毫秒。`clip_*` 的時間是來源影片的時間，字幕與配樂是整支影片的時間。
- 修改時帶 `expectedVersion`（`project_get` 的 `version`），專案在讀取後被改過就會拒絕。`version` 只在使用者或代理改動內容時改變；背景讀完影片長度不算。
- 不覆蓋既有檔案，也不會丟掉還沒存檔的專案。
- 字幕只能提出草稿，由使用者確認後才會用於輸出。
- 輸出前有提醒時會先拒絕並列出，帶 `acceptWarnings` 才會開始。

## 程式結構

| 位置                                    | 負責                                                   |
| --------------------------------------- | ------------------------------------------------------ |
| `src/shared/command-catalog.ts`         | 每個指令的名稱、說明、參數、手機能不能用（唯一的定義） |
| `src/main/commands/app-commands.ts`     | 每個指令的動作；沿用視窗的 IPC handler                 |
| `src/main/commands/command-registry.ts` | 檢查呼叫者與參數、記錄最近的操作                       |
| `src/main/commands/render-plan.ts`      | 用輸出視窗的儲存設定組出輸出要求                       |
| `src/main/services/agent-control.ts`    | 本機連線端點（127.0.0.1、每次啟動換新權杖）與啟動檔    |
| `src/main/agent/`                       | `cli.ts` 命令列、`mcp.ts` MCP、`client.ts` 連到 App    |

新增指令：在 `command-catalog.ts` 加一筆，再到 `app-commands.ts` 加動作；少一邊會編譯失敗。命令列說明與 MCP 工具清單會自動更新。
