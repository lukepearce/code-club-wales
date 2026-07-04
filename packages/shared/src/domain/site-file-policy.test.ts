import { describe, expect, it } from 'vitest';
import {
  contentTypeFor,
  IMAGE_EXTENSIONS,
  isImagePath,
  isTextPath,
  MAX_IMAGE_FILE_BYTES,
  MAX_SITE_FILE_COUNT,
  MAX_SITE_PATH_LENGTH,
  MAX_SITE_TOTAL_BYTES,
  MAX_TEXT_FILE_BYTES,
  normaliseSitePath,
  SITE_INDEX_PATH,
  TEXT_EXTENSIONS,
  validatePublish,
  validateSitePath,
  validateSiteWrite,
} from './site-file-policy.js';

describe('site-file-policy: normaliseSitePath', () => {
  it('trims surrounding whitespace and lowercases', () => {
    expect(normaliseSitePath('  Index.HTML  ')).toBe('index.html');
    expect(normaliseSitePath('STYLE.CSS')).toBe('style.css');
  });

  it('is idempotent', () => {
    const samples = ['  Index.HTML ', 'game.js', 'MY_CAT.PNG', ''];
    for (const sample of samples) {
      const once = normaliseSitePath(sample);
      expect(normaliseSitePath(once)).toBe(once);
    }
  });
});

describe('site-file-policy: validateSitePath', () => {
  it('accepts valid text and image filenames and yields the canonical value + kind', () => {
    const cases: Array<[string, string, 'text' | 'image']> = [
      ['index.html', 'index.html', 'text'],
      ['style.css', 'style.css', 'text'],
      ['game.js', 'game.js', 'text'],
      ['about-me.html', 'about-me.html', 'text'],
      ['my_cat.png', 'my_cat.png', 'image'],
      ['photo.jpg', 'photo.jpg', 'image'],
      ['photo.jpeg', 'photo.jpeg', 'image'],
      ['dance.gif', 'dance.gif', 'image'],
      ['hero.webp', 'hero.webp', 'image'],
      ['  Index.HTML  ', 'index.html', 'text'], // normalised before validation
      ['a.html', 'a.html', 'text'], // single-char stem
      ['page2.html', 'page2.html', 'text'],
      ['2048.js', '2048.js', 'text'], // digits-only stem
    ];
    for (const [input, expected, kind] of cases) {
      const result = validateSitePath(input);
      expect(result.ok, `expected ${JSON.stringify(input)} to validate`).toBe(true);
      if (result.ok) {
        expect(result.value).toBe(expected);
        expect(result.kind).toBe(kind);
      }
    }
  });

  it('rejects directories — flat sites only — with has_directory', () => {
    for (const input of [
      'css/style.css',
      'images/cat.png',
      '/index.html',
      'a\\b.html',
      '../evil.html',
    ]) {
      const result = validateSitePath(input);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors).toContain('has_directory');
      }
    }
  });

  it('rejects unsupported extensions (svg is scriptable, no build inputs ever)', () => {
    for (const input of [
      'logo.svg',
      'notes.txt',
      'app.jsx',
      'app.ts',
      'data.json',
      'font.woff2',
      'movie.mp4',
    ]) {
      const result = validateSitePath(input);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors).toContain('unsupported_extension');
      }
    }
  });

  it('rejects malformed filenames with invalid_format', () => {
    const invalid = [
      '', // empty
      '.html', // no stem
      'index', // no extension
      'a..html', // double dot / dotted stem
      'a.b.html', // two extensions
      'my page.html', // internal space
      'café.html', // non-ascii
      '-page.html', // leading hyphen (slug-like rule: start alphanumeric)
      '_page.html', // leading underscore
      'page!.html', // symbol
    ];
    for (const input of invalid) {
      const result = validateSitePath(input);
      expect(result.ok, `expected ${JSON.stringify(input)} to be refused`).toBe(false);
      if (!result.ok) {
        expect(result.errors).toContain('invalid_format');
      }
    }
  });

  it('allows internal hyphens and underscores in the stem', () => {
    expect(validateSitePath('my-cool_page.html').ok).toBe(true);
  });

  it('rejects paths longer than the cap with too_long', () => {
    const longStem = 'a'.repeat(MAX_SITE_PATH_LENGTH);
    const result = validateSitePath(`${longStem}.html`);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContain('too_long');
    }
    // At the boundary it passes.
    const atCap = `${'a'.repeat(MAX_SITE_PATH_LENGTH - '.html'.length)}.html`;
    expect(atCap.length).toBe(MAX_SITE_PATH_LENGTH);
    expect(validateSitePath(atCap).ok).toBe(true);
  });

  it('reports multiple failures as distinct machine-readable codes', () => {
    const result = validateSitePath('css/style.txt');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContain('has_directory');
      expect(result.errors).toContain('unsupported_extension');
    }
  });
});

