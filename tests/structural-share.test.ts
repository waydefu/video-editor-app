import { describe, expect, it } from "vitest";
import { shareUnchanged } from "../src/main/services/structural-share";

const clone = <T>(value: T): T => structuredClone(value);

describe("shareUnchanged", () => {
  const base = () => ({
    name: "p",
    n: 1,
    settings: { a: { b: 1 }, list: [1, 2, 3] },
    items: [
      { id: "x", v: 1, tags: ["t"] },
      { id: "y", v: 2, tags: [] as string[] },
      { id: "z", v: 3, tags: ["u", "w"] },
    ],
  });

  it("returns the old root for deeply equal values", () => {
    const old = base();
    expect(shareUnchanged(clone(old), old)).toBe(old);
  });

  it("renews only the path to a changed field", () => {
    const old = base();
    const next = clone(old);
    next.settings.a.b = 2;
    const out = shareUnchanged(next, old);
    expect(out).not.toBe(old);
    expect(out.settings).not.toBe(old.settings);
    expect(out.settings.a).not.toBe(old.settings.a);
    expect(out.settings.list).toBe(old.settings.list);
    expect(out.items).toBe(old.items);
    expect(out.settings.a.b).toBe(2);
    expect(old.settings.a.b).toBe(1);
  });

  it("matches id arrays by id across reorder, insert and delete", () => {
    const old = base();
    const reordered = clone(old);
    reordered.items = [reordered.items[2], reordered.items[0], reordered.items[1]];
    const r = shareUnchanged(reordered, old);
    expect(r.items).not.toBe(old.items);
    expect(r.items.map((i) => i.id)).toEqual(["z", "x", "y"]);
    expect(r.items[0]).toBe(old.items[2]);
    expect(r.items[1]).toBe(old.items[0]);
    expect(r.items[2]).toBe(old.items[1]);

    const inserted = clone(old);
    inserted.items.splice(1, 0, { id: "n", v: 9, tags: [] });
    const i = shareUnchanged(inserted, old);
    expect(i.items[0]).toBe(old.items[0]);
    expect(i.items[2]).toBe(old.items[1]);
    expect(i.items[3]).toBe(old.items[2]);
    expect(i.items[1]).not.toBe(old.items[1]);

    const deleted = clone(old);
    deleted.items.splice(0, 1);
    const d = shareUnchanged(deleted, old);
    expect(d.items).toHaveLength(2);
    expect(d.items[0]).toBe(old.items[1]);
    expect(d.items[1]).toBe(old.items[2]);

    const edited = clone(old);
    edited.items[1].v = 20;
    const e = shareUnchanged(edited, old);
    expect(e.items[0]).toBe(old.items[0]);
    expect(e.items[1]).not.toBe(old.items[1]);
    expect(e.items[1].tags).toBe(old.items[1].tags);
    expect(e.items[2]).toBe(old.items[2]);
  });

  it("falls back to index matching when ids are missing or duplicated", () => {
    const old = {
      rows: [
        { id: "a", v: 1 },
        { id: "a", v: 2 },
      ],
    };
    const next = clone(old);
    next.rows[1].v = 3;
    const out = shareUnchanged(next, old);
    expect(out.rows[0]).toBe(old.rows[0]);
    expect(out.rows[1]).not.toBe(old.rows[1]);
    const plain = { rows: [{ v: 1 }, { v: 2 }] };
    expect(shareUnchanged(clone(plain), plain)).toBe(plain);
  });

  it("shares unchanged nested arrays by index and detects length changes", () => {
    const old = { grid: [[1, 2], [3, 4], [5]] };
    expect(shareUnchanged(clone(old), old)).toBe(old);
    const next = clone(old);
    next.grid[1].push(9);
    const out = shareUnchanged(next, old);
    expect(out.grid[0]).toBe(old.grid[0]);
    expect(out.grid[1]).not.toBe(old.grid[1]);
    expect(out.grid[2]).toBe(old.grid[2]);
    const shorter = shareUnchanged({ grid: [[1, 2]] }, old);
    expect(shorter.grid[0]).toBe(old.grid[0]);
    expect(shorter.grid).not.toBe(old.grid);
  });

  it("ignores undefined-valued keys like JSON.stringify, and key order", () => {
    const old = { a: 1, b: { c: 2 } } as Record<string, unknown>;
    expect(shareUnchanged({ a: 1, b: { c: 2, d: undefined }, e: undefined }, old)).toBe(old);
    expect(shareUnchanged({ b: { c: 2 }, a: 1 }, old)).toBe(old);
    const oldWithUndefined = { a: 1, gone: undefined } as Record<string, unknown>;
    expect(shareUnchanged({ a: 1 }, oldWithUndefined)).toBe(oldWithUndefined);
    // undefined -> defined and defined -> undefined are real changes
    const added = { a: 1, b: 2 };
    expect(shareUnchanged(added, { a: 1 })).toBe(added);
    const o2 = { a: 1, b: 2 };
    expect(shareUnchanged({ a: 1, b: undefined }, o2)).not.toBe(o2);
  });

  it("compares primitives strictly (0 equals -0, NaN equals NaN, null differs from 0)", () => {
    const old = { a: 0, b: Number.NaN, c: null, d: "1" } as Record<string, unknown>;
    expect(shareUnchanged({ a: -0, b: Number.NaN, c: null, d: "1" }, old)).toBe(old);
    expect(shareUnchanged({ a: 0, b: Number.NaN, c: 0, d: "1" }, old)).not.toBe(old);
    expect(shareUnchanged({ a: 0, b: Number.NaN, c: null, d: 1 }, old)).not.toBe(old);
  });

  it("does not modify the previous value", () => {
    const old = base();
    const snapshot = JSON.stringify(old);
    const next = clone(old);
    next.items.reverse();
    next.settings.list.push(4);
    shareUnchanged(next, old);
    expect(JSON.stringify(old)).toBe(snapshot);
  });
});
