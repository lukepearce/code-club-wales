import './grill-me.css';

import { LESSON_IDS, LESSON_TYPES } from '@codeclub/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import {
  fetchLessonProgress,
  LESSON_PROGRESS_KEY,
  lessonProgressDetailKey,
  migratePhase1FromLocalStorage,
  saveLessonProgress,
} from '../lib/lessons';
import { callGrill, GrillUnauthorizedError } from '../lib/grill';
import {
  buildStandaloneHTML,
  type GamePlan,
  parsePlan,
  planFileSlug,
  planInnerHTML,
  type PlanState,
} from './grill-plan';

/**
 * Phase 1 · Grill Me — a faithful React port of the self-contained
 * apps/web/lessons/phase-1-grill-me.html: the same intake → interview → game-plan
 * flow, powered by the AI coach at POST /api/grill. Two things change from the
 * static page:
 *  - The Phase 0 answers are read from the server (GET the question-cards row),
 *    not localStorage, with the paste/describe box as the fallback when absent.
 *  - The session ({ name, qa, messages, plan, planRaw }) is persisted to
 *    lesson_progress 'phase-1-grill-me' via a debounced PUT (completed:true when
 *    the game plan is generated), replacing the localStorage save. The legacy
 *    'codeclub-phase1-grill-solo' key is migrated once on load per the contract.
 *
 * The Game Plan poster (build/print/download) reuses the ported pure template
 * functions in grill-plan.ts, which HTML-escape every model/user value — that is
 * what makes rendering the poster HTML string safe.
 */

// Plain-text map of the Question Cards questions, keyed by the id the phase-0
// lesson stores. Ported verbatim so a hydrated card answer reads back as its
// human question.
const QTEXT: Record<string, string> = {
  b1: 'If your game could have ONE OP thing in it, what would it be?',
  b2: 'If a YouTuber made a video about your game, what would the thumbnail be?',
  c1: 'If your game only had ONE button, what does it do?',
  c2: "What's the smallest version of your game you could build?",
  c3: "Take away your favourite thing in the game. Is what's left still fun?",
  d1: 'What can the player DO in your game? Name 3 things.',
  d2: "What's the worst thing that can happen to a player?",
  d3: "What's the difference between a brand new player and someone who's grinded for hours?",
  s1: 'What if two players try to do the same thing at the same time?',
  s2: 'What if a player goes AFK? What happens?',
  s3: 'What if a 5-year-old played your game? What would they not understand?',
  b4: 'How should playing your game make someone FEEL?',
  d4: 'How does a player WIN your game? Or does it just go on forever?',
  c4: 'If your game only had ONE level or area, what would happen in it?',
  s4: 'What if someone tries to CHEAT in your game? What would they try?',
  b5: "What's the best thing about playing your game with your mates?",
  d5: 'What does grinding get you in your game? And what do you spend it on?',
  c5: 'If your game had ONE legendary item, what would it be?',
};

const GRILL_ID = LESSON_IDS.grillMe;
const GRILL_TYPE = LESSON_TYPES.grillMe;
const CARDS_ID = LESSON_IDS.questionCards;

interface QaPair {
  q: string;
  a: string;
}
interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

/** The persisted payload shape (what a PUT replaces and a GET hydrates). */
interface SessionState {
  name: string;
  qa: QaPair[];
  messages: ChatMessage[];
  plan: GamePlan | null;
  planRaw: string;
}

type Panel = 'intakeSaved' | 'intakePaste' | 'chat' | 'spec';

const EMPTY: SessionState = { name: '', qa: [], messages: [], plan: null, planRaw: '' };

/** Normalise a hydrated grill payload (server row, or migrated legacy snapshot). */
function extractSession(payload: Record<string, unknown> | null): SessionState {
  if (!payload) return { ...EMPTY };
  const name = typeof payload.name === 'string' ? payload.name : '';
  const qa = Array.isArray(payload.qa)
    ? payload.qa
        .filter((p): p is Record<string, unknown> => typeof p === 'object' && p !== null)
        .map((p) => ({ q: String(p.q ?? ''), a: String(p.a ?? '') }))
    : [];
  const messages = Array.isArray(payload.messages)
    ? payload.messages
        .filter(
          (m): m is ChatMessage =>
            typeof m === 'object' &&
            m !== null &&
            ((m as ChatMessage).role === 'user' || (m as ChatMessage).role === 'assistant') &&
            typeof (m as ChatMessage).content === 'string',
        )
        .map((m) => ({ role: m.role, content: m.content }))
    : [];
  const plan =
    payload.plan && typeof payload.plan === 'object' && !Array.isArray(payload.plan)
      ? (payload.plan as unknown as GamePlan)
      : null;
  const planRaw = typeof payload.planRaw === 'string' ? payload.planRaw : '';
  return { name, qa, messages, plan, planRaw };
}

