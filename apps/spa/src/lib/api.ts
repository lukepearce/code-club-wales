// Thin client for the API's own (non-Better-Auth) endpoints. Better Auth calls
// go through authClient; this covers the public join endpoint.

export const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3000';

export interface JoinRequest {
  username: string;
  password: string;
  email?: string | undefined;
  /** Cloudflare Turnstile token from the join widget; the API verifies it. */
  turnstileToken: string;
}

export type JoinResponse =
  | { ok: true; username: string }
  | { ok: false; error: string; reasons?: string[]; message?: string };

/** POST /api/join. Resolves to the parsed body (never throws on HTTP status). */
export async function requestJoin(input: JoinRequest): Promise<JoinResponse> {
  try {
    const res = await fetch(`${API_URL}/api/join`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    });
    return (await res.json()) as JoinResponse;
  } catch {
    return { ok: false, error: 'network', message: 'Could not reach the server. Try again.' };
  }
}

// ---------------------------------------------------------------------------
// Public, email-free password reset (keyed by username, gated by the
// Organiser-opened window — the API answers 403 outside a window).
// ---------------------------------------------------------------------------

export interface ResetRequest {
  username: string;
  newPassword: string;
}

export type ResetResponse = { ok: true } | { ok: false; error: string; message?: string };

/** POST /api/reset. Resolves to the parsed body (never throws on HTTP status). */
export async function requestPasswordReset(input: ResetRequest): Promise<ResetResponse> {
  try {
    const res = await fetch(`${API_URL}/api/reset`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    });
    return (await res.json()) as ResetResponse;
  } catch {
    return { ok: false, error: 'network', message: 'Could not reach the server. Try again.' };
  }
}

// ---------------------------------------------------------------------------
// Google join — the pick-a-username completion step. After Google auth an
// unknown identity is a PENDING crew_member with no username (and no session —
// the Admission gate refused one). Here they claim a username and stay pending
// until the Organiser admits them. Public: eligibility (a Google account with no
// username) is the authorisation, enforced server-side.
// ---------------------------------------------------------------------------

export interface GoogleCompleteRequest {
  /** The pending Google user's id (supplied by the post-OAuth redirect). */
  userId: string;
  /** The username the person is choosing. */
  username: string;
}

export type GoogleCompleteResponse =
  | { ok: true; username: string; admitted: boolean }
  | { ok: false; error: string; reasons?: string[]; message?: string };

/** POST /api/google/complete. Resolves to the parsed body (never throws on status). */
export async function completeGoogleUsername(
  input: GoogleCompleteRequest,
): Promise<GoogleCompleteResponse> {
  try {
    const res = await fetch(`${API_URL}/api/google/complete`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    });
    return (await res.json()) as GoogleCompleteResponse;
  } catch {
    return { ok: false, error: 'network', message: 'Could not reach the server. Try again.' };
  }
}

// ---------------------------------------------------------------------------
// Account settings — set/replace the contact email (auth-gated; no verification
// step). The server takes the user id from the session, so this only ever
// changes the signed-in member's own email.
// ---------------------------------------------------------------------------

export interface SetEmailRequest {
  email: string;
}

export type SetEmailResponse =
  { ok: true; email: string } | { ok: false; error: string; message?: string };

/** POST /api/account/email. Resolves to the parsed body (never throws on status). */
export async function setAccountEmail(input: SetEmailRequest): Promise<SetEmailResponse> {
  try {
    const res = await fetch(`${API_URL}/api/account/email`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    });
    return (await res.json()) as SetEmailResponse;
  } catch {
    return { ok: false, error: 'network', message: 'Could not reach the server. Try again.' };
  }
}

// ---------------------------------------------------------------------------
// Organiser surface (gated server-side: the API answers 403 to non-Organisers).
// ---------------------------------------------------------------------------

