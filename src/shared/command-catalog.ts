/**
 * Every operation that can be driven from outside the app window: by an agent on this computer (CLI and MCP) and, for
 * commands marked `phone`, by the paired phone. This file is the only place a command is described; the handlers in
 * `src/main/commands/app-commands.ts` must cover it exactly (checked by the compiler).
 *
 * To add a command: add an entry here, add its handler there. The CLI, MCP tool list and help text follow by themselves.
 */

export interface ParamSpec {
  readonly type: "string" | "number" | "boolean" | "array" | "object";
  readonly description?: string;
  readonly optional?: true;
  readonly enum?: readonly (string | number)[];
  readonly minimum?: number;
  readonly items?: ParamSpec;
  readonly properties?: Readonly<Record<string, ParamSpec>>;
}

export interface CommandSpec {
  readonly title: string;
  readonly description: string;
  /** READ changes nothing; EDIT changes the project (one undo step); JOB controls output. */
  readonly effect: "READ" | "EDIT" | "JOB";
  /** Also offered to a paired phone. Pausing and cancelling a render have their own routes there, which check that
   * the phone means the job that is running now. Commands that take or return file paths on the computer never are. */
  readonly phone?: true;
  readonly params: Readonly<Record<string, ParamSpec>>;
}

const clipId = { type: "string", description: "片段 id，取自 project_get。" } as const;
const ms = (description: string) => ({ type: "number", minimum: 0, description }) as const;
const expectedVersion = {
  type: "string",
  optional: true,
  description: "project_get 回傳的 version。專案在那之後被改過就拒絕執行，避免蓋掉使用者剛做的修改。",
} as const;
const absolutePath = (description: string) =>
  ({ type: "string", description: `${description}（這台電腦上的絕對路徑）` }) as const;
const renderOptions = {
  purpose: {
    type: "string",
    enum: ["CONCAT", "INTRO"],
    optional: true,
    description: "CONCAT＝整支影片（預設），INTRO＝只輸出片頭。",
  },
  resolution: {
    type: "string",
    enum: ["360P", "480P", "720P", "1080P", "1440P", "4K"],
    optional: true,
    description: "省略時用輸出視窗上次的設定。",
  },
  videoCodec: {
    type: "string",
    enum: ["H264_QSV", "H265_QSV", "H264_NVENC", "H265_NVENC", "H264", "H265"],
    optional: true,
    description: "省略時用輸出視窗上次的設定；QSV 是 Intel 內建顯示晶片加速。",
  },
} as const;

