import type { QueryClient } from '@tanstack/react-query';
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  ErrorComponent,
  type ErrorComponentProps,
  Link,
  Outlet,
  redirect,
  useLocation,
  useNavigate,
  useRouter,
} from '@tanstack/react-router';
import { useState } from 'react';
import {
  fetchOrganiserMembers,
  ORGANISER_MEMBERS_QUERY_KEY,
  OrganiserForbiddenError,
} from './lib/api';
import { authClient, type AuthClient } from './lib/auth-client';
import { queryClient } from './lib/query';
import { GrillMeLesson } from './lessons/grill-me';
import { LessonsIndexPage } from './lessons/lessons-index';
import { QuestionCardsLesson } from './lessons/question-cards';
import { MySitePage } from './my-site';
import {
  AccountPage,
  DashboardPage,
  GoogleWelcomePage,
  JoinPage,
  OrganiserPage,
  ResetPage,
  SignInPage,
} from './pages';

export interface RouterContext {
  auth: AuthClient;
  queryClient: QueryClient;
}

/**
 * Thrown by the session guards when the API cannot be reached at all (offline,
 * DNS, server down). Rendered by AppErrorBoundary as a friendly retry state
 * instead of the default "Something went wrong!" boundary. A guard must NOT
 * redirect to /signin on this: the member may well hold a valid session — the
 * network failed, not the sign-in.
 */
class ServerUnreachableError extends Error {
  constructor(cause: unknown) {
    super('Could not reach the server.', { cause });
    this.name = 'ServerUnreachableError';
  }
}

/** getSession for the guards: network-level failures become typed, render-able. */
async function getSessionOrUnreachable(auth: AuthClient) {
  try {
    return await auth.getSession();
  } catch (cause) {
    throw new ServerUnreachableError(cause);
  }
}

/**
 * Auth guard: redirect to /signin when there is no session. Attached to the
 * authenticated areas (dashboard, organiser, account). Later slices refine this
 * (e.g. caching the session via TanStack Query, and an Organiser-only check).
 */
async function requireSession({ context }: { context: RouterContext }): Promise<void> {
  const session = await getSessionOrUnreachable(context.auth);
  if (!session.data) {
    throw redirect({ to: '/signin' });
  }
}

/**
 * Organiser guard: the authoritative gate is the API (403 to non-Organisers).
 * Here we make the area unreachable in the SPA too — redirect anonymous callers
 * to /signin, and signed-in non-Organisers (whom the members fetch refuses with
 * an OrganiserForbiddenError) to the dashboard. On success we prime the query
 * cache so the page renders without a second fetch.
 */
async function requireOrganiser({ context }: { context: RouterContext }): Promise<void> {
  const session = await getSessionOrUnreachable(context.auth);
  if (!session.data) {
    throw redirect({ to: '/signin' });
  }
  try {
    const members = await fetchOrganiserMembers();
    context.queryClient.setQueryData(ORGANISER_MEMBERS_QUERY_KEY, members);
  } catch (err) {
    if (err instanceof OrganiserForbiddenError) {
      throw redirect({ to: '/' });
    }
    // Transient/network error: let the page's own query surface it.
  }
}

/**
 * Route-level error boundary (the router's default for every route). A
 * ServerUnreachableError gets the friendly copy the join/reset forms already
 * use for network failure, plus a retry that re-runs the guards in place —
 * no full reload, no lost URL. Anything else keeps today's behavior (the
 * library's default boundary), so real bugs still look like bugs.
 */
function AppErrorBoundary({ error }: ErrorComponentProps) {
  const router = useRouter();
  if (error instanceof ServerUnreachableError) {
    return (
      <section>
        <h1>Could not reach the server</h1>
        <p>Check your connection, then try again.</p>
        <button type="button" onClick={() => void router.invalidate()}>
          Try again
        </button>
      </section>
    );
  }
  return <ErrorComponent error={error} />;
}

function SignOutButton() {
  const navigate = useNavigate();
  const [pending, setPending] = useState(false);
  async function onSignOut() {
    setPending(true);
    try {
      await authClient.signOut();
      await navigate({ to: '/signin' });
    } finally {
      setPending(false);
    }
  }
  return (
    <button type="button" onClick={() => void onSignOut()} disabled={pending}>
      {pending ? 'Signing out…' : 'Sign out'}
    </button>
  );
}

