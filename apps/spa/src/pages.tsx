import { isSynthetic, type SlugErrorCode, validateSlug } from '@codeclub/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { type FormEvent, useEffect, useState } from 'react';
import { authClient, linkGoogle, signInWithGoogle } from './lib/auth-client';
import { LESSON_PROGRESS_KEY, migratePhase0FromLocalStorage } from './lib/lessons';
import {
  admitMember,
  allowMemberReset,
  API_URL,
  claimPersonalSite,
  completeGoogleUsername,
  fetchMySite,
  fetchOrganiserMembers,
  fetchPendingVerifications,
  fetchRevisionPreviewToken,
  MY_SITE_QUERY_KEY,
  ORGANISER_MEMBERS_QUERY_KEY,
  OrganiserForbiddenError,
  PENDING_VERIFICATIONS_QUERY_KEY,
  type PendingVerification,
  rejectMember,
  rejectPersonalSite,
  requestJoin,
  requestPasswordReset,
  setAccountEmail,
  verifyPersonalSite,
  type OrganiserMember,
} from './lib/api';
import { personalSiteHost, slugReason } from './lib/personal-site';
import { Turnstile } from './lib/turnstile';
import { PublishFeedSection } from './organiser-sites';

/**
 * "Continue with Google" — shared by the sign-in and join surfaces. One button
 * for both: an admitted, Google-linked member is signed in in one step; an
 * unknown identity is routed (via the API callback) to /welcome to pick a
 * username and wait for Admission.
 */
function GoogleButton({ label }: { label: string }) {
  const [pending, setPending] = useState(false);
  async function onClick() {
    setPending(true);
    try {
      await signInWithGoogle();
    } catch {
      // signIn.social redirects the browser; reaching here means it could not
      // start. Re-enable so the visitor can retry.
      setPending(false);
    }
  }
  return (
    <button type="button" className="google-button" onClick={onClick} disabled={pending}>
      {pending ? 'Redirecting…' : label}
    </button>
  );
}

/**
 * /join — request a Crew account. Username + password (+ optional email). The
 * request is inert: it creates a PENDING crew_member and mints no session, so a
 * successful submit tells the visitor they must wait for the Organiser.
 */
export function JoinPage() {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [email, setEmail] = useState('');
  // The Turnstile widget fills this in once the visitor passes the bot check.
  const [turnstileToken, setTurnstileToken] = useState('');
  const join = useMutation({ mutationFn: requestJoin });
  const result = join.data;

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    join.mutate({ username, password, email: email.trim() || undefined, turnstileToken });
  }

  if (result?.ok) {
    return (
      <section>
        <h1>Request received</h1>
        <p>
          Thanks, <strong>{result.username}</strong>. Your request is waiting for the Organiser to
          admit you. Once admitted, you can sign in with your username and password.
        </p>
      </section>
    );
  }

  return (
    <section>
      <div className="eyebrow">Become crew</div>
      <h1>
        Request to <em>join</em>
      </h1>
      <p>Pick a username and password. Email is optional.</p>
      <form className="stack" onSubmit={onSubmit}>
        <label>
          Username
          <input
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
            required
          />
        </label>
        <label>
          Password
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
            required
          />
        </label>
        <label>
          Email (optional)
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
          />
        </label>

        {/* Bot check. Must be solved before the request can be sent. */}
        <Turnstile onToken={setTurnstileToken} onError={() => setTurnstileToken('')} />

        {result && !result.ok && (
          <div className="form-error" role="alert">
            {result.reasons && result.reasons.length > 0 ? (
              <ul>
                {result.reasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            ) : (
              <p>{result.message ?? 'Something went wrong. Please try again.'}</p>
            )}
          </div>
        )}

        <button type="submit" disabled={join.isPending || turnstileToken === ''}>
          {join.isPending ? 'Sending…' : 'Request account'}
        </button>
      </form>

      <div className="auth-divider">or</div>
      <GoogleButton label="Continue with Google" />
      <p className="auth-note">
        Joining with Google still needs the Organiser to admit you before you can sign in.
      </p>
      <p className="auth-note">
        Already a Crew member? <Link to="/signin">Sign in</Link>.
      </p>
    </section>
  );
}

/**
 * /signin — username + password. The Admission gate refuses pending members, so
 * a pending sign-in surfaces the friendly "waiting to be admitted" message here.
 */