export const COMMANDS = {
  project_get: {
    title: "看目前的專案",
    description:
      "專案名稱、版本、輸出順序中的每個片段（含入出點、已剪掉的範圍）、待決定與已移除的素材、配樂、字幕數量。先呼叫這個。",
    effect: "READ",
    phone: true,
    params: {},
  },
  clip_get: {
    title: "看一個片段的完整資料",
    description: "媒體資訊、入出點、剪掉的範圍、音量與放大設定。",
    effect: "READ",
    params: { clipId },
  },
  subtitles_get: {
    title: "讀字幕",
    description: "所有字幕與儲存時要帶回的 token。",
    effect: "READ",
    params: {},
  },
  media_missing: {
    title: "列出找不到的檔案",
    description: "專案用到、但目前不在原位置的影片、照片和配樂。",
    effect: "READ",
    params: {},
  },
  jobs_list: { title: "看背景工作", description: "匯入、AI、輸出等背景工作的狀態。", effect: "READ", params: {} },
  output_list: { title: "看輸出紀錄", description: "以前輸出的影片與檔案位置。", effect: "READ", params: {} },
  render_status: {
    title: "看輸出進度",
    description: "狀態、百分比、剩餘時間、CPU 與記憶體、最近的錯誤。",
    effect: "READ",
    phone: true,
    params: {},
  },
  render_check: {
    title: "輸出前檢查",
    description: "不會開始輸出。回傳長度、預估大小、磁碟空間、能不能輸出，以及需要注意的提醒。",
    effect: "READ",
    phone: true,
    params: renderOptions,
  },

  project_new: {
    title: "新增空白專案",
    description: "目前專案若有內容但還沒存成檔案會拒絕，請先用 project_save_as。",
    effect: "EDIT",
    params: {},
  },
  project_open: {
    title: "開啟專案",
    description: "目前專案若有內容但還沒存成檔案會拒絕，請先用 project_save_as。",
    effect: "EDIT",
    params: { path: absolutePath(".swproj 檔案") },
  },
  project_save_as: {
    title: "把專案存成檔案",
    description: "不會覆蓋已存在的檔案。存過之後的修改會自動儲存。",
    effect: "EDIT",
    params: { path: absolutePath("新的 .swproj 檔案") },
  },
  undo: { title: "復原", description: "復原最近一次修改。", effect: "EDIT", phone: true, params: { expectedVersion } },
  redo: {
    title: "重做",
    description: "重做剛才復原的修改。",
    effect: "EDIT",
    phone: true,
    params: { expectedVersion },
  },
  media_import: {
    title: "匯入影片與照片",
    description: "可以是檔案或資料夾。來源檔只會被讀取。新素材的位置看回傳的 addedClipIds 與 project_get。",
    effect: "EDIT",
    params: { paths: { type: "array", items: absolutePath("檔案或資料夾"), description: "要匯入的檔案或資料夾" } },
  },
  media_relink_folder: {
    title: "重新連結找不到的檔案",
    description: "在資料夾裡用檔名和大小找回遺失的素材，剪輯內容保留。",
    effect: "EDIT",
    params: { path: absolutePath("素材現在所在的資料夾") },
  },
  clip_trim: {
    title: "設定片段的開頭與結尾",
    description: "以來源影片的時間（毫秒）指定要保留的範圍。",
    effect: "EDIT",
    phone: true,
    params: { clipId, inMs: ms("開始時間"), outMs: ms("結束時間"), expectedVersion },
  },
  clip_cut: {
    title: "剪掉片段中間的部分",
    description: "設定這個片段所有要剪掉的範圍（來源影片時間，毫秒）。會取代原本的設定；傳空陣列就是全部還原。",
    effect: "EDIT",
    phone: true,
    params: {
      clipId,
      ranges: {
        type: "array",
        description: "要剪掉的範圍",
        items: { type: "object", properties: { startMs: ms("開始"), endMs: ms("結束") } },
      },
      expectedVersion,
    },
  },
  clip_move: {
    title: "改變片段順序",
    description: "移到輸出順序的第幾個位置（從 0 開始）。",
    effect: "EDIT",
    phone: true,
    params: { clipId, toIndex: ms("新位置，從 0 開始"), expectedVersion },
  },
  clip_duplicate: {
    title: "再用一次片段",
    description: "在這個片段後面放一份相同的片段（含剪輯設定），之後可各自調整。新片段的 clipId 在 addedClipId。",
    effect: "EDIT",
    phone: true,
    params: { clipId, expectedVersion },
  },
  clip_split: {
    title: "把片段分成兩段",
    description: "在來源影片的指定時間切開；切點之後成為新的片段，clipId 在 addedClipId。",
    effect: "EDIT",
    phone: true,
    params: { clipId, atMs: ms("切點，來源影片的時間（毫秒）"), expectedVersion },
  },
  clip_place: {
    title: "把素材放進影片",
    description: "把待決定的素材放到最前、最後、某片段的前面或後面，或放回待決定。",
    effect: "EDIT",
    phone: true,
    params: {
      clipId,
      position: { type: "string", enum: ["FRONT", "END", "BEFORE", "AFTER", "PENDING"] },
      anchorClipId: { type: "string", optional: true, description: "BEFORE／AFTER 時的參考片段 id。" },
      expectedVersion,
    },
  },
  clip_remove: {
    title: "把片段移出影片",
    description: "只從影片移除，不刪除來源檔；可用 clip_restore 放回。",
    effect: "EDIT",
    phone: true,
    params: { clipId, expectedVersion },
  },
  clip_restore: {
    title: "放回移除的片段",
    description: "放回最近移除的片段。",
    effect: "EDIT",
    phone: true,
    params: { clipId, expectedVersion },
  },
  clip_set_volume: {
    title: "設定片段音量",
    description: "設定這個片段所有的音量區段（來源影片時間，毫秒）。會取代原本的設定；傳空陣列就是恢復 100%。",
    effect: "EDIT",
    phone: true,
    params: {
      clipId,
      segments: {
        type: "array",
        description: "音量區段",
        items: {
          type: "object",
          properties: {
            startMs: ms("開始"),
            endMs: ms("結束"),
            volumePercent: { type: "number", minimum: 0, description: "0＝靜音，100＝原音量" },
          },
        },
      },
      expectedVersion,
    },
  },
  photo_set_duration: {
    title: "設定照片顯示時間",
    description: "照片在影片中停留多久。",
    effect: "EDIT",
    phone: true,
    params: { clipId, durationMs: ms("3000–7000 毫秒"), expectedVersion },
  },
  photo_sound_set_delay: {
    title: "設定拍照音效延後時間",
    description: "照片開始出現後，隔多久才播放拍照音效。",
    effect: "EDIT",
    params: { delayMs: ms("0–1500 毫秒，從照片開始出現算起；所有照片共用"), expectedVersion },
  },
  transition_set: {
    title: "設定轉場長度",
    description: "所有片段之間的交叉淡化秒數。",
    effect: "EDIT",
    phone: true,
    params: { seconds: { type: "number", enum: [0.3, 0.5, 0.7] }, expectedVersion },
  },
  music_import: {
    title: "加入配樂",
    description: "加入 MP3 配樂。請先確認使用權。",
    effect: "EDIT",
    params: { paths: { type: "array", items: absolutePath("MP3 檔案"), description: "要加入的 MP3" } },
  },
  music_set: {
    title: "調整一首配樂",
    description: "只改有傳的欄位。",
    effect: "EDIT",
    phone: true,
    params: {
      trackId: { type: "string", description: "配樂 id，取自 project_get。" },
      volumePercent: { type: "number", minimum: 0, optional: true },
      timelineInMs: { ...ms("在影片中開始的時間"), optional: true },
      timelineOutMs: { ...ms("在影片中結束的時間"), optional: true },
      sourceInMs: { ...ms("從音樂的哪裡開始"), optional: true },
      sourceOutMs: { ...ms("到音樂的哪裡結束"), optional: true },
      fadeInMs: { ...ms("淡入長度"), optional: true },
      fadeOutMs: { ...ms("淡出長度"), optional: true },
      expectedVersion,
    },
  },
  music_remove: {
    title: "移除一首配樂",
    description: "只從專案移除，不刪除檔案。",
    effect: "EDIT",
    phone: true,
    params: { trackId: { type: "string", description: "配樂 id" }, expectedVersion },
  },
  subtitles_propose: {
    title: "提出字幕草稿",
    description: "加入字幕草稿，或修改同 id 的字幕。改過或新增的都會標成草稿，由使用者在「字幕」頁確認後才會用於輸出。",
    effect: "EDIT",
    params: {
      token: { type: "string", description: "subtitles_get 回傳的 token；字幕或影片順序在那之後改過就會拒絕。" },
      cues: {
        type: "array",
        description: "新增或修改的字幕",
        items: {
          type: "object",
          properties: {
            id: { type: "string", optional: true, description: "要修改的字幕 id；省略就是新增。" },
            startMs: ms("在影片中的開始時間"),
            endMs: ms("在影片中的結束時間"),
            text: { type: "string", description: "字幕文字" },
            scope: { type: "string", enum: ["MAIN", "INTRO"], optional: true, description: "正片（預設）或片頭" },
          },
        },
      },
    },
  },

  render_start: {
    title: "開始輸出",
    description:
      "照輸出視窗上次的設定開始輸出，立刻回傳檔案位置；進度用 render_status 看。有提醒時會先拒絕並列出，確認後帶 acceptWarnings: true 再呼叫。",
    effect: "JOB",
    phone: true,
    params: {
      ...renderOptions,
      acceptWarnings: { type: "boolean", optional: true, description: "已經看過提醒，仍要輸出。" },
    },
  },
  render_pause: {
    title: "暫停輸出",
    description: "目前這一段做完後暫停。",
    effect: "JOB",
    params: {},
  },
  render_resume: {
    title: "繼續輸出",
    description: "從暫停、取消或失敗的地方接著做。",
    effect: "JOB",
    params: {},
  },
  render_cancel: {
    title: "取消輸出",
    description: "停止輸出；已完成的部分會保留，可用 render_resume 繼續。",
    effect: "JOB",
    params: {},
  },
} as const satisfies Record<string, CommandSpec>;

