/**
 * Structural sharing for immutable project history (ADR-0071, stage 1).
 *
 * `shareUnchanged(next, previous)` walks `next` against `previous` and returns a value in which every
 * subtree that is deeply equal to the old one is replaced by the OLD reference. `next` is consumed:
 * it is modified in place (children swapped for old references), so callers must pass a private copy
 * and must never pass a value that is stored anywhere else. `previous` is never modified.
 *
 * `shareUnchanged(next, previous) === previous` therefore means "nothing changed".
 *
 * Equality follows the JSON.stringify comparison this replaces, with these documented edges:
 * - Object keys whose value is `undefined` are ignored (JSON omits them).
 * - Key order is ignored (the old string comparison would report a pure reorder as a change; for
 *   persisted data that is never meaningful).
 * - Primitives compare with `===` plus NaN equal to NaN. So 0 and -0 are equal (JSON writes both as 0).
 *   NaN versus null (JSON writes both as null) is deliberately treated as different: the safe direction
 *   only costs an extra history entry.
 * - Only plain objects and arrays are walked. Any other object (Date, Map, ...) is compared by reference;
 *   the manifest is JSON data and contains none.
 * - Arrays whose elements are all plain objects with unique string `id`s (on both sides) are matched by
 *   `id`, so reorder/insert/delete still share the surviving elements. All other arrays match by index.
 */

type Plain = Record<string, unknown>;

function isPlain(value: unknown): value is Plain {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** Map of id -> element when every element is a plain object with a unique string id; otherwise undefined. */
function indexById(items: readonly unknown[]): Map<string, Plain> | undefined {
  if (items.length === 0) return undefined;
  const map = new Map<string, Plain>();
  for (const item of items) {
    if (!isPlain(item) || typeof item.id !== "string" || map.has(item.id)) return undefined;
    map.set(item.id, item);
  }
  return map;
}

/** Reference equality where NaN equals NaN (0 and -0 are already equal under ===). */
function same(a: unknown, b: unknown): boolean {
  return a === b || (a !== a && b !== b);
}

function shareArray(next: unknown[], previous: unknown[]): unknown[] {
  const previousById = indexById(previous);
  const lookup = previousById && indexById(next) ? previousById : undefined;
  for (let index = 0; index < next.length; index += 1) {
    const item = next[index];
    const match = lookup ? lookup.get((item as Plain).id as string) : previous[index];
    next[index] = shareUnchanged(item, match);
  }
  if (next.length !== previous.length) return next;
  for (let index = 0; index < next.length; index += 1) if (!same(next[index], previous[index])) return next;
  return previous;
}

function shareObject(next: Plain, previous: Plain): Plain {
  let nextCount = 0;
  let unchanged = true;
  for (const key of Object.keys(next)) {
    const value = next[key];
    if (value === undefined) continue;
    nextCount += 1;
    const old = Object.hasOwn(previous, key) ? previous[key] : undefined;
    const shared = shareUnchanged(value, old);
    next[key] = shared;
    if (!same(shared, old)) unchanged = false;
  }
  if (!unchanged) return next;
  let previousCount = 0;
  for (const key of Object.keys(previous)) if (previous[key] !== undefined) previousCount += 1;
  return previousCount === nextCount ? previous : next;
}

export function shareUnchanged<T>(next: T, previous: unknown): T {
  if (next === previous) return next;
  if (Array.isArray(next) && Array.isArray(previous)) return shareArray(next, previous) as T;
  if (isPlain(next) && isPlain(previous)) return shareObject(next, previous) as T;
  // Primitives (and non-plain objects, by reference). NaN equals NaN.
  if (typeof next === "number" && typeof previous === "number" && Number.isNaN(next) && Number.isNaN(previous))
    return previous as T;
  return next;
}