export function SignInPage() {
  const navigate = useNavigate();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setPending(true);
    const { error: signInError } = await authClient.signIn.username({ username, password });
    setPending(false);
    if (signInError) {
      setError(signInError.message ?? 'Could not sign in. Check your details.');
      return;
    }
    await navigate({ to: '/' });
  }

  return (
    <section>
      <div className="eyebrow">Welcome back</div>
      <h1>Sign in</h1>
      <form className="stack" onSubmit={onSubmit}>
        <label>
          Username
          <input
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
            required
          />
        </label>
        <label>
          Password
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            required
          />
        </label>
        {error && (
          <div className="form-error" role="alert">
            <p>{error}</p>
          </div>
        )}
        <button type="submit" disabled={pending}>
          {pending ? 'Signing in…' : 'Sign in'}
        </button>
      </form>

      <div className="auth-divider">or</div>
      <GoogleButton label="Sign in with Google" />

      <p className="auth-note">
        <Link to="/reset">Forgotten your password?</Link> Ask the Organiser to allow a reset, then
        set a new one there.
      </p>
      <p className="auth-note">
        New here? <Link to="/join">Request to join</Link>.
      </p>
    </section>
  );
}

/**
 * /welcome — the Google pick-a-username completion step. An unknown Google
 * identity lands here (the API callback redirects after the Admission gate
 * refuses a session): they are a PENDING crew_member with no username yet. They
 * choose a username; the account stays pending until the Organiser admits them.
 *
 * The pending user's id arrives as `?uid=` on the redirect. The real Google
 * OAuth client + the exact post-OAuth redirect carrying that id is a human
 * handoff item; without it we explain that the Google sign-in must be retried.
 */
export function GoogleWelcomePage() {
  const navigate = useNavigate();
  const [params] = useState(() =>
    typeof window === 'undefined'
      ? new URLSearchParams()
      : new URLSearchParams(window.location.search),
  );
  const userId = params.get('uid') ?? '';
  const [username, setUsername] = useState('');
  const complete = useMutation({
    mutationFn: () => completeGoogleUsername({ userId, username }),
  });
  const result = complete.data;

  if (result?.ok) {
    return (
      <section>
        <h1>Almost there, {result.username}</h1>
        {result.admitted ? (
          <>
            <p>Your account is ready. You can sign in with Google now.</p>
            <button type="button" onClick={() => void navigate({ to: '/signin' })}>
              Go to sign in
            </button>
          </>
        ) : (
          <p>
            Your username is saved. Your request is now waiting for the Organiser to admit you. Once
            admitted, sign in with Google in one click.
          </p>
        )}
      </section>
    );
  }

  if (!userId) {
    return (
      <section>
        <h1>Finish signing in with Google</h1>
        <p>
          We could not link your Google sign-in. Please head back and try “Continue with Google”
          again.
        </p>
        <button type="button" onClick={() => void navigate({ to: '/join' })}>
          Back to join
        </button>
      </section>
    );
  }

  return (
    <section>
      <h1>Pick a username</h1>
      <p>Thanks for signing in with Google. Choose a username to finish requesting your account.</p>
      <form
        className="stack"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          complete.mutate();
        }}
      >
        <label>
          Username
          <input
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
            required
          />
        </label>
        {result && !result.ok && (
          <div className="form-error" role="alert">
            {result.reasons && result.reasons.length > 0 ? (
              <ul>
                {result.reasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            ) : (
              <p>{result.message ?? 'Could not save your username. Please try again.'}</p>
            )}
          </div>
        )}
        <button type="submit" disabled={complete.isPending}>
          {complete.isPending ? 'Saving…' : 'Continue'}
        </button>
      </form>
    </section>
  );
}

/**
 * /reset — public, email-free password reset, keyed by username. A SIGNED-OUT
 * member sets their OWN new password here. It only works while the Organiser has
 * opened a reset window (the API enforces the 5-minute gate); outside a window
 * the API refuses and we show the "ask the Organiser" message it returns. No
 * email link is ever sent, and the Organiser never sees or sets the password.
 */
