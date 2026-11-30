import type { PostSuccessPowerPreference } from "../../../shared/domain";
import { useConfirm } from "../../ui/ConfirmProvider";

export interface PostSuccessPowerSettingProps {
  isClip: boolean;
  isMain: boolean;
  postSuccessPower: PostSuccessPowerPreference;
  rendering: boolean;
  updatePostSuccessPower: (patch: Partial<PostSuccessPowerPreference>) => void;
}

export function PostSuccessPowerSetting({
  isClip,
  isMain,
  postSuccessPower,
  rendering,
  updatePostSuccessPower,
}: PostSuccessPowerSettingProps) {
  const confirm = useConfirm();
  return (
    <section className="setting-block post-success-power-setting">
      <div>
        <span className="setting-step">{isClip ? "05" : isMain ? "11" : "10"}</span>
        <div>
          <h3>成功後自動關機／休眠／睡眠</h3>
          <p>預設關閉。只有選定的成功事件完整結束後才倒數60秒；失敗、取消、暫停或上傳未完成絕不執行。</p>
        </div>
      </div>
      <label className="subtitle-burn-toggle">
        <input
          aria-label="啟用成功後自動電源動作"
          type="checkbox"
          checked={postSuccessPower.enabled}
          disabled={rendering}
          onChange={(event) => {
            const enabled = event.target.checked;
            if (!enabled) {
              updatePostSuccessPower({ enabled });
              return;
            }
            void confirm({
              title: "啟用自動電源動作",
              message:
                "啟用後，只有選定的成功事件完成才會倒數 60 秒執行電源動作。倒數期間可取消；失敗、取消、暫停不會執行。",
              confirmLabel: "啟用",
              cancelLabel: "先不要",
            }).then((proceed) => {
              if (proceed) updatePostSuccessPower({ enabled });
            });
          }}
        />
        <span>
          <strong>啟用自動電源動作（預設不勾選）</strong>
          <small>設定會保存，但每次執行前仍會在這裡清楚顯示，並在成功後提供取消倒數。</small>
        </span>
      </label>
      {postSuccessPower.enabled && (
        <div className="post-success-power-options">
          <fieldset disabled={rendering}>
            <legend>觸發時機</legend>
            <label>
              <input
                type="radio"
                name="power-trigger"
                checked={postSuccessPower.trigger === "RENDER_SUCCESS"}
                onChange={() => updatePostSuccessPower({ trigger: "RENDER_SUCCESS" })}
              />
              轉檔完成後
            </label>
            <label>
              <input
                type="radio"
                name="power-trigger"
                checked={postSuccessPower.trigger === "YOUTUBE_UPLOAD_SUCCESS"}
                onChange={() => updatePostSuccessPower({ trigger: "YOUTUBE_UPLOAD_SUCCESS" })}
              />
              YouTube 上傳成功後
            </label>
          </fieldset>
          <fieldset disabled={rendering}>
            <legend>動作</legend>
            {(
              [
                ["SHUTDOWN", "自動關機"],
                ["HIBERNATE", "自動休眠（Hibernate）"],
                ["SLEEP", "自動睡眠（Sleep）"],
              ] as const
            ).map(([action, label]) => (
              <label key={action}>
                <input
                  type="radio"
                  name="power-action"
                  checked={postSuccessPower.action === action}
                  onChange={() => updatePostSuccessPower({ action })}
                />
                {label}
              </label>
            ))}
          </fieldset>
          <p className="inline-warning" role="status">
            {postSuccessPower.trigger === "YOUTUBE_UPLOAD_SUCCESS"
              ? "只認 YouTube 官方 API 回傳成功；若要求縮圖而縮圖失敗，會等待修復成功，不會僅憑打開瀏覽器或上傳頁面執行。"
              : "會在影片、字幕、音訊後處理與最終檔案驗證全部成功後觸發，不會在 partial 寫入或暫停點觸發。"}
          </p>
        </div>
      )}
    </section>
  );
}
