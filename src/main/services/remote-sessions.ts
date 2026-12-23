import { readFile, rm } from "node:fs/promises";
import { writeFileAtomically } from "./atomic-output";

/** What is kept about a phone that stays signed in: hashes only, so this file cannot be used to sign in. */
export interface RememberedPhone {
  key: string;
  csrfHash: string;
  remoteAddress: string;
  expiresAt: number;
}

export interface RememberedPhones {
  load(): Promise<RememberedPhone[]>;
  save(phones: RememberedPhone[]): Promise<void>;
}

const isPhone = (value: unknown): value is RememberedPhone => {
  const phone = value as Partial<RememberedPhone> | null;
  return (
    typeof phone?.key === "string" &&
    typeof phone.csrfHash === "string" &&
    typeof phone.remoteAddress === "string" &&
    typeof phone.expiresAt === "number"
  );
};

export class RememberedPhonesFile implements RememberedPhones {
  constructor(private readonly filePath: string) {}

  async load(): Promise<RememberedPhone[]> {
    try {
      const saved: unknown = JSON.parse(await readFile(this.filePath, "utf8"));
      return Array.isArray(saved) ? saved.filter(isPhone) : [];
    } catch {
      // Missing or damaged: phones have to scan the QR code again.
      return [];
    }
  }

  async save(phones: RememberedPhone[]): Promise<void> {
    if (phones.length) await writeFileAtomically(this.filePath, JSON.stringify(phones));
    else await rm(this.filePath, { force: true });
  }
}