export function ResetPage() {
  const navigate = useNavigate();
  const [username, setUsername] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const reset = useMutation({ mutationFn: requestPasswordReset });
  const result = reset.data;

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    reset.mutate({ username: username.trim(), newPassword });
  }

  if (result?.ok) {
    return (
      <section>
        <h1>Password updated</h1>
        <p>Your new password is set. You can sign in with it now.</p>
        <button type="button" onClick={() => void navigate({ to: '/signin' })}>
          Go to sign in
        </button>
      </section>
    );
  }

  return (
    <section>
      <div className="eyebrow">Password reset</div>
      <h1>Reset your password</h1>
      <p>
        Ask the Organiser to allow a reset for you. Then, within 5 minutes, set a new password
        below.
      </p>
      <form className="stack" onSubmit={onSubmit}>
        <label>
          Username
          <input
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
            required
          />
        </label>
        <label>
          New password
          <input
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            autoComplete="new-password"
            required
          />
        </label>
        {result && !result.ok && (
          <div className="form-error" role="alert">
            <p>{result.message ?? 'Could not reset your password. Please try again.'}</p>
          </div>
        )}
        <button type="submit" disabled={reset.isPending}>
          {reset.isPending ? 'Saving…' : 'Set new password'}
        </button>
      </form>
    </section>
  );
}

/**
 * / — the gated dashboard. Reachable only with a session (the route guard
 * redirects to /signin otherwise). Lessons + the AI coach land here in later
 * slices.
 */
export function DashboardPage() {
  const queryClient = useQueryClient();
  const { data } = authClient.useSession();
  const who = data?.user.displayUsername ?? data?.user.username ?? data?.user.name;

  // Fire the one-time localStorage migration on dashboard load when signed in
  // (the contract allows it here or on the lessons index). Idempotent: the
  // persisted flag guards across sessions, an in-flight guard within one.
  useEffect(() => {
    void migratePhase0FromLocalStorage().then((migrated) => {
      if (migrated) {
        void queryClient.invalidateQueries({ queryKey: LESSON_PROGRESS_KEY });
      }
    });
  }, [queryClient]);

  return (
    <section>
      <div className="eyebrow">Your dashboard</div>
      <h1>
        Welcome
        {who ? (
          <>
            , <em>{who}</em>
          </>
        ) : null}
      </h1>
      <p>You are admitted and signed in. Head to your lessons to keep building your game.</p>
      <p>
        <Link className="cta-link" to="/lessons">
          Go to lessons →
        </Link>
      </p>
    </section>
  );
}

/**
 * The claim form for a member with no slug yet — the standalone "dibs on a
 * name" path (claiming is instant and unreviewed; publishing happens from My
 * Site). Validates live with the SAME shared slug-policy the API enforces, so
 * the feedback matches the server, and previews the resulting
 * `<slug>.codeclub.wales` host. The server stays authoritative — it owns the
 * uniqueness check the browser cannot do — so a "taken" name surfaces from
 * the response.
 */
