import {
  IMAGE_EXTENSIONS,
  MAX_IMAGE_FILE_BYTES,
  MAX_SITE_FILE_COUNT,
  validateSitePath,
  validateSlug,
  type SlugErrorCode,
} from '@codeclub/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Prism from 'prismjs';
import 'prismjs/themes/prism.css';
import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  API_URL,
  DRAFT_FILES_QUERY_KEY,
  fetchDraftFiles,
  fetchMySite,
  fetchPreviewToken,
  fetchSiteChat,
  freshStartSiteChat,
  MY_SITE_QUERY_KEY,
  PREVIEW_TOKEN_QUERY_KEY,
  publishSite,
  sendSiteChatMessage,
  SITE_CHAT_QUERY_KEY,
  uploadDraftImage,
  type MySite,
  type PublishSiteResponse,
  type SiteChatCoach,
  type SiteChatMessage,
  type DraftFile,
} from './lib/api';
import { personalSiteHost, slugReason } from './lib/personal-site';

/**
 * /my-site — the member's window onto their Draft: the lifecycle status +
 * Publish flow, the file list, a read-only syntax-highlighted code view, the
 * sandboxed live preview, and the AI chat that edits the Draft (with the
 * prompt coach).
 *
 * The code view is READ-ONLY by design (CONTEXT.md): the kid can SEE their
 * files — watch style.css appear when the coach suggests extracting it — but
 * v1 has ONE editing path, the chat, which keeps the policy gate honest.
 * Direct hand-editing is deliberately v2.
 *
 * The preview iframe loads the member's own Draft from the API at a real URL
 * (`/api/site/preview/<token>/`, trailing slash so relative links resolve),
 * and its `sandbox="allow-scripts"` attribute matches the
 * Content-Security-Policy the API stamps on every preview response: the
 * member's HTML/JS runs as an opaque origin — games work, but the document
 * can never act with the member's cookie. Because that opaque origin sends NO
 * cookies at all, the page first mints a short-lived preview token
 * (session-gated) and the token rides the URL path, where every relative link
 * and subresource inside the Draft inherits it.
 *
 * The chat pane renders the coach block as a visually distinct callout
 * (feedback ABOUT prompting, separate from the conversation, never a score),
 * shows the turns-remaining budget, and offers a confirmed "Fresh start" that
 * clears the conversation only — the Draft is re-sent every turn, so a fresh
 * start can never lose the site.
 */

/** Map a Draft file extension to the Prism grammar that highlights it. */
const PRISM_LANGUAGES: Record<string, string> = {
  html: 'markup',
  css: 'css',
  js: 'javascript',
};

function prismLanguageFor(path: string): string | null {
  const ext = path.slice(path.lastIndexOf('.') + 1);
  return PRISM_LANGUAGES[ext] ?? null;
}

/** "12.3 KB"-style label for the file list (Drafts are capped in the KB–MB range). */
function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** The status badge label for each lifecycle state. */
function statusLabel(status: MySite['status']): string {
  switch (status) {
    case 'unclaimed':
      return 'Building — no name yet';
    case 'building':
      return 'Building';
    case 'awaiting_verification':
      return 'Awaiting verification';
    case 'live':
      return 'Live';
  }
}

/** Friendly copy for a publish-policy refusal (the not_publishable reasons). */
function publishPolicyCopy(reasons: string[] | undefined): string {
  if (reasons?.includes('no_files')) {
    return 'Your Draft is empty — build something with the coach first.';
  }
  return 'Your site needs an index.html home page before it can be published — ask the coach to make one.';
}

/**
 * The status + Publish panel: building / awaiting verification / live (with
 * the live URL), and the Publish flow. Publishing freezes the Draft into a
 * Revision: a FIRST Publish waits for the Organiser's Verification; once
 * verified, later Publishes go live instantly. When the member has no name
 * yet, the claim step is EMBEDDED right here — validated live with the same
 * shared slug-policy the API enforces (the server stays authoritative on
 * uniqueness), so publishing walks straight through picking a name.
 */