/** Derive the intake recap ({ name, qa }) from a hydrated phase-0 card payload. */
function extractCards(payload: Record<string, unknown> | null): { name: string; qa: QaPair[] } {
  if (!payload) return { name: '', qa: [] };
  const name = typeof payload.name === 'string' ? payload.name.trim() : '';
  const answers = Array.isArray(payload.answers) ? payload.answers : [];
  const qa = answers
    .filter((a): a is Record<string, unknown> => typeof a === 'object' && a !== null)
    .filter(
      (a) =>
        String(a.answer ?? '').trim() &&
        typeof a.questionId === 'string' &&
        QTEXT[a.questionId as string],
    )
    .map((a) => ({ q: QTEXT[a.questionId as string]!, a: String(a.answer).trim() }));
  return { name, qa };
}

function toPayload(s: SessionState): Record<string, unknown> {
  return { name: s.name, qa: s.qa, messages: s.messages, plan: s.plan, planRaw: s.planRaw };
}

function planStateOf(s: SessionState): PlanState {
  return { name: s.name, plan: s.plan, planRaw: s.planRaw };
}

export function GrillMeLesson() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  // --- one-time legacy migration, then server hydration --------------------
  const [migrationSettled, setMigrationSettled] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void migratePhase1FromLocalStorage()
      .then((migrated) => {
        if (migrated) void queryClient.invalidateQueries({ queryKey: LESSON_PROGRESS_KEY });
      })
      .finally(() => {
        if (!cancelled) setMigrationSettled(true);
      });
    return () => {
      cancelled = true;
    };
  }, [queryClient]);

  const grillQuery = useQuery({
    queryKey: lessonProgressDetailKey(GRILL_ID),
    queryFn: () => fetchLessonProgress(GRILL_ID),
    enabled: migrationSettled,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  const cardsQuery = useQuery({
    queryKey: lessonProgressDetailKey(CARDS_ID),
    queryFn: () => fetchLessonProgress(CARDS_ID),
    enabled: migrationSettled,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });

  const [state, setState] = useState<SessionState>(EMPTY);
  const [panel, setPanel] = useState<Panel>('chat');
  const [hydrated, setHydrated] = useState(false);
  const [busy, setBusy] = useState(false);
  const [chatError, setChatError] = useState('');
  const [pasteName, setPasteName] = useState('');
  const [pasteBox, setPasteBox] = useState('');
  const [composer, setComposer] = useState('');

  const stateRef = useRef(state);
  const hydratedRef = useRef(false);
  const completedRef = useRef(false);
  const saveTimer = useRef<number | null>(null);
  const chatLogRef = useRef<HTMLDivElement>(null);
  const pasteBoxRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  function apply(next: SessionState) {
    stateRef.current = next;
    setState(next);
  }

  // --- persistence ---------------------------------------------------------

  const saveMutation = useMutation({
    mutationFn: saveLessonProgress,
    onSuccess: (row) => {
      queryClient.setQueryData(lessonProgressDetailKey(GRILL_ID), row);
      if (row.completedAt && !completedRef.current) {
        completedRef.current = true;
        void queryClient.invalidateQueries({ queryKey: LESSON_PROGRESS_KEY });
      }
    },
  });

  function persist(next: SessionState, completed?: boolean) {
    saveMutation.mutate({
      lessonId: GRILL_ID,
      lessonType: GRILL_TYPE,
      payload: toPayload(next),
      completed,
    });
  }

  function clearPendingTimer() {
    if (saveTimer.current !== null) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
  }

  function scheduleSave() {
    if (!hydratedRef.current) return;
    if (saveTimer.current !== null) clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      saveTimer.current = null;
      persist(stateRef.current);
    }, 800);
  }

  // Flush any pending debounced save on unmount so navigating away mid-debounce
  // never loses the last turn.
  useEffect(() => {
    return () => {
      if (saveTimer.current !== null) {
        clearTimeout(saveTimer.current);
        saveTimer.current = null;
        if (hydratedRef.current) {
          void saveLessonProgress({
            lessonId: GRILL_ID,
            lessonType: GRILL_TYPE,
            payload: toPayload(stateRef.current),
          });
        }
      }
    };
  }, []);

  // --- hydrate once --------------------------------------------------------
  useEffect(() => {
    if (hydratedRef.current) return;
    if (!migrationSettled) return;
    if (!grillQuery.isSuccess) return;

    const grillRow = grillQuery.data;
    const saved = extractSession(grillRow?.payload ?? null);
    const done = grillRow?.completedAt != null;

    // Resume an existing session (transcript in progress, or a finished plan).
    if (saved.messages.length > 0 || saved.plan || saved.planRaw) {
      apply(saved);
      completedRef.current = done;
      setPanel(saved.plan || saved.planRaw ? 'spec' : 'chat');
      hydratedRef.current = true;
      setHydrated(true);
      return;
    }

    // Fresh session: derive the intake from the phase-0 cards (wait for them to
    // settle — success or error). No cards → the paste/describe fallback.
    if (!(cardsQuery.isSuccess || cardsQuery.isError)) return;
    const cards = cardsQuery.isSuccess
      ? extractCards(cardsQuery.data?.payload ?? null)
      : { name: '', qa: [] };
    const base: SessionState = {
      name: cards.name,
      qa: cards.qa,
      messages: [],
      plan: null,
      planRaw: '',
    };
    apply(base);
    completedRef.current = done;
    setPanel(cards.qa.length > 0 ? 'intakeSaved' : 'intakePaste');
    hydratedRef.current = true;
    setHydrated(true);
  }, [
    migrationSettled,
    grillQuery.isSuccess,
    grillQuery.data,
    cardsQuery.isSuccess,
    cardsQuery.isError,
    cardsQuery.data,
  ]);

  // Keep the chat scrolled to the latest turn.
  useEffect(() => {
    if (panel !== 'chat') return;
    const el = chatLogRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [state.messages, busy, panel]);

  // --- interview flow ------------------------------------------------------

  function handleGrillError(err: unknown) {
    if (err instanceof GrillUnauthorizedError) {
      void navigate({ to: '/signin' });
      return;
    }
    setChatError(err instanceof Error ? err.message : 'Something went wrong. Try again.');
  }

  async function coachOpening() {
    setBusy(true);
    setChatError('');
    try {
      const text = await callGrill(
        'grill',
        { name: stateRef.current.name, qa: stateRef.current.qa },
        stateRef.current.messages,
      );
      const next: SessionState = {
        ...stateRef.current,
        messages: [...stateRef.current.messages, { role: 'assistant', content: text }],
      };
      apply(next);
      scheduleSave();
    } catch (err) {
      handleGrillError(err);
    } finally {
      setBusy(false);
    }
  }

  async function sendAnswer() {
    if (busy) return;
    const text = composer.trim();
    if (!text) return;
    setComposer('');
    const withUser: SessionState = {
      ...stateRef.current,
      messages: [...stateRef.current.messages, { role: 'user', content: text }],
    };
    apply(withUser);
    scheduleSave();
    setBusy(true);
    setChatError('');
    try {
      const reply = await callGrill(
        'grill',
        { name: withUser.name, qa: withUser.qa },
        withUser.messages,
      );
      const next: SessionState = {
        ...stateRef.current,
        messages: [...stateRef.current.messages, { role: 'assistant', content: reply }],
      };
      apply(next);
      scheduleSave();
    } catch (err) {
      handleGrillError(err);
    } finally {
      setBusy(false);
    }
  }

  async function finishSession() {
    if (busy) return;
    if (stateRef.current.messages.length < 2) {
      setChatError('Answer a few questions first, then I can write your plan.');
      return;
    }
    setBusy(true);
    setChatError('');
    try {
      const raw = await callGrill(
        'summary',
        { name: stateRef.current.name, qa: stateRef.current.qa },
        stateRef.current.messages,
      );
      let plan: GamePlan | null = null;
      try {
        plan = parsePlan(raw);
      } catch {
        plan = null;
      }
      const next: SessionState = { ...stateRef.current, planRaw: raw, plan };
      apply(next);
      clearPendingTimer();
      // Completed when the plan is generated (monotonic server-side).
      persist(next, true);
      setPanel('spec');
    } catch (err) {
      handleGrillError(err);
    } finally {
      setBusy(false);
    }
  }

  function beginChat() {
    setPanel('chat');
    if (stateRef.current.messages.length === 0) void coachOpening();
  }

  function startSaved() {
    persist(stateRef.current);
    beginChat();
  }

  function startPaste() {
    const name = pasteName.trim();
    const raw = pasteBox.trim();
    if (!raw) {
      pasteBoxRef.current?.focus();
      return;
    }
    let qa: QaPair[] = [];
    let parsedName = name;
    try {
      const data = JSON.parse(raw) as { answers?: unknown; name?: unknown };
      const answers = Array.isArray(data.answers) ? data.answers : [];
      qa = answers
        .filter((a): a is Record<string, unknown> => typeof a === 'object' && a !== null)
        .filter((a) => String(a.answer ?? '').trim())
        .map((a) => ({
          q: (typeof a.questionId === 'string' && QTEXT[a.questionId]) || 'My answer',
          a: String(a.answer).trim(),
        }));
      if (!parsedName && typeof data.name === 'string') parsedName = data.name.trim();
    } catch {
      // Not JSON — treat the whole box as a free-text game idea below.
    }
    if (qa.length === 0) qa = [{ q: 'My game idea (in my own words)', a: raw }];
    const next: SessionState = { name: parsedName, qa, messages: [], plan: null, planRaw: '' };
    apply(next);
    persist(next);
    beginChat();
  }

  function restart() {
    if (
      !window.confirm('Start over? This clears this grilling session (your card answers are safe).')
    ) {
      return;
    }
    clearPendingTimer();
    const cards = cardsQuery.isSuccess
      ? extractCards(cardsQuery.data?.payload ?? null)
      : { name: stateRef.current.name, qa: stateRef.current.qa };
    const next: SessionState = {
      name: cards.name,
      qa: cards.qa,
      messages: [],
      plan: null,
      planRaw: '',
    };
    apply(next);
    persist(next);
    setChatError('');
    setPanel(cards.qa.length > 0 ? 'intakeSaved' : 'intakePaste');
  }

  function reviewAnswers() {
    const lines = state.qa.map((p) => `• ${p.q}\n   ${p.a}`).join('\n\n');
    window.alert(state.qa.length ? lines : 'No card answers loaded.');
  }

  // --- poster download / print ---------------------------------------------

  function downloadPlan() {
    const blob = new Blob([buildStandaloneHTML(planStateOf(state))], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${planFileSlug(planStateOf(state))}-game-plan.html`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  function printPlan() {
    const w = window.open('', '_blank');
    if (!w) {
      window.alert('Allow pop-ups to print, or use Download instead.');
      return;
    }
    w.document.write(buildStandaloneHTML(planStateOf(state)));
    w.document.close();
    const go = () => {
      try {
        w.focus();
        w.print();
      } catch {
        // Print blocked — the window still shows the poster to print by hand.
      }
    };
    w.onload = go;
    setTimeout(go, 600);
  }

  // --- render --------------------------------------------------------------

  if (grillQuery.isError) {
    return (
      <div className="grill-lesson">
        <div className="grain" />
        <div className="grill-panel">
          <p>We could not load your grilling session.</p>
          <button type="button" className="btn" onClick={() => void grillQuery.refetch()}>
            Try again
          </button>
        </div>
      </div>
    );
  }

  if (!hydrated) {
    return (
      <div className="grill-lesson">
        <div className="grain" />
        <div className="grill-panel">Loading your session…</div>
      </div>
    );
  }

  return (
    <div className="grill-lesson">
      <div className="grain" />
      <div className="wrap">
        <header className="brand">
          <Link className="logo" to="/lessons">
            <span className="flag">🏴󠁧󠁢󠁷󠁬󠁳󠁿</span>Code Club Wales
          </Link>
          <div className="toolbar">
            <Link className="btn" to="/lessons/phase-0-question-cards">
              ← Question Cards
            </Link>
            <button type="button" className="btn" onClick={restart}>
              Start over
            </button>
          </div>
        </header>

        <div className="lesson-head">
          <div className="eyebrow">Phase 1 · Pre-code</div>
          <h1>
            Grill <em>Me</em>
          </h1>
          <p className="sub">
            Last time you filled a deck of cards about your game. Now a game-design coach is going
            to grill you on it — one sharp question at a time — until your idea is small and clear
            enough to actually build.
          </p>
        </div>

        <details className="instructions">
          <summary>How it works</summary>
          <div className="instructions-body">
            <ol>
              <li>
                The coach has read your answers from the <strong>Question Cards</strong> session.
              </li>
              <li>
                It asks you <strong>one question at a time</strong>. Answer honestly — short is
                fine.
              </li>
              <li>
                It'll push back when something's fuzzy, and suggest its own idea for you to react
                to.
              </li>
              <li>
                The goal: shrink your game to the{' '}
                <strong>smallest version you could actually build</strong>.
              </li>
              <li>
                When you've had enough, hit <strong>Finish &amp; get my game plan</strong> for a
                written one-pager.
              </li>
            </ol>
          </div>
        </details>

        {panel === 'intakeSaved' && (
          <section className="panel">
            <div className="card">
              <h2>{state.name ? `Welcome back, ${state.name}!` : 'Welcome back!'}</h2>
              <p className="lead">Here's what you said last time. Ready to defend it?</p>
              <div className="recap">
                {state.qa.map((p, i) => (
                  <div key={`${p.q}-${i}`} className="qa">
                    <div className="q">{p.q}</div>
                    <div className="a">{p.a}</div>
                  </div>
                ))}
              </div>
              <div className="row-actions">
                <button type="button" className="btn primary" onClick={startSaved}>
                  Start grilling →
                </button>
                <button type="button" className="link-btn" onClick={() => setPanel('intakePaste')}>
                  These aren't mine / I'm on a different device
                </button>
              </div>
            </div>
          </section>
        )}

        {panel === 'intakePaste' && (
          <section className="panel">
            <div className="card">
              <h2>Bring your answers</h2>
              <p className="lead">
                No saved answers found on this device. Paste what you wrote in the Question Cards
                lesson — or just describe your game idea in your own words.
              </p>
              <label className="field-label" htmlFor="pasteName">
                Your name
              </label>
              <input
                className="text"
                id="pasteName"
                type="text"
                placeholder="e.g. Alex"
                value={pasteName}
                onChange={(e) => setPasteName(e.target.value)}
              />
              <label className="field-label" htmlFor="pasteBox">
                Your answers or game idea
              </label>
              <textarea
                className="text"
                id="pasteBox"
                ref={pasteBoxRef}
                placeholder="Paste your card answers here, or describe your game: what it is, what you do, how you win..."
                value={pasteBox}
                onChange={(e) => setPasteBox(e.target.value)}
              />
              <div className="row-actions">
                <button type="button" className="btn primary" onClick={startPaste}>
                  Start grilling →
                </button>
                <span className="muted">
                  Tip: on the Question Cards page, your work is saved automatically — open it on the
                  same device to load it here.
                </span>
              </div>
            </div>
          </section>
        )}

        {panel === 'chat' && (
          <section className="panel">
            <div className="chat-meta">
              <span className="who">
                {state.name ? (
                  <>
                    Grilling <b>{state.name}</b>
                  </>
                ) : (
                  'Grilling session'
                )}
              </span>
              <button type="button" className="link-btn" onClick={reviewAnswers}>
                Show my card answers
              </button>
            </div>
            <div className="chat" ref={chatLogRef}>
              {state.messages.map((m, i) => (
                <div key={i} className={`msg ${m.role === 'assistant' ? 'coach' : 'me'}`}>
                  <div className="tag">{m.role === 'assistant' ? 'Coach' : 'You'}</div>
                  <div className="bubble">{m.content}</div>
                </div>
              ))}
              {busy && (
                <div className="typing">
                  Coach is thinking
                  <span className="dots">
                    <span>.</span>
                    <span>.</span>
                    <span>.</span>
                  </span>
                </div>
              )}
            </div>
            <div className="composer">
              <textarea
                placeholder="Type your answer..."
                rows={1}
                value={composer}
                onChange={(e) => {
                  setComposer(e.target.value);
                  const el = e.target;
                  el.style.height = 'auto';
                  el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void sendAnswer();
                  }
                }}
              />
              <button
                type="button"
                className="btn primary"
                disabled={busy}
                onClick={() => void sendAnswer()}
              >
                Send
              </button>
            </div>
            <div className="err">{chatError}</div>
            <div className="finish-row">
              <span className="muted">Take your time — there's no rush.</span>
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => void finishSession()}
              >
                Finish &amp; get my game plan →
              </button>
            </div>
          </section>
        )}

        {panel === 'spec' && (
          <section className="panel">
            <div className="chat-meta">
              <span className="who">
                Your <b>game plan</b>
              </span>
              <div className="toolbar">
                <button type="button" className="btn primary" onClick={downloadPlan}>
                  ⬇ Download
                </button>
                <button type="button" className="btn" onClick={printPlan}>
                  🖨 Print
                </button>
                <button type="button" className="btn" onClick={() => setPanel('chat')}>
                  ← Keep grilling
                </button>
              </div>
            </div>
            {/* The poster HTML escapes every model/user value (see grill-plan.ts). */}
            <div
              className="spec-body"
              dangerouslySetInnerHTML={{ __html: planInnerHTML(planStateOf(state)) }}
            />
          </section>
        )}

        <footer className="foot">
          <span>Code Club Wales · Phase 1</span>
          <span className="made">grilled with care in Wales ✶</span>
        </footer>
      </div>
    </div>
  );
}
