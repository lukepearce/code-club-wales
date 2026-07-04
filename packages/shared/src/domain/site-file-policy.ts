/**
 * Site-file policy — the rules for the flat set of files that IS a Personal
 * site (CONTEXT.md "Personal-site authoring").
 *
 * A Personal site is a flat set of files: paths are single filenames validated
 * like slugs (lowercase, digits, `-`, `_`, exactly one extension) — no
 * directories, ever. Text files (html/css/js) are AI-editable; images arrive
 * by upload and are raster-only (NO svg — it is scriptable). Hard caps guard
 * the file count, per-file bytes, and whole-site bytes, so a misbehaving
 * model or an over-enthusiastic upload cannot write what the policy refuses.
 *
 * Pure: no IO, no DB, no Buffers — sizes are plain byte counts, so the module
 * runs identically in the API and the SPA (client-side pre-checks reuse the
 * same constants). Apps COMPOSE these helpers; they never reimplement the
 * rules. Validation reports machine-readable error codes (the SlugErrorCode
 * pattern), never free-text reasons.
 */

/** Extensions of AI-editable text files. */
export const TEXT_EXTENSIONS: ReadonlySet<string> = new Set(['html', 'css', 'js']);

/** Extensions of upload-only raster images. NO svg — svg is scriptable. */
export const IMAGE_EXTENSIONS: ReadonlySet<string> = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp']);

/** Maximum length of a normalised site path, extension included (inclusive). */
export const MAX_SITE_PATH_LENGTH = 64;

/** Maximum number of files in one Personal site (Draft or Revision). */
export const MAX_SITE_FILE_COUNT = 30;

/** Per-file byte cap for text files. */
export const MAX_TEXT_FILE_BYTES = 256 * 1024;

/** Per-file byte cap for images (larger — photos are heavier than markup). */
export const MAX_IMAGE_FILE_BYTES = 2 * 1024 * 1024;

/** Whole-site byte cap across every file. */
export const MAX_SITE_TOTAL_BYTES = 10 * 1024 * 1024;

/** The one required page: the site's home, served at `/`. */
export const SITE_INDEX_PATH = 'index.html';

/**
 * A valid filename: a stem that starts alphanumeric and continues with
 * lowercase alphanumerics, `-` or `_`, then EXACTLY one dot and an extension.
 * A second dot anywhere breaks the match, so `a.b.html` and `a..html` are
 * refused as malformed rather than smuggling extra extensions past the
 * allowlist.
 */
const SITE_PATH_PATTERN = /^[a-z0-9][a-z0-9_-]*\.[a-z0-9]+$/;

/** The two kinds of site file the policy admits. */
export type SiteFileKind = 'text' | 'image';

/**
 * Distinct, machine-readable reasons a site path can be rejected. Callers
 * switch on these rather than parsing human-readable text.
 */
export type SitePathErrorCode =
  'too_long' | 'invalid_format' | 'has_directory' | 'unsupported_extension';

/** Path validation plus the write-time cap checks validateSiteWrite adds. */
export type SiteWriteErrorCode =
  SitePathErrorCode | 'file_too_large' | 'too_many_files' | 'site_too_large';

/** Reasons a Draft cannot be Published as-is. */
export type SitePublishErrorCode = 'no_files' | 'no_index';

/** The result of validating a raw site path. */
export type SitePathValidation =
  { ok: true; value: string; kind: SiteFileKind } | { ok: false; errors: SitePathErrorCode[] };

/** The result of validating a whole write (path + size + site caps). */
export type SiteWriteValidation =
  { ok: true; value: string; kind: SiteFileKind } | { ok: false; errors: SiteWriteErrorCode[] };

/** The result of validating a Draft's readiness to Publish. */
export type SitePublishValidation = { ok: true } | { ok: false; errors: SitePublishErrorCode[] };

/**
 * Reduce a raw path to its single canonical form: surrounding whitespace
 * trimmed and the whole string lowercased. Idempotent by construction, so
 * normaliseSitePath(normaliseSitePath(x)) === normaliseSitePath(x).
 */
export function normaliseSitePath(raw: string): string {
  return raw.trim().toLowerCase();
}

/**
 * The extension of a normalised path: the substring after the LAST dot, or
 * null when there is no dot or nothing follows it. Deliberately independent of
 * the full-format check so `css/style.txt` reports BOTH has_directory and
 * unsupported_extension.
 */
function extensionOf(value: string): string | null {
  const dot = value.lastIndexOf('.');
  if (dot < 0 || dot === value.length - 1) return null;
  return value.slice(dot + 1);
}

/** The kind an extension belongs to, or null when it is on neither allowlist. */
function kindOfExtension(ext: string | null): SiteFileKind | null {
  if (ext == null) return null;
  if (TEXT_EXTENSIONS.has(ext)) return 'text';
  if (IMAGE_EXTENSIONS.has(ext)) return 'image';
  return null;
}