function MySiteStatus() {
  const queryClient = useQueryClient();
  const siteQuery = useQuery({
    queryKey: MY_SITE_QUERY_KEY,
    queryFn: fetchMySite,
    retry: false,
  });
  // The embedded claim step, revealed when a slugless member hits Publish.
  const [claimOpen, setClaimOpen] = useState(false);
  const [slug, setSlug] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  const publish = useMutation({
    mutationFn: publishSite,
    onSuccess: (result: PublishSiteResponse) => {
      if (result.ok) {
        setClaimOpen(false);
        setSlug('');
        setNotice(
          result.status === 'live'
            ? `Published! Your site is live at ${personalSiteHost(result.slug)}.`
            : 'Published! The Organiser will verify your site before it goes live.',
        );
      } else {
        setNotice(null);
        if (result.error === 'slug_required') setClaimOpen(true);
      }
      // The lifecycle state is server-truth — re-read it either way.
      void queryClient.invalidateQueries({ queryKey: MY_SITE_QUERY_KEY });
    },
  });
  const result = publish.data;

  if (siteQuery.isPending) {
    return (
      <div className="site-status">
        <p className="muted">Checking your site…</p>
      </div>
    );
  }
  if (siteQuery.error) {
    return (
      <div className="site-status">
        <p className="muted">Could not load your site status. Refresh to try again.</p>
      </div>
    );
  }

  const site = siteQuery.data;
  const host = site.slug ? personalSiteHost(site.slug) : null;

  const statusCopy = (() => {
    switch (site.status) {
      case 'unclaimed':
        return (
          <>
            Your Draft is private for now. Publishing puts it on the web — you pick your
            site&rsquo;s name as part of your first Publish.
          </>
        );
      case 'building':
        return (
          <>
            Your name is <strong>{host}</strong>. Publish when you&rsquo;re ready — the Organiser
            verifies your first Publish before it goes live.
          </>
        );
      case 'awaiting_verification':
        return (
          <>
            Waiting for the Organiser to verify <strong>{host}</strong>. You can keep building —
            publishing again updates what they review.
          </>
        );
      case 'live':
        return (
          <>
            Your site is live at{' '}
            <a href={`https://${host}`} target="_blank" rel="noreferrer">
              {host}
            </a>
            . Publish again any time — changes go live straight away.
          </>
        );
    }
  })();

  const buttonLabel = (() => {
    if (publish.isPending) return 'Publishing…';
    switch (site.status) {
      case 'live':
        return 'Publish changes';
      case 'awaiting_verification':
        return 'Publish again';
      default:
        return 'Publish';
    }
  })();

  function onPublishClick() {
    setNotice(null);
    if (site.slug == null) {
      setClaimOpen(true);
      return;
    }
    publish.mutate({});
  }

  // The embedded claim step's live validation (the shared slug-policy).
  const validation = slug.trim() !== '' ? validateSlug(slug) : null;
  const liveErrors = validation && !validation.ok ? validation.errors : [];
  const hostPreview = validation?.ok ? personalSiteHost(validation.value) : null;

  function onClaimSubmit(event: FormEvent) {
    event.preventDefault();
    if (validation?.ok && !publish.isPending) publish.mutate({ slug });
  }

  const refusal =
    result && !result.ok && result.error !== 'slug_required' ? (
      <div className="form-error" role="alert">
        {result.error === 'not_publishable' ? (
          <p>{publishPolicyCopy(result.reasons)}</p>
        ) : result.reasons && result.reasons.length > 0 ? (
          <ul>
            {result.reasons.map((code) => (
              <li key={code}>{slugReason(code as SlugErrorCode)}</li>
            ))}
          </ul>
        ) : (
          <p>{result.message ?? 'Could not publish. Please try again.'}</p>
        )}
      </div>
    ) : null;

  return (
    <div className="site-status">
      <div className="site-status-row">
        <span className={`site-status-badge is-${site.status}`}>{statusLabel(site.status)}</span>
        <p className="site-status-copy">{statusCopy}</p>
        {!claimOpen && (
          <button
            type="button"
            onClick={onPublishClick}
            disabled={publish.isPending || !site.publishable}
          >
            {buttonLabel}
          </button>
        )}
      </div>

      {!site.publishable && (
        <p className="auth-note">
          Publish unlocks once your Draft has an <strong>index.html</strong> home page — ask the
          coach to make one.
        </p>
      )}

      {claimOpen && site.slug == null && (
        <form className="site-claim" onSubmit={onClaimSubmit}>
          <label>
            Pick your site&rsquo;s name
            <input
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              autoComplete="off"
              placeholder="my-cool-game"
              required
            />
          </label>
          {hostPreview && (
            <p className="auth-note">
              Your site will live at <strong>{hostPreview}</strong>.
            </p>
          )}
          {liveErrors.length > 0 && (
            <div className="form-error" role="alert">
              <ul>
                {liveErrors.map((code) => (
                  <li key={code}>{slugReason(code)}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="site-claim-actions">
            <button type="submit" disabled={validation?.ok !== true || publish.isPending}>
              {publish.isPending ? 'Publishing…' : 'Claim name & publish'}
            </button>
            <button type="button" onClick={() => setClaimOpen(false)} disabled={publish.isPending}>
              Cancel
            </button>
          </div>
        </form>
      )}

      {notice && <p className="site-status-notice">{notice}</p>}
      {refusal}
    </div>
  );
}

/**
 * The preview URL for one Draft file — images in the file list and code panel
 * are shown straight from the sandboxed preview surface, under the same
 * minted token as the preview iframe. The nonce only busts the browser cache
 * after an upload/edit; the API ignores the query string.
 */
function previewSrc(token: string, path: string, nonce: number): string {
  return `${API_URL}/api/site/preview/${token}/${encodeURIComponent(path)}?v=${nonce}`;
}

/** The picker filter, straight from the shared policy's raster allowlist. */
const IMAGE_ACCEPT = [...IMAGE_EXTENSIONS].map((ext) => `.${ext}`).join(',');

/**
 * Translate the site-file-policy's machine-readable refusal codes into
 * kid-friendly copy. First matching code wins — one clear sentence beats a
 * list. Shared between the client-side pre-check and the server's 422, so a
 * refusal reads the same whichever side caught it.
 */
function friendlyUploadMessage(reasons: readonly string[], fallback?: string): string {
  if (reasons.includes('unsupported_extension')) {
    return 'Images only — png, jpg, jpeg, gif, or webp.';
  }
  if (reasons.includes('file_too_large')) {
    return `That image is too big — ${MAX_IMAGE_FILE_BYTES / (1024 * 1024)} MB is the limit.`;
  }
  if (reasons.includes('too_many_files')) {
    return `Your site already has ${MAX_SITE_FILE_COUNT} files — the maximum. Ask the coach to tidy up first.`;
  }
  if (reasons.includes('site_too_large')) {
    return 'Your site is out of space — try a smaller image.';
  }
  if (
    reasons.includes('invalid_format') ||
    reasons.includes('has_directory') ||
    reasons.includes('too_long')
  ) {
    return 'Rename the file to something simple like my-photo.png — lowercase letters, numbers, dashes and underscores.';
  }
  return fallback ?? 'That image could not be uploaded. Try again.';
}

/**
 * The image-upload control on the file list. Images are upload-only (never
 * AI-editable): the picker is pre-checked here with the SHARED policy —
 * extension allowlist and size cap — for instant friendly errors, then the
 * bytes go up raw. The API's policy gate stays authoritative, so a bypassed
 * pre-check changes nothing; its refusal reasons land in the same copy.
 */
function ImageUpload({ onUploaded }: { onUploaded: () => void }) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const upload = useMutation({
    mutationFn: uploadDraftImage,
    onSuccess: (result) => {
      if (result.ok) {
        setNotice(null);
        onUploaded();
      } else {
        setNotice(friendlyUploadMessage(result.reasons ?? [], result.message));
      }
    },
  });

  function handleChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    // Reset so re-picking the same file (after a rename/fix) fires again.
    event.target.value = '';
    if (!file) return;

    const validated = validateSitePath(file.name);
    if (!validated.ok) {
      setNotice(friendlyUploadMessage(validated.errors));
      return;
    }
    if (validated.kind !== 'image') {
      setNotice(friendlyUploadMessage(['unsupported_extension']));
      return;
    }
    if (file.size > MAX_IMAGE_FILE_BYTES) {
      setNotice(friendlyUploadMessage(['file_too_large']));
      return;
    }
    setNotice(null);
    upload.mutate({ path: validated.value, bytes: file });
  }

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept={IMAGE_ACCEPT}
        onChange={handleChange}
        hidden
        aria-hidden="true"
        tabIndex={-1}
      />
      <button type="button" onClick={() => inputRef.current?.click()} disabled={upload.isPending}>
        {upload.isPending ? 'Uploading…' : 'Upload image'}
      </button>
      {notice && <p className="site-upload-notice">{notice}</p>}
    </>
  );
}

/**
 * The read-only code view. Highlighting runs through Prism on the already-
 * fetched contents; the output is Prism's own markup, so the only HTML
 * injected is what the highlighter generates from escaped source text.
 */
function CodeView({
  file,
  previewToken,
  previewNonce,
}: {
  file: DraftFile;
  previewToken: string | null;
  previewNonce: number;
}) {
  const language = prismLanguageFor(file.path);
  const highlighted = useMemo(() => {
    if (file.content == null || language == null) return null;
    const grammar = Prism.languages[language];
    if (!grammar) return null;
    return Prism.highlight(file.content, grammar, language);
  }, [file.content, language]);

  if (file.kind === 'image') {
    return (
      <figure className="site-code-image">
        {previewToken && (
          <img src={previewSrc(previewToken, file.path, previewNonce)} alt={file.path} />
        )}
        <figcaption>
          <strong>{file.path}</strong> ({formatBytes(file.bytes)}) — put it on a page with{' '}
          <code>{`<img src="${file.path}">`}</code>
        </figcaption>
      </figure>
    );
  }

  if (highlighted == null) {
    return (
      <pre className="site-code-pre">
        <code>{file.content ?? ''}</code>
      </pre>
    );
  }

  return (
    <pre className="site-code-pre">
      <code
        className={`language-${language ?? 'none'}`}
        // Prism output: source text is escaped by the highlighter itself.
        dangerouslySetInnerHTML={{ __html: highlighted }}
      />
    </pre>
  );
}

/** The sandboxed live preview panel, with a refresh control. */
function SitePreview({
  token,
  onRefresh,
  nonce,
}: {
  /** The minted preview token, or null while it is still being fetched. */
  token: string | null;
  onRefresh: () => void;
  nonce: number;
}) {
  return (
    <div className="site-panel site-preview">
      <div className="site-panel-head">
        <span className="site-panel-label">Preview</span>
        <button type="button" onClick={onRefresh}>
          Refresh
        </button>
      </div>
      {token ? (
        <iframe
          // Remount on refresh so the iframe re-fetches the Draft.
          key={nonce}
          className="site-preview-frame"
          // The token rides the path (the trailing slash serves index.html) so
          // every relative link and subresource inside the Draft inherits it —
          // the sandboxed document's opaque origin sends no cookies.
          src={`${API_URL}/api/site/preview/${token}/`}
          // Matches the API's Content-Security-Policy: sandbox allow-scripts.
          // NO allow-same-origin: the Draft runs as an opaque origin.
          sandbox="allow-scripts"
          title="Your site preview"
        />
      ) : (
        <p className="muted">Opening your preview…</p>
      )}
    </div>
  );
}

/**
 * The prompt-coach callout — visually distinct from the reply on purpose:
 * this is feedback ABOUT the prompt, not part of the conversation. Grade-free
 * by contract (the API's system prompt forbids scores; nothing here renders
 * one).
 */
function CoachCallout({ coach }: { coach: SiteChatCoach }) {
  return (
    <aside className="coach-callout">
      <span className="coach-callout-label">Prompt coach</span>
      <p className="coach-callout-row worked">
        <strong>What worked</strong>
        {coach.worked}
      </p>
      <p className="coach-callout-row better">
        <strong>Even better if…</strong>
        {coach.evenBetterIf}
      </p>
    </aside>
  );
}

function ChatMessageItem({ message }: { message: SiteChatMessage }) {
  return (
    <li className={message.role === 'user' ? 'site-chat-msg user' : 'site-chat-msg assistant'}>
      <p>{message.content}</p>
      {message.role === 'assistant' && message.coach ? (
        <CoachCallout coach={message.coach} />
      ) : null}
    </li>
  );
}

/**
 * The chat pane: message list (with coach callouts), input, fresh-start, and
 * the turns-remaining indicator. `onEditsApplied` refreshes the file list +
 * preview whenever a turn actually changed the Draft.
 */
function SiteChat({ onEditsApplied }: { onEditsApplied: () => void }) {
  const queryClient = useQueryClient();
  const chatQuery = useQuery({
    queryKey: SITE_CHAT_QUERY_KEY,
    queryFn: fetchSiteChat,
    retry: false,
  });
  const [input, setInput] = useState('');
  // Transient, per-send feedback that is not part of the persisted transcript.
  const [notice, setNotice] = useState<string | null>(null);
  const [outOfTurns, setOutOfTurns] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  // Grow the textarea with its content (capped by max-height in CSS) and
  // shrink back when it's cleared after a send.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [input]);

  const messages = chatQuery.data?.messages ?? [];
  const turnsRemaining = chatQuery.data?.turnsRemainingToday;

  // Keep the newest message in view as the conversation grows.
  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages.length, outOfTurns]);

  const send = useMutation({
    mutationFn: sendSiteChatMessage,
    onSuccess: (result) => {
      if (result.ok) {
        setInput('');
        setNotice(
          result.refusedEdits.length > 0
            ? `Some changes couldn't be saved: ${result.refusedEdits.map((e) => e.path).join(', ')}`
            : null,
        );
        if (result.editedPaths.length > 0) onEditsApplied();
      } else if (result.error === 'out_of_turns') {
        setOutOfTurns(result.message ?? 'Out of turns for now — back soon!');
      } else {
        setNotice(result.message ?? 'The coach had a hiccup. Try again.');
      }
      // The transcript and budget are server-truth — re-read them either way.
      void queryClient.invalidateQueries({ queryKey: SITE_CHAT_QUERY_KEY });
    },
  });

  const freshStart = useMutation({
    mutationFn: freshStartSiteChat,
    onSuccess: () => {
      setNotice(null);
      setOutOfTurns(null);
      void queryClient.invalidateQueries({ queryKey: SITE_CHAT_QUERY_KEY });
    },
  });

  function handleSend(event: React.FormEvent) {
    event.preventDefault();
    const message = input.trim();
    if (!message || send.isPending) return;
    setNotice(null);
    send.mutate({ message });
  }

  // Enter sends; Shift+Enter inserts a new line.
  function handleInputKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey) {
      handleSend(event);
    }
  }

  function handleFreshStart() {
    const sure = window.confirm(
      'Start a fresh conversation? Your site files are safe — only the chat is cleared.',
    );
    if (sure) freshStart.mutate();
  }

  return (
    <div className="site-panel site-chat">
      <div className="site-panel-head">
        <span className="site-panel-label">Chat with the coach</span>
        <span className="site-chat-controls">
          {typeof turnsRemaining === 'number' && (
            <span className="site-chat-turns">
              {turnsRemaining} {turnsRemaining === 1 ? 'turn' : 'turns'} left today
            </span>
          )}
          <button type="button" onClick={handleFreshStart} disabled={freshStart.isPending}>
            Fresh start
          </button>
        </span>
      </div>

      <ul className="site-chat-messages" ref={listRef}>
        {messages.length === 0 && !send.isPending && (
          <li className="site-chat-empty">
            Tell the coach what to build — try “make me a homepage about my favourite animal”.
          </li>
        )}
        {messages.map((message, i) => (
          <ChatMessageItem key={i} message={message} />
        ))}
        {send.isPending && (
          <>
            <li className="site-chat-msg user">
              <p>{send.variables?.message}</p>
            </li>
            <li className="site-chat-msg assistant pending">
              <p>Thinking…</p>
            </li>
          </>
        )}
      </ul>

      {notice && <p className="site-chat-notice">{notice}</p>}

      {outOfTurns ? (
        <div className="site-chat-out-of-turns">
          <p>{outOfTurns}</p>
        </div>
      ) : (
        <form className="site-chat-form" onSubmit={handleSend}>
          <textarea
            ref={inputRef}
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleInputKeyDown}
            placeholder="What shall we build next?"
            aria-label="Message the site coach"
            disabled={send.isPending}
          />
          <button type="submit" disabled={send.isPending || input.trim() === ''}>
            Send
          </button>
        </form>
      )}
    </div>
  );
}