/** A Crew member as the Organiser area renders it (mirrors OrganiserMemberView). */
export interface OrganiserMember {
  userId: string;
  username: string | null;
  displayUsername: string | null;
  displayName: string;
  isOrganiser: boolean;
  /** ISO timestamp, or null while pending. */
  admittedAt: string | null;
  createdAt: string;
  status: 'pending' | 'active';
  /** ISO timestamp the current reset window closes, or null when none is open. */
  resetAllowedUntil: string | null;
}

/**
 * Thrown when the API refuses the Organiser surface — the caller is not signed
 * in as an Organiser. The route guard turns this into a redirect; the page turns
 * it into an "Organisers only" panel.
 */
export class OrganiserForbiddenError extends Error {
  constructor() {
    super('Organisers only.');
    this.name = 'OrganiserForbiddenError';
  }
}

/** TanStack Query key for the members list (shared by the route guard + page). */
export const ORGANISER_MEMBERS_QUERY_KEY = ['organiser', 'members'] as const;

/** GET /api/organiser/members. Throws OrganiserForbiddenError on 401/403. */
export async function fetchOrganiserMembers(): Promise<OrganiserMember[]> {
  const res = await fetch(`${API_URL}/api/organiser/members`, {
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
  });
  if (res.status === 401 || res.status === 403) {
    throw new OrganiserForbiddenError();
  }
  if (!res.ok) {
    throw new Error('Could not load members.');
  }
  const body = (await res.json()) as { ok: true; members: OrganiserMember[] };
  return body.members;
}

async function organiserAction(
  userId: string,
  action: 'admit' | 'reject' | 'allow-reset',
): Promise<void> {
  const res = await fetch(
    `${API_URL}/api/organiser/members/${encodeURIComponent(userId)}/${action}`,
    {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
    },
  );
  if (res.status === 401 || res.status === 403) {
    throw new OrganiserForbiddenError();
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new Error(body?.message ?? `Could not ${action} the member.`);
  }
}

/** POST /api/organiser/members/:id/admit. */
export function admitMember(userId: string): Promise<void> {
  return organiserAction(userId, 'admit');
}

/** POST /api/organiser/members/:id/reject. */
export function rejectMember(userId: string): Promise<void> {
  return organiserAction(userId, 'reject');
}

/**
 * POST /api/organiser/members/:id/allow-reset. Opens a 5-minute password-reset
 * window for the member. The Organiser only opens it; the member then sets their
 * own password (signed out) at /reset.
 */
export function allowMemberReset(userId: string): Promise<void> {
  return organiserAction(userId, 'allow-reset');
}

// ---------------------------------------------------------------------------
// Personal-site slug — the signed-in member's own claim + state (session-gated),
// and the Organiser-only Verification queue. Claiming a slug is a post-Admission
// action; the Organiser then VERIFIES the Personal site before it is advertised
// at `<slug>.codeclub.wales`.
// ---------------------------------------------------------------------------

/** The three states of a member's Personal-site slug (mirrors the API). */
export type PersonalSiteStatus = 'unclaimed' | 'awaiting_verification' | 'verified';

/** The signed-in member's own Personal-site state. */
export interface PersonalSiteState {
  slug: string | null;
  slugClaimedAt: string | null;
  slugVerifiedAt: string | null;
  status: PersonalSiteStatus;
}

/** TanStack Query key for the member's own Personal-site state (account page). */
export const PERSONAL_SITE_QUERY_KEY = ['personal-site'] as const;

/** GET /api/slug — the signed-in member's own Personal-site state. Throws on error. */
export async function fetchPersonalSite(): Promise<PersonalSiteState> {
  const res = await fetch(`${API_URL}/api/slug`, {
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
  });
  if (!res.ok) {
    throw new Error('Could not load your Personal site.');
  }
  const body = (await res.json()) as { ok: true; personalSite: PersonalSiteState };
  return body.personalSite;
}