/**
 * Validate a raw site path. Normalises first, then collects every failing
 * error code from the length, flatness, format, and extension-allowlist
 * checks. On success it yields the canonical `value` callers should persist
 * plus the file's `kind` (text or image), so callers never re-derive it.
 */
export function validateSitePath(raw: string): SitePathValidation {
  const value = normaliseSitePath(raw);
  const errors: SitePathErrorCode[] = [];

  if (value.length > MAX_SITE_PATH_LENGTH) {
    errors.push('too_long');
  }

  // Flat sites only: any path separator means a directory was attempted.
  if (value.includes('/') || value.includes('\\')) {
    errors.push('has_directory');
  }

  if (!SITE_PATH_PATTERN.test(value)) {
    errors.push('invalid_format');
  }

  const ext = extensionOf(value);
  const kind = kindOfExtension(ext);
  if (ext != null && kind == null) {
    errors.push('unsupported_extension');
  }

  if (errors.length > 0 || kind == null) {
    // kind == null with no errors cannot happen: a path that passes the format
    // check always has an extension, and an unlisted one was flagged above.
    return { ok: false, errors: errors.length > 0 ? errors : ['invalid_format'] };
  }

  return { ok: true, value, kind };
}

/** True when the path is a valid, AI-editable text file (html/css/js). */
export function isTextPath(raw: string): boolean {
  const result = validateSitePath(raw);
  return result.ok && result.kind === 'text';
}

/** True when the path is a valid, upload-only raster image. */
export function isImagePath(raw: string): boolean {
  const result = validateSitePath(raw);
  return result.ok && result.kind === 'image';
}

/**
 * The Content-Type a file should be served with, derived from its extension.
 * Text types carry an explicit utf-8 charset. Returns null for any path the
 * policy would refuse — callers must never serve a file the policy cannot
 * name a type for.
 */
export function contentTypeFor(raw: string): string | null {
  const result = validateSitePath(raw);
  if (!result.ok) return null;
  switch (extensionOf(result.value)) {
    case 'html':
      return 'text/html; charset=utf-8';
    case 'css':
      return 'text/css; charset=utf-8';
    case 'js':
      return 'text/javascript; charset=utf-8';
    case 'png':
      return 'image/png';
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'gif':
      return 'image/gif';
    case 'webp':
      return 'image/webp';
    default:
      return null;
  }
}

/**
 * Validate one write (create or replace) against the whole-site caps. `file`
 * is the incoming write; `existing` is the site's current files with their
 * sizes. Path failures carry through; the write-time checks add:
 *
 *   file_too_large   the file exceeds its kind's per-file cap
 *   too_many_files   a NEW file would exceed the file-count cap (replacing an
 *                    existing file at the cap is fine)
 *   site_too_large   the site's total bytes after the write (replaced bytes
 *                    credited back) would exceed the whole-site cap
 *
 * The existing file being replaced is matched by NORMALISED path, so casing
 * or whitespace cannot turn a replace into a phantom new file.
 */
export function validateSiteWrite(
  file: { path: string; bytes: number },
  existing: ReadonlyArray<{ path: string; bytes: number }>,
): SiteWriteValidation {
  const pathResult = validateSitePath(file.path);
  if (!pathResult.ok) {
    return { ok: false, errors: [...pathResult.errors] };
  }

  const errors: SiteWriteErrorCode[] = [];
  const perFileCap = pathResult.kind === 'text' ? MAX_TEXT_FILE_BYTES : MAX_IMAGE_FILE_BYTES;
  if (file.bytes > perFileCap) {
    errors.push('file_too_large');
  }

  const replaced = existing.find((f) => normaliseSitePath(f.path) === pathResult.value);
  if (!replaced && existing.length >= MAX_SITE_FILE_COUNT) {
    errors.push('too_many_files');
  }

  const currentTotal = existing.reduce((sum, f) => sum + f.bytes, 0);
  const totalAfter = currentTotal - (replaced?.bytes ?? 0) + file.bytes;
  if (totalAfter > MAX_SITE_TOTAL_BYTES) {
    errors.push('site_too_large');
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return { ok: true, value: pathResult.value, kind: pathResult.kind };
}

/**
 * Validate a Draft's readiness to Publish: it must have at least one file and
 * must include the index page (the home `<slug>.codeclub.wales` serves at `/`).
 * Paths are normalised before the index check, so a canonical-cased store and
 * a raw caller agree.
 */
export function validatePublish(paths: readonly string[]): SitePublishValidation {
  const errors: SitePublishErrorCode[] = [];
  if (paths.length === 0) {
    errors.push('no_files');
  }
  if (!paths.some((p) => normaliseSitePath(p) === SITE_INDEX_PATH)) {
    errors.push('no_index');
  }
  if (errors.length > 0) {
    return { ok: false, errors };
  }
  return { ok: true };
}