function ClaimPersonalSiteForm({ onClaimed }: { onClaimed: () => void }) {
  const [slug, setSlug] = useState('');
  const claim = useMutation({
    mutationFn: claimPersonalSite,
    onSuccess: (res) => {
      if (res.ok) onClaimed();
    },
  });
  const result = claim.data;

  const validation = slug.trim() !== '' ? validateSlug(slug) : null;
  const liveErrors = validation && !validation.ok ? validation.errors : [];
  const preview = validation?.ok ? validation.value : null;
  const canSubmit = validation?.ok === true && !claim.isPending;

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (validation?.ok) claim.mutate({ slug });
  }

  return (
    <form className="stack" onSubmit={onSubmit}>
      <label>
        Personal-site name
        <input
          value={slug}
          onChange={(e) => setSlug(e.target.value)}
          autoComplete="off"
          placeholder="my-cool-game"
          required
        />
      </label>

      {preview && (
        <p className="auth-note">
          Your site will live at <strong>{personalSiteHost(preview)}</strong>.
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

      {result && !result.ok && (
        <div className="form-error" role="alert">
          {result.reasons && result.reasons.length > 0 ? (
            <ul>
              {result.reasons.map((code) => (
                <li key={code}>{slugReason(code as SlugErrorCode)}</li>
              ))}
            </ul>
          ) : (
            <p>{result.message ?? 'Could not claim that name. Please try another.'}</p>
          )}
        </div>
      )}

      <button type="submit" disabled={!canSubmit}>
        {claim.isPending ? 'Claiming…' : 'Claim my site'}
      </button>
    </form>
  );
}

/**
 * The "Personal site" section on the account page. The four lifecycle states:
 *   unclaimed              → the claim form ("dibs on a name" — instant)
 *   building               → name claimed; publish from My Site when ready
 *   awaiting_verification  → first Publish waiting for the Organiser's review
 *   live                   → on the air, with a link to <slug>.codeclub.wales
 */
function PersonalSiteSection() {
  const queryClient = useQueryClient();
  const siteQuery = useQuery({
    queryKey: MY_SITE_QUERY_KEY,
    queryFn: fetchMySite,
    retry: false,
  });

  if (siteQuery.isPending) {
    return (
      <>
        <h2>Personal site</h2>
        <p>Loading…</p>
      </>
    );
  }
  if (siteQuery.error) {
    return (
      <>
        <h2>Personal site</h2>
        <p>Could not load your Personal site. Please try again.</p>
      </>
    );
  }

  const site = siteQuery.data;

  if (site.status === 'live' && site.slug) {
    const host = personalSiteHost(site.slug);
    return (
      <>
        <h2>Personal site</h2>
        <p>
          Your Personal site is live at{' '}
          <a href={`https://${host}`} target="_blank" rel="noreferrer">
            {host}
          </a>
          . Publish again from <Link to="/my-site">My Site</Link> whenever you make changes.
        </p>
      </>
    );
  }

  if (site.status === 'awaiting_verification' && site.slug) {
    return (
      <>
        <h2>Personal site</h2>
        <p>
          You published <strong>{personalSiteHost(site.slug)}</strong>. It is waiting for the
          Organiser to verify it before it goes live. You can keep building on{' '}
          <Link to="/my-site">My Site</Link> in the meantime.
        </p>
      </>
    );
  }

  if (site.status === 'building' && site.slug) {
    return (
      <>
        <h2>Personal site</h2>
        <p>
          Your name is claimed: <strong>{personalSiteHost(site.slug)}</strong>. Build your site on{' '}
          <Link to="/my-site">My Site</Link> and hit Publish when it is ready — the Organiser
          verifies your first Publish before it goes live.
        </p>
      </>
    );
  }

  return (
    <>
      <h2>Personal site</h2>
      <p>
        Claim a name for your Personal site — it is yours straight away. When your site is ready,
        publish it from <Link to="/my-site">My Site</Link>; the Organiser verifies your first
        Publish before it goes live at <strong>your-name.codeclub.wales</strong>.
      </p>
      <ClaimPersonalSiteForm
        onClaimed={() => {
          void queryClient.invalidateQueries({ queryKey: MY_SITE_QUERY_KEY });
        }}
      />
    </>
  );
}

/**
 * /account — signed-in account settings. Two self-service actions:
 *  1. Set/replace the contact email (NO verification). A username-only join gets
 *     a synthetic placeholder email; this page flags it as a placeholder and
 *     lets the member save a real address. Sign-in is by username, so the email
 *     is purely contact metadata.
 *  2. Link Google to this account. After linking, the member can sign in with
 *     EITHER their password or Google and reach this same account. (Distinct
 *     from the sign-in/join Google button, which starts a NEW pending join.)
 */
export function AccountPage() {
  const { data, refetch } = authClient.useSession();
  const currentEmail = data?.user.email ?? '';
  const usingPlaceholder = currentEmail !== '' && isSynthetic(currentEmail);

  const [email, setEmail] = useState('');
  const saveEmail = useMutation({
    mutationFn: setAccountEmail,
    onSuccess: async (res) => {
      if (res.ok) {
        setEmail('');
        // Refresh the session so the displayed "current email" updates.
        await refetch();
      }
    },
  });
  const emailResult = saveEmail.data;

  const [linkPending, setLinkPending] = useState(false);
  async function onLinkGoogle() {
    setLinkPending(true);
    try {
      await linkGoogle();
    } catch {
      // linkSocial redirects the browser; reaching here means it could not
      // start. Re-enable so the member can retry.
      setLinkPending(false);
    }
  }

  function onSubmitEmail(event: FormEvent) {
    event.preventDefault();
    saveEmail.mutate({ email: email.trim() });
  }

  return (
    <section>
      <div className="eyebrow">Your account</div>
      <h1>Settings</h1>

      <h2>Email</h2>
      <p>
        Your email is optional contact info. You sign in with your username — we never send email or
        ask you to verify an address.
      </p>
      <p>
        Current email: <strong>{currentEmail || 'none'}</strong>{' '}
        {usingPlaceholder && <span className="muted">(a placeholder — set a real one below)</span>}
      </p>
      <form className="stack" onSubmit={onSubmitEmail}>
        <label>
          New email
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            required
          />
        </label>
        {emailResult && !emailResult.ok && (
          <div className="form-error" role="alert">
            <p>{emailResult.message ?? 'Could not save your email. Please try again.'}</p>
          </div>
        )}
        {emailResult?.ok && (
          <p className="auth-note">Saved. Your email is now {emailResult.email}.</p>
        )}
        <button type="submit" disabled={saveEmail.isPending}>
          {saveEmail.isPending ? 'Saving…' : 'Save email'}
        </button>
      </form>

      <h2>Sign-in methods</h2>
      <p>
        Link Google to sign in with one click. Your username and password keep working too — both
        reach this same account.
      </p>
      <button type="button" className="google-button" onClick={onLinkGoogle} disabled={linkPending}>
        {linkPending ? 'Redirecting…' : 'Link Google'}
      </button>

      <PersonalSiteSection />

      <h2>Organiser</h2>
      <p>
        Running the club? Admission, password resets and Personal-site Verification live in the
        Organiser area. It only opens for the Organiser — everyone else is sent back to their
        dashboard.
      </p>
      <p>
        <Link className="cta-link" to="/organiser">
          Open the Organiser area →
        </Link>
      </p>
    </section>
  );
}

function memberLabel(member: OrganiserMember): string {
  return member.displayUsername ?? member.username ?? member.displayName;
}

/** Is a reset window currently open for this member (a future closing instant)? */
function resetWindowOpen(member: OrganiserMember): boolean {
  return (
    member.resetAllowedUntil !== null && new Date(member.resetAllowedUntil).getTime() > Date.now()
  );
}

function verificationLabel(claim: PendingVerification): string {
  return claim.displayUsername ?? claim.username ?? claim.displayName;
}

/**
 * The Personal-site Verification queue on the Organiser page, fed by PENDING
 * Revisions (a member's first Publish — or the first after a trust reset).
 * The Organiser reviews the FROZEN Revision — name and content together — in
 * an embedded sandboxed preview (the Revision preview gate; the iframe's
 * sandbox attribute matches the API's CSP, so the kid's scripts run as an
 * opaque origin with no reach into the Organiser's session), with Verify /
 * Reject right on the preview. Verify puts the Revision live; Reject refuses
 * the CONTENT and keeps the name — the member returns to the editor with
 * their Draft intact. This is Verification, never approval or moderation.
 */
function VerificationSection() {
  const queryClient = useQueryClient();
  const pendingQuery = useQuery({
    queryKey: PENDING_VERIFICATIONS_QUERY_KEY,
    queryFn: fetchPendingVerifications,
    retry: false,
  });

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: PENDING_VERIFICATIONS_QUERY_KEY });
  const verify = useMutation({ mutationFn: verifyPersonalSite, onSuccess: refresh });
  const reject = useMutation({ mutationFn: rejectPersonalSite, onSuccess: refresh });
  const busy = verify.isPending || reject.isPending;

  if (pendingQuery.isPending) {
    return (
      <>
        <h2>Personal site Verification</h2>
        <p>Loading pending Publishes…</p>
      </>
    );
  }
  if (pendingQuery.error) {
    return (
      <>
        <h2>Personal site Verification</h2>
        <p>Could not load pending Personal sites. Please try again.</p>
      </>
    );
  }

  const pending = pendingQuery.data;
  const actionError = verify.error ?? reject.error;

  return (
    <>
      <h2>Personal site Verification ({pending.length})</h2>
      {actionError && (
        <div className="form-error" role="alert">
          <p>{actionError.message}</p>
        </div>
      )}
      {pending.length === 0 ? (
        <p>No Personal sites are waiting for Verification.</p>
      ) : (
        <ul className="verification-list">
          {pending.map((claim) => (
            <li key={claim.userId} className="verification-card">
              <div className="verification-head">
                <span className="member-name">
                  <strong>{verificationLabel(claim)}</strong>
                  <span className="muted">{personalSiteHost(claim.slug)}</span>
                </span>
                <div className="member-actions">
                  <button type="button" disabled={busy} onClick={() => verify.mutate(claim.userId)}>
                    Verify
                  </button>
                  <button
                    type="button"
                    className="danger"
                    disabled={busy}
                    onClick={() => reject.mutate(claim.userId)}
                  >
                    Reject
                  </button>
                </div>
              </div>
              <RevisionPreviewFrame
                revisionId={claim.revisionId}
                title={`Pending Personal site: ${personalSiteHost(claim.slug)}`}
              />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/**
 * One frozen Revision in a sandboxed preview iframe. The preview URLs carry a
 * minted token (Organiser-gated mint) because the sandbox's opaque origin
 * sends no cookies — the token rides the path, so every relative link and
 * subresource inside the Revision inherits it.
 */
function RevisionPreviewFrame({ revisionId, title }: { revisionId: string; title: string }) {
  // staleTime sits under the server's 1-hour token TTL, so a queue left open
  // for a long review session re-fetches a live token on the next render.
  const tokenQuery = useQuery({
    queryKey: ['site', 'revision-preview-token', revisionId],
    queryFn: () => fetchRevisionPreviewToken(revisionId),
    retry: false,
    staleTime: 45 * 60 * 1000,
  });

  if (!tokenQuery.data) {
    return (
      <p className="muted">
        {tokenQuery.error
          ? 'Could not open this preview. Reload to try again.'
          : 'Opening preview…'}
      </p>
    );
  }
  return (
    <iframe
      className="verification-preview-frame"
      src={`${API_URL}/api/site/revisions/${encodeURIComponent(revisionId)}/preview/${tokenQuery.data}/`}
      // Matches the API's Content-Security-Policy: sandbox allow-scripts.
      // NO allow-same-origin: the frozen Revision runs as an opaque origin.
      sandbox="allow-scripts"
      title={title}
    />
  );
}

/**
 * /organiser — the Organiser area. Lists the pending queue and the active
 * members, with admit/reject controls. The route's beforeLoad redirects any
 * non-Organiser away; should one still reach here (e.g. a transient), the API
 * answers 403 and we render an "Organisers only" panel instead of controls.
 */
export function OrganiserPage() {
  const queryClient = useQueryClient();
  const membersQuery = useQuery({
    queryKey: ORGANISER_MEMBERS_QUERY_KEY,
    queryFn: fetchOrganiserMembers,
    retry: false,
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: ORGANISER_MEMBERS_QUERY_KEY });
  const admit = useMutation({ mutationFn: admitMember, onSuccess: refresh });
  const reject = useMutation({ mutationFn: rejectMember, onSuccess: refresh });
  const allowReset = useMutation({ mutationFn: allowMemberReset, onSuccess: refresh });
  const busy = admit.isPending || reject.isPending || allowReset.isPending;

  if (membersQuery.isPending) {
    return (
      <section>
        <h1>Organiser</h1>
        <p>Loading members…</p>
      </section>
    );
  }

  if (membersQuery.error) {
    if (membersQuery.error instanceof OrganiserForbiddenError) {
      return (
        <section>
          <h1>Organiser</h1>
          <p>This area is for Organisers only.</p>
        </section>
      );
    }
    return (
      <section>
        <h1>Organiser</h1>
        <p>Could not load members. Please try again.</p>
      </section>
    );
  }

  const members = membersQuery.data;
  const pending = members.filter((m) => m.status === 'pending');
  const active = members.filter((m) => m.status === 'active');
  const actionError = admit.error ?? reject.error ?? allowReset.error;

  return (
    <section className="organiser">
      <div className="eyebrow">Club admin</div>
      <h1>Organiser</h1>
      <p>
        Admit people who have requested to join, reject a request to free the username, or allow a
        member a 5-minute window to set a new password.
      </p>

      {actionError && (
        <div className="form-error" role="alert">
          <p>{actionError.message}</p>
        </div>
      )}

      <h2>Pending requests ({pending.length})</h2>
      {pending.length === 0 ? (
        <p>No one is waiting to be admitted.</p>
      ) : (
        <ul className="member-list">
          {pending.map((member) => (
            <li key={member.userId} className="member-row">
              <span className="member-name">
                <strong>{memberLabel(member)}</strong>
              </span>
              <div className="member-actions">
                <button type="button" disabled={busy} onClick={() => admit.mutate(member.userId)}>
                  Admit
                </button>
                <button
                  type="button"
                  className="danger"
                  disabled={busy}
                  onClick={() => reject.mutate(member.userId)}
                >
                  Reject
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <h2>Active members ({active.length})</h2>
      {active.length === 0 ? (
        <p>No active members yet.</p>
      ) : (
        <ul className="member-list">
          {active.map((member) => (
            <li key={member.userId} className="member-row">
              <span className="member-name">
                <strong>{memberLabel(member)}</strong>
                {member.isOrganiser && <span className="badge">Organiser</span>}
                {resetWindowOpen(member) && <span className="badge">Reset window open</span>}
              </span>
              <div className="member-actions">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => allowReset.mutate(member.userId)}
                >
                  Allow reset
                </button>
                {!member.isOrganiser && (
                  <button
                    type="button"
                    className="danger"
                    disabled={busy}
                    onClick={() => reject.mutate(member.userId)}
                  >
                    Reject
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      <VerificationSection />

      <PublishFeedSection />
    </section>
  );
}