export type CommandName = keyof typeof COMMANDS;

type ValueOf<P> = P extends { enum: readonly (infer E)[] }
  ? E
  : P extends { type: "string" }
    ? string
    : P extends { type: "number" }
      ? number
      : P extends { type: "boolean" }
        ? boolean
        : P extends { type: "array"; items: infer I }
          ? ValueOf<I>[]
          : P extends { type: "object"; properties: infer O }
            ? ObjectOf<O>
            : never;
type ObjectOf<O> = { [K in keyof O as O[K] extends { optional: true } ? never : K]: ValueOf<O[K]> } & {
  [K in keyof O as O[K] extends { optional: true } ? K : never]?: ValueOf<O[K]>;
};
export type CommandArgs<C extends CommandName> = ObjectOf<(typeof COMMANDS)[C]["params"]>;

const kindNames = { string: "文字", number: "數字", boolean: "true 或 false", array: "陣列", object: "物件" } as const;

function check(spec: ParamSpec, value: unknown, label: string): void {
  const fits =
    spec.type === "array"
      ? Array.isArray(value)
      : spec.type === "object"
        ? typeof value === "object" && value !== null && !Array.isArray(value)
        : spec.type === "number"
          ? Number.isFinite(value)
          : typeof value === spec.type;
  if (!fits) throw new Error(`${label} 必須是${kindNames[spec.type]}。`);
  if (spec.enum && !spec.enum.includes(value as string))
    throw new Error(`${label} 必須是 ${spec.enum.join("、")} 其中之一。`);
  if (spec.minimum !== undefined && (value as number) < spec.minimum)
    throw new Error(`${label} 不能小於 ${spec.minimum}。`);
  if (spec.items) (value as unknown[]).forEach((item, index) => check(spec.items!, item, `${label}[${index}]`));
  if (spec.properties) checkFields(spec.properties, value as Record<string, unknown>, `${label}.`);
}

