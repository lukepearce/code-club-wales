import { describe, expect, it } from 'vitest';
import { RESERVED_SLUGS, normalise, validate } from './slug-policy.js';

describe('slug-policy: normalise', () => {
  it('trims surrounding whitespace and lowercases', () => {
    expect(normalise('  Alex-C  ')).toBe('alex-c');
    expect(normalise('NATHAN-H')).toBe('nathan-h');
    expect(normalise('\t My-Site \n')).toBe('my-site');
  });

  it('is idempotent: normalise(normalise(x)) === normalise(x)', () => {
    const samples = ['  Alex-C  ', 'MY-SITE', 'weird   ', '  MiXeD-Slug ', '', 'aBc123'];
    for (const sample of samples) {
      const once = normalise(sample);
      expect(normalise(once)).toBe(once);
    }
  });

  it('maps differently-cased and differently-spaced inputs to the same canonical value', () => {
    expect(normalise('Alex-C')).toBe(normalise('  alex-c  '));
    expect(normalise('Alex-C')).toBe('alex-c');
  });
});

describe('slug-policy: validate', () => {
  it('accepts valid slugs and yields the canonical value', () => {
    const cases: Array<[string, string]> = [
      ['my-site', 'my-site'],
      ['game123', 'game123'],
      ['a-b-c', 'a-b-c'],
      ['cool-coder-7', 'cool-coder-7'],
      ['ab', 'ab'], // minimum length boundary (2)
      ['a'.repeat(30), 'a'.repeat(30)], // maximum length boundary (30)
      ['  My-Site  ', 'my-site'], // normalised before validation
    ];

    for (const [input, expected] of cases) {
      const result = validate(input);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value).toBe(expected);
      }
    }
  });

  it('rejects slugs shorter than 2 characters with too_short', () => {
    for (const input of ['', 'a', '  a  ']) {
      const result = validate(input);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors).toContain('too_short');
      }
    }
  });

  it('rejects slugs longer than 30 characters with too_long', () => {
    for (const input of ['a'.repeat(31), 'a'.repeat(50)]) {
      const result = validate(input);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors).toContain('too_long');
      }
    }
  });

  it('rejects underscores — a slug is a DNS label, not a username', () => {
    const result = validate('a_b');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContain('invalid_format');
    }
  });

  it('rejects a leading hyphen with invalid_format', () => {
    const result = validate('-abc');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContain('invalid_format');
    }
  });

  it('rejects a trailing hyphen with invalid_format', () => {
    const result = validate('abc-');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContain('invalid_format');
    }
  });

  it('rejects double (consecutive) hyphens with invalid_format', () => {
    const result = validate('a--b');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContain('invalid_format');
    }
  });

  it('accepts single internal hyphens', () => {
    expect(validate('a-b').ok).toBe(true);
    expect(validate('one-two-three').ok).toBe(true);
  });

  it('rejects invalid characters (spaces, symbols, dots, non-ascii) with invalid_format', () => {
    const invalid = [
      'ab cd', // internal space
      'foo!',
      'bar.baz', // dot is not DNS-label-safe within a single label
      'a@b',
      'FOO BAR', // uppercase normalises, but the internal space remains
      'naïve', // non-ascii letter
      'tab\tx', // internal tab
    ];
    for (const input of invalid) {
      const result = validate(input);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors).toContain('invalid_format');
      }
    }
  });

  it('rejects every reserved slug with the reserved code', () => {
    for (const name of RESERVED_SLUGS) {
      const result = validate(name);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors).toContain('reserved');
      }
    }
  });

  it('reserves the infrastructure subdomains and the deployed personal sites', () => {
    const expected = [
      'www',
      'my',
      'api',
      'auth',
      'mail',
      'admin',
      'docs',
      'crew',
      'learn',
      'alex-c',
      'nathanb',
      'nicholasalinta',
      'nathan-h',
      'nicholas-h',
    ];
    for (const name of expected) {
      expect(RESERVED_SLUGS).toContain(name);
    }
  });

  it('rejects reserved slugs regardless of case or surrounding whitespace', () => {
    expect(validate('ADMIN').ok).toBe(false);
    expect(validate('  Admin  ').ok).toBe(false);
    expect(validate('Alex-C').ok).toBe(false);
  });

  it('honours an injected extra-reserved list (e.g. slugs other Crew members hold)', () => {
    const taken = ['taken-slug', 'another-one'];
    const result = validate('taken-slug', taken);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContain('reserved');
    }

    // A slug not in the extra list (nor otherwise reserved) still passes.
    expect(validate('free-slug', taken).ok).toBe(true);
  });

  it('normalises the extra-reserved list before comparison', () => {
    const result = validate('taken-slug', ['  TAKEN-SLUG  ']);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContain('reserved');
    }
  });

  it('reports failures as distinct machine-readable error codes', () => {
    const result = validate('_'); // too short AND invalid format
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(Array.isArray(result.errors)).toBe(true);
      expect(result.errors.length).toBeGreaterThan(0);
      expect(result.errors).toContain('too_short');
      expect(result.errors).toContain('invalid_format');
    }
  });
});