/**
 * The shell chrome. The nav is session-aware and deliberately lean: signed out
 * it offers Sign in + Join; signed in it offers Dashboard / Lessons / Settings
 * and a Sign out. Password reset is linked from the sign-in page, and the
 * Organiser area from the Settings page — neither earns a permanent nav slot.
 */
function RootLayout() {
  const { data: session, isPending } = authClient.useSession();
  const { pathname } = useLocation();

  // Lesson pages are full-bleed experiences that render their own brand
  // header (with a route back to /lessons) — the shell chrome steps aside so
  // the two headers never stack.
  if (pathname.startsWith('/lessons/')) {
    return (
      <main className="app-main">
        <Outlet />
      </main>
    );
  }

  return (
    <div className="app-shell">
      <div className="grain" />
      <header className="app-nav">
        <Link className="logo" to="/">
          <span className="flag">🏴󠁧󠁢󠁷󠁬󠁳󠁿</span>Code Club Wales
        </Link>
        <nav>
          {!isPending &&
            (session ? (
              <>
                <Link to="/" activeOptions={{ exact: true }} activeProps={{ className: 'active' }}>
                  Dashboard
                </Link>
                <Link to="/lessons" activeProps={{ className: 'active' }}>
                  Lessons
                </Link>
                <Link to="/my-site" activeProps={{ className: 'active' }}>
                  My Site
                </Link>
                <Link to="/account" activeProps={{ className: 'active' }}>
                  Settings
                </Link>
                <SignOutButton />
              </>
            ) : (
              <>
                <Link to="/signin" activeProps={{ className: 'active' }}>
                  Sign in
                </Link>
                <Link className="cta" to="/join">
                  Join
                </Link>
              </>
            ))}
        </nav>
      </header>
      <main className="app-main">
        <Outlet />
      </main>
      <footer className="app-foot">
        <span>Code Club Wales · 2026</span>
        <span className="made">made with care in Wales ✶</span>
      </footer>
    </div>
  );
}

const rootRoute = createRootRouteWithContext<RouterContext>()({
  component: RootLayout,
});

const dashboardRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  beforeLoad: requireSession,
  component: DashboardPage,
});

const signinRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/signin',
  component: SignInPage,
});

const joinRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/join',
  component: JoinPage,
});

const organiserRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/organiser',
  beforeLoad: requireOrganiser,
  component: OrganiserPage,
});

// Public (no session guard): a signed-out member resets via the Organiser-opened
// window. The window, enforced server-side, is the gate — not a session.
const resetRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/reset',
  component: ResetPage,
});

// Public (no session guard): the Google pick-a-username completion step. The
// person has no session yet (the Admission gate refused one); eligibility is
// enforced server-side at /api/google/complete.
const welcomeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/welcome',
  component: GoogleWelcomePage,
});

const accountRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/account',
  beforeLoad: requireSession,
  component: AccountPage,
});

// The lessons index — session-gated like the dashboard. Lists available lessons
// with each one's progress state.
const lessonsIndexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/lessons',
  beforeLoad: requireSession,
  component: LessonsIndexPage,
});

// The Question Cards lesson itself, behind the same session guard.
const questionCardsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/lessons/phase-0-question-cards',
  beforeLoad: requireSession,
  component: QuestionCardsLesson,
});

// The Grill Me lesson (the AI coach interview + game plan), same session guard.
const grillMeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/lessons/phase-1-grill-me',
  beforeLoad: requireSession,
  component: GrillMeLesson,
});

// My Site — the member's window onto their Draft (file list, read-only code
// view, sandboxed preview). Session-gated like the dashboard.
const mySiteRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/my-site',
  beforeLoad: requireSession,
  component: MySitePage,
});

const routeTree = rootRoute.addChildren([
  dashboardRoute,
  signinRoute,
  joinRoute,
  organiserRoute,
  resetRoute,
  welcomeRoute,
  accountRoute,
  lessonsIndexRoute,
  questionCardsRoute,
  grillMeRoute,
  mySiteRoute,
]);

export const router = createRouter({
  routeTree,
  context: { auth: authClient, queryClient },
  defaultPreload: 'intent',
  defaultErrorComponent: AppErrorBoundary,
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
