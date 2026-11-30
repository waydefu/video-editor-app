import type { ConcatRenderEstimate, RenderTempLocationConfig, RenderTempLocationStatus } from "../../../shared/domain";
import { formatBytes } from "../../format";
import { GIB } from "./constants";
import { defaultTempReserveBytes } from "./render-format";
import type { Dispatch, SetStateAction } from "react";

export interface TempLocationListProps {
  tempLocations: RenderTempLocationConfig[];
  renderEstimate: ConcatRenderEstimate | undefined;
  tempLocationStatuses: RenderTempLocationStatus[];
  rendering: boolean;
  setTempLocations: Dispatch<SetStateAction<RenderTempLocationConfig[]>>;
  changeTempReserve: (id: string, value: string) => void;
  saveTempLocations: (next: RenderTempLocationConfig[]) => Promise<void>;
  chooseTempLocation: (id: string) => Promise<void>;
  moveTempLocation: (index: number, delta: 1 | -1) => void;
}

export function TempLocationList({
  tempLocations,
  renderEstimate,
  tempLocationStatuses,
  rendering,
  setTempLocations,
  changeTempReserve,
  saveTempLocations,
  chooseTempLocation,
  moveTempLocation,
}: TempLocationListProps) {
  return (
    <div className="render-temp-location-list" aria-label="Render TEMP 磁碟清單">
      {tempLocations.map((location, index) => {
        const status = (renderEstimate?.tempLocationStatuses ?? tempLocationStatuses).find(
          (candidate) => candidate.id === location.id,
        );
        const reason =
          status?.unavailableReason === "BELOW_RESERVE"
            ? "低於 Soft Reserve（警告）"
            : status?.unavailableReason === "UNWRITABLE"
              ? "資料夾無法寫入"
              : status?.unavailableReason === "DISABLED"
                ? "已停用"
                : status?.unavailableReason === "FALLBACK_DISABLED"
                  ? "自動備援已停用"
                  : undefined;
        return (
          <article
            className={`render-temp-location${status && !status.available ? " is-unavailable" : ""}`}
            key={location.id}
          >
            <div className="render-temp-location-heading">
              <strong>
                {location.role === "PRIMARY" ? "主要 TEMP" : "備援 TEMP"} · {status?.volume ?? "檢查中…"}
              </strong>
              <span>{status?.available ? "可用" : (reason ?? "狀態讀取中")}</span>
            </div>
            <code title={location.path}>{location.path}</code>
            <div className="render-temp-location-stats">
              <span>磁碟可用 {status ? formatBytes(status.freeBytes) : "—"}</span>
              <label className="render-temp-reserve">
                Soft Reserve
                <input
                  aria-label={`${status?.volume ?? (location.path.toUpperCase().startsWith("C:") ? "C:" : location.role === "PRIMARY" ? "主要 TEMP" : "備援 TEMP")} Soft Reserve GB`}
                  type="number"
                  min="0"
                  max="1024"
                  step="0.5"
                  disabled={rendering}
                  value={((location.reserveBytes ?? defaultTempReserveBytes(location)) / GIB).toString()}
                  onChange={(event) => {
                    const reserveGiB = Number(event.target.value);
                    if (!Number.isFinite(reserveGiB) || reserveGiB < 0 || reserveGiB > 1024) return;
                    setTempLocations((current) =>
                      current.map((item) =>
                        item.id === location.id ? { ...item, reserveBytes: Math.round(reserveGiB * GIB) } : item,
                      ),
                    );
                  }}
                  onBlur={(event) => changeTempReserve(location.id, event.currentTarget.value)}
                />{" "}
                GB
              </label>
              <span>可排程 {status ? formatBytes(status.schedulableBytes) : "—"}</span>
            </div>
            <label className="render-temp-enabled">
              <input
                type="checkbox"
                disabled={rendering}
                checked={location.enabled}
                onChange={(event) =>
                  void saveTempLocations(
                    tempLocations.map((item) =>
                      item.id === location.id ? { ...item, enabled: event.target.checked } : item,
                    ),
                  )
                }
              />
              啟用此磁碟
            </label>
            <div className="render-temp-location-actions">
              <button type="button" disabled={rendering} onClick={() => void chooseTempLocation(location.id)}>
                更換資料夾
              </button>
              <button type="button" disabled={rendering || index === 0} onClick={() => moveTempLocation(index, -1)}>
                上移
              </button>
              <button
                type="button"
                disabled={rendering || index === tempLocations.length - 1}
                onClick={() => moveTempLocation(index, 1)}
              >
                下移
              </button>
              <button
                type="button"
                disabled={rendering || tempLocations.length <= 1}
                onClick={() => void saveTempLocations(tempLocations.filter((item) => item.id !== location.id))}
              >
                移除
              </button>
              {location.role !== "PRIMARY" && (
                <button
                  type="button"
                  disabled={rendering}
                  onClick={() =>
                    void saveTempLocations(
                      [location, ...tempLocations.filter((item) => item.id !== location.id)].map((item, position) => ({
                        ...item,
                        role: position === 0 ? "PRIMARY" : "FALLBACK",
                      })),
                    )
                  }
                >
                  設為主要
                </button>
              )}
            </div>
          </article>
        );
      })}
    </div>
  );
}