export type ClaimSlugResponse =
  | { ok: true; slug: string; slugClaimedAt: string }
  | { ok: false; error: string; reasons?: string[]; message?: string };

/**
 * POST /api/slug/claim. Resolves to the parsed body (never throws on HTTP
 * status), so the claim form can surface reserved/taken/invalid reasons inline.
 */
export async function claimPersonalSite(input: { slug: string }): Promise<ClaimSlugResponse> {
  try {
    const res = await fetch(`${API_URL}/api/slug/claim`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    });
    return (await res.json()) as ClaimSlugResponse;
  } catch {
    return { ok: false, error: 'network', message: 'Could not reach the server. Try again.' };
  }
}

/** A pending Personal-site claim as the Organiser Verification list renders it. */
export interface PendingVerification {
  userId: string;
  username: string | null;
  displayUsername: string | null;
  displayName: string;
  slug: string;
  slugClaimedAt: string | null;
}

/** TanStack Query key for the Organiser's pending-Verification queue. */
export const PENDING_VERIFICATIONS_QUERY_KEY = ['organiser', 'verifications'] as const;

/** GET /api/slug/verifications/pending. Throws OrganiserForbiddenError on 401/403. */
export async function fetchPendingVerifications(): Promise<PendingVerification[]> {
  const res = await fetch(`${API_URL}/api/slug/verifications/pending`, {
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
  });
  if (res.status === 401 || res.status === 403) {
    throw new OrganiserForbiddenError();
  }
  if (!res.ok) {
    throw new Error('Could not load pending Personal sites.');
  }
  const body = (await res.json()) as { ok: true; pending: PendingVerification[] };
  return body.pending;
}

async function verificationAction(userId: string, action: 'verify' | 'reject'): Promise<void> {
  const res = await fetch(
    `${API_URL}/api/slug/verifications/${encodeURIComponent(userId)}/${action}`,
    {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
    },
  );
  if (res.status === 401 || res.status === 403) {
    throw new OrganiserForbiddenError();
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new Error(body?.message ?? `Could not ${action} the Personal site.`);
  }
}

/** POST /api/slug/verifications/:id/verify — stamp slug_verified_at. */
export function verifyPersonalSite(userId: string): Promise<void> {
  return verificationAction(userId, 'verify');
}

/** POST /api/slug/verifications/:id/reject — clear slug + slug_claimed_at. */
export function rejectPersonalSite(userId: string): Promise<void> {
  return verificationAction(userId, 'reject');
}

// ---------------------------------------------------------------------------
// Personal-site Draft — the signed-in member's private working copy
// (session-gated; the API only ever resolves the CALLER's own Draft, so no
// member id travels in these calls). The sandboxed preview is not fetched
// here: the My Site page loads it as an iframe straight from
// `${API_URL}/api/site/preview/`.
// ---------------------------------------------------------------------------

/** The two kinds of site file the shared policy admits (mirrors the API). */
export type DraftFileKind = 'text' | 'image';

/** A Draft file as the My Site page renders it (mirrors DraftFileView). */
export interface DraftFile {
  path: string;
  bytes: number;
  contentType: string;
  kind: DraftFileKind;
  /** UTF-8 contents — text files only (images are viewed via the preview URL). */
  content?: string;
}

/** TanStack Query key for the member's own Draft file list. */
export const DRAFT_FILES_QUERY_KEY = ['site', 'draft'] as const;

/** GET /api/site/draft — the signed-in member's own Draft files. Throws on error. */
export async function fetchDraftFiles(): Promise<DraftFile[]> {
  const res = await fetch(`${API_URL}/api/site/draft`, {
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
  });
  if (!res.ok) {
    throw new Error('Could not load your Draft.');
  }
  const body = (await res.json()) as { ok: true; files: DraftFile[] };
  return body.files;
}

export type UploadDraftImageResponse =
  | { ok: true; path: string; bytes: number; contentType: string | null; kind: DraftFileKind }
  | { ok: false; error: string; reasons?: string[]; message?: string };