export function MySitePage() {
  const queryClient = useQueryClient();
  const draftQuery = useQuery({
    queryKey: DRAFT_FILES_QUERY_KEY,
    queryFn: fetchDraftFiles,
    retry: false,
  });
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [previewNonce, setPreviewNonce] = useState(0);

  // A fresh token per preview (re)mount — keyed on the nonce, so Refresh
  // remints. staleTime sits under the server's 1-hour token TTL, so a long
  // sitting re-fetches a live token instead of rendering a dead iframe.
  const tokenQuery = useQuery({
    queryKey: [...PREVIEW_TOKEN_QUERY_KEY, previewNonce],
    queryFn: fetchPreviewToken,
    retry: false,
    staleTime: 45 * 60 * 1000,
  });
  const previewToken = tokenQuery.data ?? null;

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: DRAFT_FILES_QUERY_KEY });
    setPreviewNonce((n) => n + 1);
  }

  if (draftQuery.isPending) {
    return (
      <section className="my-site">
        <div className="eyebrow">Personal site</div>
        <h1>
          My <em>Site</em>
        </h1>
        <p>Loading your Draft…</p>
      </section>
    );
  }

  if (draftQuery.error) {
    return (
      <section className="my-site">
        <div className="eyebrow">Personal site</div>
        <h1>
          My <em>Site</em>
        </h1>
        <p>Could not load your Draft. Please try again.</p>
        <button type="button" onClick={() => void draftQuery.refetch()}>
          Try again
        </button>
      </section>
    );
  }

  const files = draftQuery.data;
  const selected = files.find((f) => f.path === selectedPath) ?? files[0] ?? null;

  return (
    <section className="my-site">
      <div className="eyebrow">Personal site</div>
      <h1>
        My <em>Site</em>
      </h1>
      <p>
        This is your Draft — the private working copy of your Personal site. Chat with the coach to
        build it, browse the files, read the code, and watch it run in the preview.
      </p>

      <MySiteStatus />

      {files.length === 0 ? (
        <p className="muted">
          Your Draft is empty for now — ask the coach below to start building, and your files will
          appear here.
        </p>
      ) : (
        <div className="site-studio">
          <aside className="site-panel site-files">
            <div className="site-panel-head">
              <span className="site-panel-label">Files</span>
              <ImageUpload onUploaded={refresh} />
            </div>
            <ul className="site-file-list">
              {files.map((file) => (
                <li key={file.path}>
                  <button
                    type="button"
                    className={
                      selected && file.path === selected.path
                        ? 'site-file-button active'
                        : 'site-file-button'
                    }
                    onClick={() => setSelectedPath(file.path)}
                  >
                    <span className="site-file-name">
                      {file.kind === 'image' && previewToken && (
                        <img
                          className="site-file-thumb"
                          src={previewSrc(previewToken, file.path, previewNonce)}
                          alt=""
                        />
                      )}
                      {file.path}
                    </span>
                    <span className="site-file-size">{formatBytes(file.bytes)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </aside>

          <div className="site-panel site-code">
            <div className="site-panel-head">
              <span className="site-panel-label">{selected ? selected.path : 'Code'}</span>
              <span className="site-panel-note">read-only</span>
            </div>
            {selected && (
              <CodeView file={selected} previewToken={previewToken} previewNonce={previewNonce} />
            )}
          </div>

          <SitePreview token={previewToken} onRefresh={refresh} nonce={previewNonce} />
        </div>
      )}

      <SiteChat onEditsApplied={refresh} />
    </section>
  );
}
