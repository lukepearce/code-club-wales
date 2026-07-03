import { describe, expect, it } from 'vitest';

import {
  LESSON_IDS,
  LESSON_REGISTRY,
  LESSON_TYPES,
  MAX_PAYLOAD_BYTES,
  decideMigration,
  isKnownLessonId,
  isPlainObject,
  isValidLessonPair,
  lessonTypeFor,
  payloadByteSize,
  stampWrite,
  validatePayload,
} from './lesson-progress.js';

// A fixed reference instant so every stamping test drives the clock explicitly
// rather than depending on the real wall clock.
const NOW = new Date('2026-07-03T12:00:00.000Z');
const EARLIER = new Date('2026-06-01T09:00:00.000Z');

describe('lesson-progress: registry', () => {
  it('pins the two canonical lesson ids to their stable slugs', () => {
    expect(LESSON_IDS.questionCards).toBe('phase-0-question-cards');
    expect(LESSON_IDS.grillMe).toBe('phase-1-grill-me');
  });

  it('pins each lesson type', () => {
    expect(LESSON_TYPES.questionCards).toBe('question-cards');
    expect(LESSON_TYPES.grillMe).toBe('grill-me');
  });

  it('registers exactly the two lessons, each pairing its id with its type', () => {
    expect(LESSON_REGISTRY).toEqual([
      { lessonId: 'phase-0-question-cards', lessonType: 'question-cards' },
      { lessonId: 'phase-1-grill-me', lessonType: 'grill-me' },
    ]);
  });

  it('recognises known lesson ids and rejects unknown ones', () => {
    expect(isKnownLessonId('phase-0-question-cards')).toBe(true);
    expect(isKnownLessonId('phase-1-grill-me')).toBe(true);
    expect(isKnownLessonId('phase-2-unknown')).toBe(false);
    expect(isKnownLessonId('')).toBe(false);
    expect(isKnownLessonId('question-cards')).toBe(false); // that's a type, not an id
  });

  it('maps each known id to its type and unknown ids to null', () => {
    expect(lessonTypeFor('phase-0-question-cards')).toBe('question-cards');
    expect(lessonTypeFor('phase-1-grill-me')).toBe('grill-me');
    expect(lessonTypeFor('nope')).toBeNull();
  });

  it('validates an (id, type) pair only when the type matches the registered id', () => {
    expect(isValidLessonPair('phase-0-question-cards', 'question-cards')).toBe(true);
    expect(isValidLessonPair('phase-1-grill-me', 'grill-me')).toBe(true);

    // Known id, wrong type — a mislabelled payload.
    expect(isValidLessonPair('phase-0-question-cards', 'grill-me')).toBe(false);
    // Unknown id.
    expect(isValidLessonPair('phase-9-nope', 'question-cards')).toBe(false);
    // Swapped id/type.
    expect(isValidLessonPair('question-cards', 'phase-0-question-cards')).toBe(false);
  });
});

describe('lesson-progress: isPlainObject', () => {
  it('accepts plain and null-prototype objects', () => {
    expect(isPlainObject({})).toBe(true);
    expect(isPlainObject({ a: 1, nested: { b: 2 } })).toBe(true);
    expect(isPlainObject(Object.create(null))).toBe(true);
    expect(isPlainObject(JSON.parse('{"x":1}'))).toBe(true);
  });

  it('rejects null, arrays, primitives, and class instances', () => {
    expect(isPlainObject(null)).toBe(false);
    expect(isPlainObject(undefined)).toBe(false);
    expect(isPlainObject([])).toBe(false);
    expect(isPlainObject([1, 2, 3])).toBe(false);
    expect(isPlainObject('str')).toBe(false);
    expect(isPlainObject(42)).toBe(false);
    expect(isPlainObject(true)).toBe(false);
    expect(isPlainObject(new Date())).toBe(false);
  });
});

describe('lesson-progress: payloadByteSize', () => {
  it('measures ASCII JSON at one byte per character', () => {
    // JSON.stringify({}) === '{}' -> 2 bytes
    expect(payloadByteSize({})).toBe(2);
    // {"a":1} -> 7 ASCII chars
    expect(payloadByteSize({ a: 1 })).toBe(7);
  });

  it('counts multi-byte UTF-8 characters by their encoded byte length', () => {
    // 'é' encodes to 2 UTF-8 bytes; the surrounding {"k":"..."} is ASCII.
    const asciiWrapper = payloadByteSize({ k: 'x' }) as number; // {"k":"x"} = 9
    const accented = payloadByteSize({ k: 'é' }) as number; //   {"k":"é"} = 10
    expect(accented).toBe(asciiWrapper + 1);

    // '😀' is a surrogate pair encoding one 4-byte code point.
    const emoji = payloadByteSize({ k: '😀' }) as number;
    expect(emoji).toBe(asciiWrapper + 3);
  });

  it('returns null for values that cannot be serialized to JSON', () => {
    expect(payloadByteSize(undefined)).toBeNull();
    expect(payloadByteSize(() => 1)).toBeNull();
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(payloadByteSize(circular)).toBeNull();
  });
});

