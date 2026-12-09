/**
 * Panda devices speak JSON over a WebSocket at ws://<host>/ws.
 * Every message is an envelope of root objects, e.g. {"settings": {"work_on": true}}.
 * Devices push partial updates, so the client keeps a merged snapshot.
 */

export type JsonObject = { readonly [key: string]: unknown };

/** One message sent to a device. */
export type Command = JsonObject;

export function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Parse one raw WebSocket frame. Returns null for anything that is not a JSON object. */
export function parseMessage(raw: unknown): JsonObject | null {
  if (typeof raw !== 'string') return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return isObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** Merge a pushed update into the snapshot without mutating either. Arrays are replaced, not merged. */
export function mergeState(previous: JsonObject, update: JsonObject): JsonObject {
  const next: Record<string, unknown> = { ...previous };
  for (const [key, value] of Object.entries(update)) {
    const current = previous[key];
    next[key] = isObject(current) && isObject(value) ? mergeState(current, value) : value;
  }
  return next;
}

/** Read a nested value by dotted path, e.g. getPath(state, 'settings.work_on'). */
export function getPath(state: unknown, path: string): unknown {
  let current: unknown = state;
  for (const part of path.split('.')) {
    if (!isObject(current)) return undefined;
    current = current[part];
  }
  return current;
}

export function readNumber(state: unknown, ...paths: string[]): number | null {
  for (const path of paths) {
    const value = getPath(state, path);
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) {
      return Number(value);
    }
  }
  return null;
}

export function readString(state: unknown, ...paths: string[]): string | null {
  for (const path of paths) {
    const value = getPath(state, path);
    if (typeof value === 'string' && value !== '') return value;
  }
  return null;
}

/** Devices report booleans as true/false, 1/0 or "ON"/"OFF" depending on firmware. */
export function readBoolean(state: unknown, ...paths: string[]): boolean | null {
  for (const path of paths) {
    const value = getPath(state, path);
    if (typeof value === 'boolean') return value;
    if (value === 1 || value === 0) return value === 1;
    if (typeof value === 'string') {
      const text = value.trim().toUpperCase();
      if (text === 'ON' || text === 'TRUE' || text === '1') return true;
      if (text === 'OFF' || text === 'FALSE' || text === '0') return false;
    }
  }
  return null;
}

export function assertIntegerInRange(name: string, value: number, min: number, max: number): void {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`${name} must be a whole number from ${min} to ${max} (got ${value})`);
  }
}
