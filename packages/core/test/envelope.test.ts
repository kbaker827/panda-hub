import { describe, expect, it } from 'vitest';
import { assertIntegerInRange, getPath, mergeState, parseMessage, readBoolean, readNumber, readString } from '../src/envelope';

describe('parseMessage', () => {
  it('returns the object for a JSON object frame', () => {
    expect(parseMessage('{"settings":{"work_on":true}}')).toEqual({ settings: { work_on: true } });
  });

  it('returns null for invalid JSON, arrays, primitives and binary frames', () => {
    expect(parseMessage('not json')).toBeNull();
    expect(parseMessage('[1,2]')).toBeNull();
    expect(parseMessage('3')).toBeNull();
    expect(parseMessage(new Uint8Array([1]))).toBeNull();
  });
});

describe('mergeState', () => {
  it('merges nested roots without mutating the inputs', () => {
    const previous = { settings: { work_on: false, temp: 40 }, sta: { ip: '10.0.0.5' } };
    const update = { settings: { work_on: true } };
    const merged = mergeState(previous, update);
    expect(merged).toEqual({ settings: { work_on: true, temp: 40 }, sta: { ip: '10.0.0.5' } });
    expect(previous.settings.work_on).toBe(false);
  });

  it('replaces arrays instead of merging them', () => {
    const merged = mergeState({ settings: { list2: [1, 2, 3] } }, { settings: { list2: [9] } });
    expect(getPath(merged, 'settings.list2')).toEqual([9]);
  });
});

describe('readers', () => {
  const state = {
    settings: { n: 4, s: '12.5', blank: '', text: 'V1.0.4', on: 'ON', off: 'off', one: 1, zero: 0, t: true, junk: 'maybe' },
  };

  it('reads numbers, including numeric strings, and falls through paths', () => {
    expect(readNumber(state, 'settings.n')).toBe(4);
    expect(readNumber(state, 'settings.s')).toBe(12.5);
    expect(readNumber(state, 'settings.missing', 'settings.n')).toBe(4);
    expect(readNumber(state, 'settings.blank', 'settings.text')).toBeNull();
  });

  it('reads strings and skips empty ones', () => {
    expect(readString(state, 'settings.blank', 'settings.text')).toBe('V1.0.4');
    expect(readString(state, 'settings.n')).toBeNull();
  });

  it('reads every boolean spelling the firmware uses', () => {
    expect(readBoolean(state, 'settings.on')).toBe(true);
    expect(readBoolean(state, 'settings.off')).toBe(false);
    expect(readBoolean(state, 'settings.one')).toBe(true);
    expect(readBoolean(state, 'settings.zero')).toBe(false);
    expect(readBoolean(state, 'settings.t')).toBe(true);
    expect(readBoolean(state, 'settings.junk')).toBeNull();
  });

  it('returns undefined when a path walks through a non-object', () => {
    expect(getPath(state, 'settings.n.deeper')).toBeUndefined();
  });
});

describe('assertIntegerInRange', () => {
  it('accepts whole numbers inside the range and rejects the rest', () => {
    expect(() => assertIntegerInRange('x', 5, 0, 10)).not.toThrow();
    expect(() => assertIntegerInRange('x', 11, 0, 10)).toThrow(RangeError);
    expect(() => assertIntegerInRange('x', 2.5, 0, 10)).toThrow(/whole number/);
  });
});