describe('lesson-progress: validatePayload', () => {
  it('accepts a plain object under the cap and yields it back', () => {
    const payload = { answers: ['a', 'b'], done: false };
    const result = validatePayload(payload);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toBe(payload);
    }
  });

  it('accepts the empty object', () => {
    expect(validatePayload({}).ok).toBe(true);
  });

  it('rejects non-plain-object payloads (array, primitive, null)', () => {
    for (const bad of [[], [1, 2], 'str', 42, null, undefined]) {
      const result = validatePayload(bad);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.reasons.length).toBeGreaterThan(0);
      }
    }
  });

  it('rejects a payload that exceeds the size cap', () => {
    const big = { blob: 'x'.repeat(200) };
    const result = validatePayload(big, 50);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reasons[0]).toContain('50');
    }
  });

  it('accepts a payload exactly at the cap and rejects one byte over', () => {
    // {"k":"..."} is 8 ASCII bytes of wrapper + N bytes of value.
    const wrapper = payloadByteSize({ k: '' }) as number; // {"k":""} = 8
    const value = 'x'.repeat(10);
    const exact = wrapper + value.length;
    expect(validatePayload({ k: value }, exact).ok).toBe(true);
    expect(validatePayload({ k: value }, exact - 1).ok).toBe(false);
  });

  it('defaults to MAX_PAYLOAD_BYTES and accepts realistic KB-scale payloads', () => {
    expect(MAX_PAYLOAD_BYTES).toBe(64 * 1024);
    const realistic = { transcript: 'word '.repeat(1000) }; // ~5 KB
    expect(validatePayload(realistic).ok).toBe(true);
  });
});

describe('lesson-progress: stampWrite', () => {
  it('first write (no existing row): stamps started_at and last_active_at to now, completed null', () => {
    expect(stampWrite(null, {}, NOW)).toEqual({
      started_at: NOW,
      last_active_at: NOW,
      completed_at: null,
    });
  });

  it('first write marked complete: stamps completed_at to now as well', () => {
    expect(stampWrite(null, { completed: true }, NOW)).toEqual({
      started_at: NOW,
      last_active_at: NOW,
      completed_at: NOW,
    });
  });

  it('treats an absent completed flag as not complete', () => {
    expect(stampWrite(null, {}, NOW).completed_at).toBeNull();
    expect(stampWrite(null, { completed: false }, NOW).completed_at).toBeNull();
  });

  it('later write: preserves the original started_at and moves last_active_at to now', () => {
    const existing = { started_at: EARLIER, completed_at: null };
    const result = stampWrite(existing, {}, NOW);
    expect(result.started_at).toBe(EARLIER); // started once
    expect(result.last_active_at).toBe(NOW); // every write
    expect(result.completed_at).toBeNull();
  });

  it('completes an in-progress row: stamps completed_at at the completing write', () => {
    const existing = { started_at: EARLIER, completed_at: null };
    const result = stampWrite(existing, { completed: true }, NOW);
    expect(result.started_at).toBe(EARLIER);
    expect(result.last_active_at).toBe(NOW);
    expect(result.completed_at).toBe(NOW);
  });

  it('completed_at is monotonic: a later plain save preserves the original completion stamp', () => {
    const existing = { started_at: EARLIER, completed_at: EARLIER };
    const result = stampWrite(existing, {}, NOW);
    expect(result.completed_at).toBe(EARLIER); // never moved
    expect(result.last_active_at).toBe(NOW);
  });

  it('completed_at is never cleared, even by a later completed:false save', () => {
    const existing = { started_at: EARLIER, completed_at: EARLIER };
    const result = stampWrite(existing, { completed: false }, NOW);
    expect(result.completed_at).toBe(EARLIER);
  });

  it('does not mutate the provided now or existing row', () => {
    const existing = { started_at: EARLIER, completed_at: null };
    const nowBefore = NOW.getTime();
    stampWrite(existing, { completed: true }, NOW);
    expect(NOW.getTime()).toBe(nowBefore);
    expect(existing).toEqual({ started_at: EARLIER, completed_at: null });
  });
});

describe('lesson-progress: decideMigration', () => {
  it('inserts a fresh row when no progress exists, taking started_at from the legacy stamp', () => {
    const decision = decideMigration(null, EARLIER, NOW);
    expect(decision).toEqual({
      insert: true,
      stamps: {
        started_at: EARLIER,
        last_active_at: NOW,
        completed_at: null,
      },
    });
  });

  it('falls back to now for started_at when the legacy stamp is absent', () => {
    const decision = decideMigration(null, null, NOW);
    expect(decision).toEqual({
      insert: true,
      stamps: {
        started_at: NOW,
        last_active_at: NOW,
        completed_at: null,
      },
    });
  });

  it('never overwrites: refuses to insert when a row already exists', () => {
    const existing = { started_at: EARLIER, completed_at: EARLIER };
    expect(decideMigration(existing, new Date(0), NOW)).toEqual({ insert: false });
  });

  it('a refused migration carries no stamps to persist', () => {
    const existing = { started_at: EARLIER, completed_at: null };
    const decision = decideMigration(existing, EARLIER, NOW);
    expect(decision.insert).toBe(false);
    expect('stamps' in decision).toBe(false);
  });
});