describe('site-file-policy: kinds and content types', () => {
  it('classifies text and image paths', () => {
    expect(isTextPath('index.html')).toBe(true);
    expect(isTextPath('style.css')).toBe(true);
    expect(isTextPath('game.js')).toBe(true);
    expect(isTextPath('cat.png')).toBe(false);
    expect(isImagePath('cat.png')).toBe(true);
    expect(isImagePath('index.html')).toBe(false);
    // Unsupported paths are neither.
    expect(isTextPath('logo.svg')).toBe(false);
    expect(isImagePath('logo.svg')).toBe(false);
  });

  it('maps every supported extension to its content type', () => {
    expect(contentTypeFor('index.html')).toBe('text/html; charset=utf-8');
    expect(contentTypeFor('style.css')).toBe('text/css; charset=utf-8');
    expect(contentTypeFor('game.js')).toBe('text/javascript; charset=utf-8');
    expect(contentTypeFor('cat.png')).toBe('image/png');
    expect(contentTypeFor('photo.jpg')).toBe('image/jpeg');
    expect(contentTypeFor('photo.jpeg')).toBe('image/jpeg');
    expect(contentTypeFor('dance.gif')).toBe('image/gif');
    expect(contentTypeFor('hero.webp')).toBe('image/webp');
  });

  it('returns null for unsupported or malformed paths', () => {
    expect(contentTypeFor('logo.svg')).toBeNull();
    expect(contentTypeFor('index')).toBeNull();
    expect(contentTypeFor('')).toBeNull();
  });

  it('normalises before mapping (case-insensitive)', () => {
    expect(contentTypeFor('INDEX.HTML')).toBe('text/html; charset=utf-8');
  });

  it('exposes the extension allowlists (html/css/js text; raster-only images, no svg)', () => {
    expect([...TEXT_EXTENSIONS].sort()).toEqual(['css', 'html', 'js']);
    expect([...IMAGE_EXTENSIONS].sort()).toEqual(['gif', 'jpeg', 'jpg', 'png', 'webp']);
  });
});

describe('site-file-policy: validateSiteWrite', () => {
  const noFiles: Array<{ path: string; bytes: number }> = [];

  it('accepts a valid new file within all caps', () => {
    const result = validateSiteWrite({ path: 'index.html', bytes: 1000 }, noFiles);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toBe('index.html');
      expect(result.kind).toBe('text');
    }
  });

  it('carries path validation failures through', () => {
    const result = validateSiteWrite({ path: 'css/style.css', bytes: 10 }, noFiles);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContain('has_directory');
    }
  });

  it('rejects a text file over the per-file cap with file_too_large', () => {
    const under = validateSiteWrite({ path: 'big.html', bytes: MAX_TEXT_FILE_BYTES }, noFiles);
    expect(under.ok).toBe(true);
    const over = validateSiteWrite({ path: 'big.html', bytes: MAX_TEXT_FILE_BYTES + 1 }, noFiles);
    expect(over.ok).toBe(false);
    if (!over.ok) {
      expect(over.errors).toContain('file_too_large');
    }
  });

  it('gives images their own (larger) per-file cap', () => {
    const bigForText = MAX_TEXT_FILE_BYTES + 1;
    expect(validateSiteWrite({ path: 'photo.png', bytes: bigForText }, noFiles).ok).toBe(true);
    // Exactly at the image cap passes; one byte over is refused.
    expect(validateSiteWrite({ path: 'photo.png', bytes: MAX_IMAGE_FILE_BYTES }, noFiles).ok).toBe(
      true,
    );
    const over = validateSiteWrite({ path: 'photo.png', bytes: MAX_IMAGE_FILE_BYTES + 1 }, noFiles);
    expect(over.ok).toBe(false);
    if (!over.ok) {
      expect(over.errors).toContain('file_too_large');
    }
  });

  it('rejects a NEW file when the site is already at the file-count cap with too_many_files', () => {
    const full = Array.from({ length: MAX_SITE_FILE_COUNT }, (_, i) => ({
      path: `page${i}.html`,
      bytes: 10,
    }));
    const result = validateSiteWrite({ path: 'one-more.html', bytes: 10 }, full);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContain('too_many_files');
    }
  });

  it('allows REPLACING an existing file at the file-count cap', () => {
    const full = Array.from({ length: MAX_SITE_FILE_COUNT }, (_, i) => ({
      path: `page${i}.html`,
      bytes: 10,
    }));
    expect(validateSiteWrite({ path: 'page0.html', bytes: 20 }, full).ok).toBe(true);
  });

  it('rejects a write that pushes the whole site over the total-bytes cap with site_too_large', () => {
    const existing = [{ path: 'index.html', bytes: MAX_SITE_TOTAL_BYTES - 100 }];
    const result = validateSiteWrite({ path: 'style.css', bytes: 101 }, existing);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContain('site_too_large');
    }
  });

  it('counts a replacement against the total minus the bytes it replaces', () => {
    // Replacing the huge index with a smaller one is fine even though the old
    // total was near the cap.
    const existing = [
      { path: 'index.html', bytes: MAX_SITE_TOTAL_BYTES - 100 },
      { path: 'style.css', bytes: 50 },
    ];
    expect(validateSiteWrite({ path: 'index.html', bytes: 1000 }, existing).ok).toBe(true);
  });

  it('matches the existing file by NORMALISED path when replacing', () => {
    const existing = [{ path: 'index.html', bytes: 100 }];
    // ' INDEX.HTML ' is the same file, so this is a replace, not a new file.
    const full = Array.from({ length: MAX_SITE_FILE_COUNT - 1 }, (_, i) => ({
      path: `p${i}.html`,
      bytes: 10,
    }));
    expect(validateSiteWrite({ path: ' INDEX.HTML ', bytes: 100 }, [...existing, ...full]).ok).toBe(
      true,
    );
  });
});

describe('site-file-policy: validatePublish', () => {
  it('requires at least one file', () => {
    const result = validatePublish([]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContain('no_files');
    }
  });

  it('requires an index page', () => {
    const result = validatePublish(['about.html', 'style.css']);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContain('no_index');
    }
  });

  it('accepts a site with an index page', () => {
    expect(validatePublish(['index.html']).ok).toBe(true);
    expect(validatePublish(['style.css', 'index.html', 'cat.png']).ok).toBe(true);
    expect(SITE_INDEX_PATH).toBe('index.html');
  });
});
