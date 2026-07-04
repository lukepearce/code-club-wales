import { contentTypeFor, validateSitePath, type SiteFileKind } from '@codeclub/shared';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import type { Auth } from './auth';
import type { Database } from './db/client';
import { crewMember } from './db/schema';
import { createSiteChatApp, type SiteChatConfig, type SiteChatFetch } from './site-chat';
import { createDraftPreviewApp, createRevisionPreviewApp } from './site-preview';
import { listDraftFiles, putDraftFile } from './site-store';

/**
 * site — the Personal-site authoring surface: the signed-in member's Draft.
 *
 *   GET /api/site/draft                    the member's own Draft file list
 *   PUT /api/site/draft/files/:path        create/replace one Draft file
 *   … /api/site/preview/*                  own-Draft sandboxed preview  (site-preview.ts)
 *   … /api/site/revisions/*                Organiser Revision preview   (site-preview.ts)
 *   … /api/site/chat*                      the AI chat + prompt coach   (site-chat.ts)
 *
 * BUILD-FIRST (CONTEXT.md): a Draft exists independently of a slug — any
 * admitted member can build, and nothing here reads or requires
 * crew_member.slug. The member routes are session-gated inline (a session
 * only ever exists for an ADMITTED member, so that IS the gate; the slug.ts
 * pattern) and always act on the SESSION's own crew_member — a write can
 * never land in another member's Draft.
 *
 * Every write goes through the store's putDraftFile, which runs the shared
 * site-file-policy itself — the route only picks the body contract from the
 * file's kind (text arrives as JSON `{ content }`, the AI-editable form;
 * images arrive as raw request bytes, the upload form) and translates the
 * store's refusal codes into the house 422 shape.
 *
 * Mounted by the main app at /api/site, so the parent's CORS middleware
 * (/api/*) already applies. The lifecycle routes (own state, publish) and the
 * Verification actions land here in a later slice.
 */

export interface SiteDeps {
  /** Better Auth instance, used to resolve the caller's session from headers. */
  auth: Auth;
  /** The pooled db — all site reads/writes go through site-store. */
  db: Database;
  /** The AI site-chat engine: provider/budget config + the injected fetch seam. */
  chat: { config: SiteChatConfig; fetch: SiteChatFetch };
}

/** A Draft file as the My Site page renders it. */
export interface DraftFileView {
  path: string;
  bytes: number;
  contentType: string;
  kind: SiteFileKind;
  /** UTF-8 contents — text files only (images are bytes, previewed by URL). */
  content?: string;
}

/** PUT body for a TEXT file: the whole new contents (full-file replace). */
const PutTextBody = z.object({
  content: z.string(),
});

export function createSiteApp(deps: SiteDeps): Hono {
  const app = new Hono();

  /** Resolve the caller's own crew_member id, or null when signed out. */
  async function resolveMemberId(headers: Headers): Promise<string | null> {
    const authed = await deps.auth.api.getSession({ headers });
    const userId = authed?.user.id;
    if (!userId) return null;
    const rows = await deps.db
      .select({ id: crewMember.id })
      .from(crewMember)
      .where(eq(crewMember.user_id, userId))
      .limit(1);
    return rows[0]?.id ?? null;
  }

  // The member's own Draft, as a file list. Text files carry their contents
  // (the read-only code view renders them); images are listed by name/size
  // only and viewed through the preview URL.
  app.get('/draft', async (c) => {
    const memberId = await resolveMemberId(c.req.raw.headers);
    if (!memberId) {
      return c.json(
        { ok: false, error: 'unauthenticated', message: 'Sign in to see your Draft.' },
        401,
      );
    }

    const rows = await listDraftFiles(deps.db, memberId);
    const files: DraftFileView[] = rows.map((row) => {
      // Stored paths are canonical and policy-valid, so both derivations hold;
      // fall back closed (opaque bytes) if a policy drift ever breaks that.
      const validated = validateSitePath(row.path);
      const kind: SiteFileKind = validated.ok ? validated.kind : 'image';
      const view: DraftFileView = {
        path: row.path,
        bytes: row.content.byteLength,
        contentType: contentTypeFor(row.path) ?? 'application/octet-stream',
        kind,
      };
      if (kind === 'text') {
        view.content = row.content.toString('utf8');
      }
      return view;
    });

    return c.json({ ok: true, files }, 200);
  });

  // Create or replace one Draft file. The file's kind picks the body contract;
  // the store's policy gate has the final say on every write. A policy refusal
  // is a 422 carrying the machine-readable reason codes.
  app.put('/draft/files/:path', async (c) => {
    const memberId = await resolveMemberId(c.req.raw.headers);
    if (!memberId) {
      return c.json(
        { ok: false, error: 'unauthenticated', message: 'Sign in to edit your Draft.' },
        401,
      );
    }

    const rawPath = c.req.param('path');
    const validated = validateSitePath(rawPath);
    if (!validated.ok) {
      return c.json({ ok: false, error: 'invalid_file', reasons: validated.errors }, 422);
    }

    let content: Buffer;
    if (validated.kind === 'text') {
      let raw: unknown;
      try {
        raw = await c.req.json();
      } catch {
        return c.json({ ok: false, error: 'bad_request', message: 'Invalid JSON.' }, 400);
      }
      const parsed = PutTextBody.safeParse(raw);
      if (!parsed.success) {
        return c.json({ ok: false, error: 'bad_request', message: 'content is required.' }, 400);
      }
      content = Buffer.from(parsed.data.content, 'utf8');
    } else {
      content = Buffer.from(await c.req.arrayBuffer());
    }

    const result = await putDraftFile(deps.db, memberId, rawPath, content);
    if (!result.ok) {
      return c.json({ ok: false, error: 'invalid_file', reasons: result.errors }, 422);
    }

    return c.json(
      {
        ok: true,
        path: result.path,
        bytes: content.byteLength,
        contentType: contentTypeFor(result.path),
        kind: result.kind,
      },
      200,
    );
  });

  // The sandboxed preview surface — two gates over one mechanism, each gated
  // inside its own sub-app (session for the member's own Draft, Organiser for
  // Revisions), so neither gate leaks onto the routes above.
  app.route('/preview', createDraftPreviewApp({ auth: deps.auth, db: deps.db }));
  app.route('/revisions', createRevisionPreviewApp({ auth: deps.auth, db: deps.db }));

  // The AI chat that edits the Draft + the prompt coach. Session-gated inside
  // the sub-app; every model edit re-enters putDraftFile's policy gate, so
  // chat can never write what a member couldn't.
  app.route(
    '/chat',
    createSiteChatApp({
      auth: deps.auth,
      db: deps.db,
      config: deps.chat.config,
      fetch: deps.chat.fetch,
    }),
  );

  return app;
}

export type SiteApp = ReturnType<typeof createSiteApp>;