function checkFields(fields: Readonly<Record<string, ParamSpec>>, value: Record<string, unknown>, prefix = ""): void {
  for (const key of Object.keys(value))
    if (!Object.hasOwn(fields, key)) throw new Error(`沒有「${prefix}${key}」這個參數。`);
  for (const [key, spec] of Object.entries(fields)) {
    if (value[key] !== undefined) check(spec, value[key], `${prefix}${key}`);
    else if (!spec.optional) throw new Error(`缺少參數「${prefix}${key}」。`);
  }
}

export function isCommandName(name: string): name is CommandName {
  return Object.hasOwn(COMMANDS, name);
}

/** Throws a plain-language error naming the first argument that does not match the catalog. */
export function assertCommandArgs(name: CommandName, args: unknown): asserts args is Record<string, unknown> {
  if (typeof args !== "object" || args === null || Array.isArray(args)) throw new Error("參數必須是 JSON 物件。");
  checkFields(COMMANDS[name].params, args as Record<string, unknown>);
}

function schemaOf(spec: ParamSpec): Record<string, unknown> {
  const { optional: _optional, items, properties, ...rest } = spec;
  return {
    ...rest,
    ...(items ? { items: schemaOf(items) } : {}),
    ...(properties ? objectSchema(properties) : {}),
  };
}

function objectSchema(fields: Readonly<Record<string, ParamSpec>>): Record<string, unknown> {
  return {
    type: "object",
    properties: Object.fromEntries(Object.entries(fields).map(([key, spec]) => [key, schemaOf(spec)])),
    required: Object.keys(fields).filter((key) => !fields[key].optional),
    additionalProperties: false,
  };
}

/** JSON Schema of a command's arguments, as MCP clients expect it. */
export function commandInputSchema(name: CommandName): Record<string, unknown> {
  return objectSchema(COMMANDS[name].params);
}
