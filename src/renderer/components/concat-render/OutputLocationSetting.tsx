import type { OutputSelection } from "../../../shared/domain";

export interface OutputLocationSettingProps {
  isClip: boolean;
  isMain: boolean;
  output: OutputSelection | undefined;
  rendering: boolean;
  chooseOutput: () => Promise<void>;
  prepareAutomaticOutput: (preserveExistingError?: boolean) => Promise<void>;
}

export function OutputLocationSetting({
  isClip,
  isMain,
  output,
  rendering,
  chooseOutput,
  prepareAutomaticOutput,
}: OutputLocationSettingProps) {
  return (
    <section className="setting-block">
      <div>
        <span className="setting-step">{isClip ? "06" : isMain ? "12" : "11"}</span>
        <div>
          <h3>輸出位置</h3>
          <p>自動沿用上一次指定的資料夾並產生不覆寫舊檔的名稱；只有按下此欄才另外指定。</p>
        </div>
      </div>
      <button
        className="output-picker"
        type="button"
        aria-label={`選擇儲存位置，${output?.automatic ? "目前為自動位置" : output ? "目前已另外指定" : "正在準備自動位置"}${output?.displayPath ? `：${output.displayPath}` : ""}`}
        disabled={rendering}
        onClick={() => void chooseOutput()}
      >
        <span>{output?.automatic ? "自動位置" : output ? "已另外指定" : "正在準備"}</span>
        <strong title={output?.displayPath}>{output?.displayPath ?? "正在依上次位置產生檔名…"}</strong>
      </button>
      <button
        className="secondary-button regenerate-output-button"
        type="button"
        disabled={rendering}
        onClick={() => void prepareAutomaticOutput()}
      >
        重新產生檔名
      </button>
    </section>
  );
}
