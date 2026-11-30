export interface UserError {
  /** 給使用者看的繁體中文訊息（已去掉 Electron IPC 前綴，常見技術錯誤附下一步）。 */
  message: string;
  /** 原始訊息（已去掉前綴），可放進「詳細資訊」；沒有可對應的技術錯誤時為 undefined。 */
  details?: string;
}

const IPC_PREFIX = /^Error invoking remote method '[^']*':\s*(?:[A-Za-z]*Error:\s*)?/;
const ERROR_PREFIX = /^(?:[A-Za-z]*Error:\s*)+/;

function rawMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string") {
    return error.message;
  }
  return String(error);
}

export function stripErrorPrefixes(text: string): string {
  return text.trim().replace(IPC_PREFIX, "").replace(ERROR_PREFIX, "").trim();
}

interface Rule {
  test: RegExp;
  message: string;
}

const RULES: Rule[] = [
  {
    test: /\bENOENT\b|no such file or directory/i,
    message: "找不到檔案或資料夾，可能已被移動或刪除。請確認路徑後重試。",
  },
  {
    test: /\bEACCES\b|\bEPERM\b|permission denied|operation not permitted/i,
    message: "沒有權限存取這個檔案或資料夾。請確認檔案未被唯讀保護，或改選其他位置後重試。",
  },
  { test: /\bENOSPC\b|no space left/i, message: "磁碟空間不足。請清出空間或改選其他磁碟後重試。" },
  { test: /\bEBUSY\b|resource busy or locked/i, message: "檔案正被其他程式使用。請關閉使用該檔案的程式後重試。" },
  { test: /\bETIMEDOUT\b|timed? ?out/i, message: "作業逾時。請稍後重試，或檢查網路連線。" },
];

/** 判斷是否為使用者取消／中止（AbortError）。 */
export function isAbortError(error: unknown): boolean {
  return (
    (error instanceof Error && error.name === "AbortError") ||
    (typeof DOMException !== "undefined" && error instanceof DOMException && error.name === "AbortError")
  );
}

export function formatUserError(error: unknown): UserError {
  const original = stripErrorPrefixes(rawMessage(error));
  if (isAbortError(error)) return { message: "已取消。", details: original || undefined };
  // 已是中文的訊息（App 自己寫的）直接沿用，只清掉前綴。
  if (/[\u4e00-\u9fff]/.test(original)) return { message: original };
  for (const rule of RULES) {
    if (rule.test.test(original)) return { message: rule.message, details: original };
  }
  return { message: original || "發生未知錯誤。請重試。" };
}

/** 一行版本：給 setError(...) 這類只收字串的地方。 */
export function userErrorMessage(error: unknown): string {
  return formatUserError(error).message;
}