/**
 * PUT /api/site/draft/files/:path with RAW image bytes (the upload form of the
 * Draft write — text files travel as JSON, images as the request body itself).
 * Resolves to the parsed body (never throws on HTTP status), so the upload
 * control can surface the policy's refusal reasons inline. The server's
 * site-file-policy stays authoritative; the client pre-check only exists for
 * friendlier, faster feedback.
 */
export async function uploadDraftImage(input: {
  path: string;
  bytes: Blob;
}): Promise<UploadDraftImageResponse> {
  try {
    const res = await fetch(`${API_URL}/api/site/draft/files/${encodeURIComponent(input.path)}`, {
      method: 'PUT',
      credentials: 'include',
      body: input.bytes,
    });
    return (await res.json()) as UploadDraftImageResponse;
  } catch {
    return { ok: false, error: 'network', message: 'Could not reach the server. Try again.' };
  }
}

// ---------------------------------------------------------------------------
// Personal-site chat — the AI coach that edits the Draft, plus the prompt
// coach. Session-gated; the transcript is server-side (one per member, capped)
// so it survives device switches. Turns are budgeted server-side; a 429 is the
// friendly out-of-turns state, not an error.
// ---------------------------------------------------------------------------

/** The prompt-coach block: feedback about the PROMPT, never a grade. */
export interface SiteChatCoach {
  worked: string;
  evenBetterIf: string;
}

/** One transcript message as the chat pane renders it (mirrors the API). */
export interface SiteChatMessage {
  role: 'user' | 'assistant';
  content: string;
  /** Present on assistant turns that carried prompt-coach feedback. */
  coach?: SiteChatCoach | null;
}

/** The persisted conversation + the live turn budget. */
export interface SiteChatState {
  messages: SiteChatMessage[];
  turnsRemainingToday: number;
}

/** TanStack Query key for the member's own chat transcript. */
export const SITE_CHAT_QUERY_KEY = ['site', 'chat'] as const;

/** GET /api/site/chat — the persisted transcript + turns left. Throws on error. */
export async function fetchSiteChat(): Promise<SiteChatState> {
  const res = await fetch(`${API_URL}/api/site/chat`, {
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
  });
  if (!res.ok) {
    throw new Error('Could not load your chat.');
  }
  const body = (await res.json()) as { ok: true } & SiteChatState;
  return { messages: body.messages, turnsRemainingToday: body.turnsRemainingToday };
}

export type SendSiteChatResponse =
  | {
      ok: true;
      reply: string;
      coach: SiteChatCoach | null;
      editedPaths: string[];
      refusedEdits: Array<{ path: string; reasons: string[] }>;
      turnsRemainingToday: number;
    }
  | {
      ok: false;
      error: string;
      /** 'burst' | 'daily' on the out-of-turns 429. */
      reason?: string;
      message?: string;
      turnsRemainingToday?: number;
    };

/**
 * POST /api/site/chat — one turn. Resolves to the parsed body (never throws on
 * HTTP status), so the pane can render the friendly out-of-turns 429 inline.
 */
export async function sendSiteChatMessage(input: {
  message: string;
}): Promise<SendSiteChatResponse> {
  try {
    const res = await fetch(`${API_URL}/api/site/chat`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    });
    return (await res.json()) as SendSiteChatResponse;
  } catch {
    return { ok: false, error: 'network', message: 'Could not reach the server. Try again.' };
  }
}

/**
 * POST /api/site/chat/fresh-start — clear the transcript and ONLY the
 * transcript (the Draft is re-sent every turn, so nothing else is lost).
 */
export async function freshStartSiteChat(): Promise<void> {
  const res = await fetch(`${API_URL}/api/site/chat/fresh-start`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
  });
  if (!res.ok) {
    throw new Error('Could not start fresh. Try again.');
  }
}
