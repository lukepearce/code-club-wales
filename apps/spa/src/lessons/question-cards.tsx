import './question-cards.css';

import { LESSON_IDS, LESSON_TYPES } from '@codeclub/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  fetchLessonProgress,
  LESSON_PROGRESS_KEY,
  lessonProgressDetailKey,
  saveLessonProgress,
} from '../lib/lessons';

/**
 * Phase 0 · Question Cards — a faithful React port of the self-contained
 * apps/web/lessons/phase-0-question-cards.html: same cards, same four-phase deck,
 * same draw / review interactions, same coral/gold/sage design (see the scoped
 * question-cards.css). The one substantive change is persistence — progress is no
 * longer written to localStorage; the server (lesson_progress) is the source of
 * truth. We hydrate from GET /:lessonId on load and save via a debounced (~1s)
 * full-payload-replace PUT. "Mark complete" sends completed:true.
 */

type CatKey = 'blue' | 'definition' | 'constraint' | 'stress';

interface Question {
  id: string;
  cat: CatKey;
  label: string;
  q: string;
  hint: string;
}

const QUESTIONS: Question[] = [
  {
    id: 'b1',
    cat: 'blue',
    label: 'Blue sky',
    q: `If your game could have ONE <em>OP</em> thing in it, what would it be?`,
    hint: `every pet talks · fly any vehicle · rob anything · become any avatar`,
  },
  {
    id: 'b2',
    cat: 'blue',
    label: 'Blue sky',
    q: `If a YouTuber made a video about your game, what would the thumbnail be?`,
    hint: `the boss fight · a rare unbox · the chase · the biggest win`,
  },
  {
    id: 'c1',
    cat: 'constraint',
    label: 'Constraint',
    q: `If your game only had ONE button, what does it do?`,
    hint: `jump · attack · interact · summon · the one thing that matters most`,
  },
  {
    id: 'c2',
    cat: 'constraint',
    label: 'Constraint',
    q: `What's the smallest version of your game you could build?`,
    hint: `one level · one character · one mechanic · no extras`,
  },
  {
    id: 'c3',
    cat: 'constraint',
    label: 'Constraint',
    q: `Take away your favourite thing in the game. Is what's left still fun?`,
    hint: `what's the soul of the game? what's just decoration?`,
  },
  {
    id: 'd1',
    cat: 'definition',
    label: 'Definition',
    q: `What can the player DO in your game? Name 3 things.`,
    hint: `move · attack · build · collect · trade · upgrade · climb`,
  },
  {
    id: 'd2',
    cat: 'definition',
    label: 'Definition',
    q: `What's the worst thing that can happen to a player?`,
    hint: `die · fall off · get caught · lose all your stuff`,
  },
  {
    id: 'd3',
    cat: 'definition',
    label: 'Definition',
    q: `What's the difference between a brand new player and someone who's grinded for hours?`,
    hint: `their pets · their gear · the area they unlocked · what they can do`,
  },
  {
    id: 's1',
    cat: 'stress',
    label: 'Stress test',
    q: `What if two players try to do the same thing at the same time?`,
    hint: `grab the same item · stand in the same spot · attack each other?`,
  },
  {
    id: 's2',
    cat: 'stress',
    label: 'Stress test',
    q: `What if a player goes AFK? What happens?`,
    hint: `do they die · does time pass · do they get kicked · or nothing at all?`,
  },
  {
    id: 's3',
    cat: 'stress',
    label: 'Stress test',
    q: `What if a 5-year-old played your game? What would they not understand?`,
    hint: `controls · rules · why they're losing · what to do next?`,
  },
  {
    id: 'b4',
    cat: 'blue',
    label: 'Blue sky',
    q: `How should playing your game make someone FEEL?`,
    hint: `excited · scared · powerful · sweaty · proud · big brain`,
  },
  {
    id: 'd4',
    cat: 'definition',
    label: 'Definition',
    q: `How does a player WIN your game? Or does it just go on forever?`,
    hint: `reach the top · defeat the boss · highest score · last one standing · or no end?`,
  },
  {
    id: 'c4',
    cat: 'constraint',
    label: 'Constraint',
    q: `If your game only had ONE level or area, what would happen in it?`,
    hint: `where does it take place · what's the goal · what makes it special?`,
  },
  {
    id: 's4',
    cat: 'stress',
    label: 'Stress test',
    q: `What if someone tries to CHEAT in your game? What would they try?`,
    hint: `go through walls · fly hacks · skip levels · dupe their pets`,
  },
  {
    id: 'b5',
    cat: 'blue',
    label: 'Blue sky',
    q: `What's the best thing about playing your game with your mates?`,
    hint: `team up vs a boss · race them · trade rare stuff · build together`,
  },
  {
    id: 'd5',
    cat: 'definition',
    label: 'Definition',
    q: `What does grinding get you in your game? And what do you spend it on?`,
    hint: `coins · gems · pets · gear · new areas`,
  },
  {
    id: 'c5',
    cat: 'constraint',
    label: 'Constraint',
    q: `If your game had ONE legendary item, what would it be?`,
    hint: `a legendary pet · a rare skin · a god weapon · the ultimate vehicle`,
  },
];

const QMAP: Record<string, Question> = Object.fromEntries(QUESTIONS.map((q) => [q.id, q]));
const CATEGORY_ORDER: CatKey[] = ['blue', 'definition', 'constraint', 'stress'];

const LESSON_ID = LESSON_IDS.questionCards;
const LESSON_TYPE = LESSON_TYPES.questionCards;

interface Answer {
  questionId: string;
  answer: string;
}

/** The persisted payload shape (what a PUT replaces and a GET hydrates). */
interface QcState {
  name: string;
  answers: Answer[];
  currentId: string | null;
}

/**
 * Shuffle within each category, then concatenate in the fixed CATEGORY_ORDER —
 * the deliberate imagine → define → narrow → poke-holes progression. Ported
 * verbatim from the source lesson.
 */
function shuffleIds(): string[] {
  const byCat: Record<string, string[]> = {};
  QUESTIONS.forEach((q) => {
    (byCat[q.cat] ??= []).push(q.id);
  });
  Object.values(byCat).forEach((arr) => {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j]!, arr[i]!];
    }
  });
  return CATEGORY_ORDER.flatMap((cat) => byCat[cat] ?? []);
}

function upsertAnswers(answers: Answer[], qid: string, value: string): Answer[] {
  const ix = answers.findIndex((a) => a.questionId === qid);
  if (ix >= 0) {
    const copy = answers.slice();
    copy[ix] = { questionId: qid, answer: value };
    return copy;
  }
  return [...answers, { questionId: qid, answer: value }];
}

/**
 * Normalise a hydrated payload (from the server, possibly a migrated legacy
 * snapshot) into fresh component state — dropping any answers/currentId that
 * point at questions no longer in the deck, then rebuilding the shuffled deck to
 * exclude what has been answered. Mirrors the source lesson's load().
 */
function sanitize(payload: Record<string, unknown> | null): { data: QcState; deck: string[] } {
  const validIds = new Set(QUESTIONS.map((q) => q.id));
  let name = '';
  let answers: Answer[] = [];
  let currentId: string | null = null;

  if (payload) {
    if (typeof payload.name === 'string') name = payload.name;
    if (Array.isArray(payload.answers)) {
      answers = payload.answers
        .map((entry): Answer | null => {
          if (!entry || typeof entry !== 'object') return null;
          const record = entry as Record<string, unknown>;
          const qid = record.questionId;
          if (typeof qid !== 'string' || !validIds.has(qid)) return null;
          const value = record.answer;
          return {
            questionId: qid,
            answer: typeof value === 'string' ? value : String(value ?? ''),
          };
        })
        .filter((a): a is Answer => a !== null);
    }
    const cid = payload.currentId;
    if (typeof cid === 'string' && validIds.has(cid)) currentId = cid;
  }

  const answered = new Set(answers.map((a) => a.questionId));
  const deck = shuffleIds().filter((id) => !answered.has(id) && id !== currentId);
  return { data: { name, answers, currentId }, deck };
}

function html(value: string): { __html: string } {
  return { __html: value };
}

/** A summary-mode answer field that grows to fit its content while visible. */
function AutoTextarea({
  value,
  active,
  onChange,
}: {
  value: string;
  active: boolean;
  onChange: (value: string) => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !active) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [value, active]);
  return (
    <textarea
      ref={ref}
      className="qa-answer"
      placeholder="(no answer yet)"
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

export function QuestionCardsLesson() {
  const queryClient = useQueryClient();

  // --- server hydration ----------------------------------------------------
  const detailQuery = useQuery({
    queryKey: lessonProgressDetailKey(LESSON_ID),
    queryFn: () => fetchLessonProgress(LESSON_ID),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });

  const [data, setData] = useState<QcState>({ name: '', answers: [], currentId: null });
  const [deckOrder, setDeckOrder] = useState<string[]>([]);
  const [mode, setMode] = useState<'draw' | 'summary'>('draw');
  const [completed, setCompleted] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [flash, setFlash] = useState(false);
  // Bumped on every fresh draw so the card element remounts and replays the deal
  // animation (the CSS keyframe runs on mount).
  const [drawSeq, setDrawSeq] = useState(0);

  // Refs the debounced save + unmount flush read for the latest values without
  // being caught by a stale render closure.
  const dataRef = useRef(data);
  const hydratedRef = useRef(false);
  const completedRef = useRef(false);
  const saveTimer = useRef<number | null>(null);
  const flashTimer = useRef<number | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const answerRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    dataRef.current = data;
  }, [data]);

  const saveMutation = useMutation({
    mutationFn: saveLessonProgress,
    onSuccess: (progress) => {
      queryClient.setQueryData(lessonProgressDetailKey(LESSON_ID), progress);
      if (progress.completedAt && !completedRef.current) {
        completedRef.current = true;
        setCompleted(true);
        void queryClient.invalidateQueries({ queryKey: LESSON_PROGRESS_KEY });
      }
    },
  });

  function doSave(state: QcState, isCompleting?: boolean) {
    saveMutation.mutate({
      lessonId: LESSON_ID,
      lessonType: LESSON_TYPE,
      payload: { name: state.name, answers: state.answers, currentId: state.currentId },
      completed: isCompleting,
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
      doSave(dataRef.current);
    }, 1000);
  }

  function showFlash() {
    setFlash(true);
    if (flashTimer.current !== null) clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setFlash(false), 1100);
  }

  // Hydrate once, the first time the fetch resolves.
  useEffect(() => {
    if (hydratedRef.current) return;
    if (!detailQuery.isSuccess) return;
    const row = detailQuery.data;
    const { data: hydratedData, deck } = sanitize(row?.payload ?? null);
    setData(hydratedData);
    dataRef.current = hydratedData;
    setDeckOrder(deck);
    const done = row?.completedAt != null;
    setCompleted(done);
    completedRef.current = done;
    hydratedRef.current = true;
    setHydrated(true);
  }, [detailQuery.isSuccess, detailQuery.data]);

  // Focus the answer field when a fresh card is dealt in draw mode.
  useEffect(() => {
    if (mode === 'draw' && data.currentId && answerRef.current) {
      answerRef.current.focus();
    }
  }, [data.currentId, drawSeq, mode]);

  // On unmount, flush any pending debounced save so navigating away within the
  // debounce window never loses the last edit.
  useEffect(() => {
    return () => {
      if (saveTimer.current !== null) {
        clearTimeout(saveTimer.current);
        saveTimer.current = null;
        if (hydratedRef.current) {
          const s = dataRef.current;
          void saveLessonProgress({
            lessonId: LESSON_ID,
            lessonType: LESSON_TYPE,
            payload: { name: s.name, answers: s.answers, currentId: s.currentId },
          });
        }
      }
      if (flashTimer.current !== null) clearTimeout(flashTimer.current);
    };
  }, []);

  // --- actions -------------------------------------------------------------

  function setName(value: string) {
    setData((d) => ({ ...d, name: value }));
    scheduleSave();
  }

  function upsertAnswerDraft(qid: string, value: string) {
    setData((d) => ({ ...d, answers: upsertAnswers(d.answers, qid, value) }));
    scheduleSave();
  }

  function drawCard() {
    if (!data.name.trim()) {
      nameRef.current?.focus();
      return;
    }
    if (deckOrder.length === 0) return;
    const [next, ...rest] = deckOrder;
    setDeckOrder(rest);
    setData((d) => ({ ...d, currentId: next ?? null }));
    setDrawSeq((s) => s + 1);
    scheduleSave();
  }

  function saveAndNext() {
    clearPendingTimer();
    if (deckOrder.length === 0) {
      const nextData = { ...data, currentId: null };
      setData(nextData);
      doSave(nextData);
    } else {
      const [next, ...rest] = deckOrder;
      setDeckOrder(rest);
      const nextData = { ...data, currentId: next ?? null };
      setData(nextData);
      setDrawSeq((s) => s + 1);
      doSave(nextData);
    }
    showFlash();
  }

  function startOver() {
    if (!window.confirm('Clear all your answers and start fresh?')) return;
    clearPendingTimer();
    const nextData: QcState = { name: data.name, answers: [], currentId: null };
    setData(nextData);
    setDeckOrder(shuffleIds());
    doSave(nextData);
    showFlash();
  }

  function removeAnswer(qid: string) {
    if (!window.confirm('Remove this answer? The card goes back into the deck.')) return;
    clearPendingTimer();
    const answers = data.answers.filter((a) => a.questionId !== qid);
    const nextData: QcState = { ...data, answers };
    setData(nextData);
    const answered = new Set(answers.map((a) => a.questionId));
    setDeckOrder(shuffleIds().filter((id) => !answered.has(id) && id !== data.currentId));
    doSave(nextData);
    showFlash();
  }

  function markComplete() {
    clearPendingTimer();
    completedRef.current = true;
    setCompleted(true);
    doSave(dataRef.current, true);
    showFlash();
    void queryClient.invalidateQueries({ queryKey: LESSON_PROGRESS_KEY });
  }

  function answerFor(id: string): string {
    return data.answers.find((a) => a.questionId === id)?.answer ?? '';
  }

  // --- loading / error gates ----------------------------------------------

  if (detailQuery.isError) {
    return (
      <div className="qc-lesson">
        <div className="grain" />
        <div className="qc-panel">
          <p>We could not load your saved cards.</p>
          <button type="button" className="btn" onClick={() => void detailQuery.refetch()}>
            Try again
          </button>
        </div>
      </div>
    );
  }

  if (!hydrated) {
    return (
      <div className="qc-lesson">
        <div className="grain" />
        <div className="qc-panel">Loading your cards…</div>
      </div>
    );
  }

  // --- derived view --------------------------------------------------------

  const answeredCount = data.answers.length;
  const currentQuestion = data.currentId ? QMAP[data.currentId] : undefined;
  const cardKind: 'ready' | 'empty' | 'question' = currentQuestion
    ? 'question'
    : deckOrder.length === 0
      ? 'empty'
      : 'ready';

  const cardCat: CatKey = currentQuestion ? currentQuestion.cat : 'blue';
  const cardCategoryLabel =
    cardKind === 'question'
      ? currentQuestion!.label
      : cardKind === 'empty'
        ? 'Deck empty'
        : 'Ready';
  const cardNumText =
    cardKind === 'question'
      ? `${QUESTIONS.length - deckOrder.length} / ${QUESTIONS.length}`
      : cardKind === 'empty'
        ? `${QUESTIONS.length} / ${QUESTIONS.length}`
        : `— / ${QUESTIONS.length}`;
  const cardQuestionHtml =
    cardKind === 'question'
      ? currentQuestion!.q
      : cardKind === 'empty'
        ? `<em>You've drawn all ${QUESTIONS.length}. Tap <strong>Review answers</strong> above.</em>`
        : `Type your name, then tap <em>Draw card</em>.`;

  const remaining = deckOrder.length;
  const bothHidden = remaining === 0 && !data.currentId;
  const b1Hidden = bothHidden;
  const b2Hidden = bothHidden || remaining < 2;

  const drawDisabled = !data.name.trim() || deckOrder.length === 0;
  const drawLabel = cardKind === 'empty' ? 'Deck empty' : 'Draw card';

  const dots: ReactNode[] = [];
  let dotIdx = 0;
  CATEGORY_ORDER.forEach((cat, ci) => {
    if (ci > 0) dots.push(<span key={`gap-${cat}`} className="dot-gap" />);
    const count = QUESTIONS.filter((q) => q.cat === cat).length;
    for (let i = 0; i < count; i++) {
      dots.push(
        <span
          key={`${cat}-${i}`}
          className={`dot cat-${cat}${dotIdx < answeredCount ? ' filled' : ''}`}
        />,
      );
      dotIdx++;
    }
  });

  const metaText = `${answeredCount} card${answeredCount === 1 ? '' : 's'} · ${
    data.name || 'No name yet'
  }`;

  return (
    <div className="qc-lesson">
      <div className="grain" />
      <div className="wrap">
        <header className="brand">
          <Link className="logo" to="/lessons">
            <span className="flag">🏴󠁧󠁢󠁷󠁬󠁳󠁿</span>Code Club Wales
          </Link>
          <div className="toolbar">
            <button
              type="button"
              className="btn"
              onClick={() => setMode((m) => (m === 'draw' ? 'summary' : 'draw'))}
            >
              {mode === 'draw' ? 'Review answers' : '← Back to drawing'}
            </button>
            <button type="button" className="btn" onClick={() => window.print()}>
              Print
            </button>
          </div>
        </header>

        <details className="instructions">
          <summary>How this works</summary>
          <div className="instructions-body">
            <h3>The flow</h3>
            <ol>
              <li>
                Luke goes first. He'll work through some cards on the big screen, talking out loud.
                Everyone watches and chips in with ideas.
              </li>
              <li>
                Then each of you grabs your own laptop. Type your name. Think about which game you
                want to design.
              </li>
              <li>
                Tap <strong>Draw card</strong>. Read the question. Use the little hint underneath if
                you're stuck for ideas. Type your answer. Hit <strong>Save &amp; next card</strong>.
              </li>
              <li>Stop whenever you've got enough — five or six cards is plenty.</li>
              <li>
                When time's up, tap <strong>Review answers</strong>. We'll go round the room — each
                person shows their summary, and the others get to challenge them: "What about…?"
                "Have you thought about…?" Edit your answers live as you go.
              </li>
            </ol>
            <h3>The four phases</h3>
            <p>
              The cards come in a deliberate order — first imagining, then defining, then narrowing,
              then poking holes. Within each phase the order is random, but you'll always finish one
              phase before moving to the next.
            </p>
            <ol>
              <li>
                <strong style={{ color: 'var(--gold-deep)' }}>BLUE SKY</strong> — opens your
                imagination. What's possible? What's weird? What's exciting?
              </li>
              <li>
                <strong style={{ color: 'var(--ink-2)' }}>DEFINITION</strong> — pins down what your
                game actually is. What can the player do? How do they lose?
              </li>
              <li>
                <strong style={{ color: 'var(--coral-deep)' }}>CONSTRAINT</strong> — narrows you to
                the smallest version you can actually build.
              </li>
              <li>
                <strong style={{ color: 'var(--sage-deep)' }}>STRESS TEST</strong> — finds the
                holes. What breaks? What hasn't been thought through?
              </li>
            </ol>
            <h3>If you get stuck</h3>
            <ul>
              <li>It's OK to say "I don't know yet." Type that and move on.</li>
              <li>
                The little hint on each card is a starter — but your answer doesn't have to be one
                of those.
              </li>
              <li>You can switch between Drawing and Review at any time.</li>
            </ul>
          </div>
        </details>

        <section className={`mode${mode === 'draw' ? ' active' : ''}`}>
          <div className="draw-layout">
            <div className="card-column">
              <div className="card-wrap">
                <div className={`card-stack-bg b2${b2Hidden ? ' hidden' : ''}`} />
                <div className={`card-stack-bg b1${b1Hidden ? ' hidden' : ''}`} />
                <div
                  key={cardKind === 'question' ? `card-${drawSeq}` : `card-${cardKind}`}
                  className={`card cat-${cardCat}${cardKind === 'question' ? ' dealing' : ''}`}
                >
                  <div className="card-top">
                    <span className="card-category">{cardCategoryLabel}</span>
                    <span className="card-num">{cardNumText}</span>
                  </div>
                  <div className="card-question">
                    <p className="main-q" dangerouslySetInnerHTML={html(cardQuestionHtml)} />
                    {cardKind === 'question' && currentQuestion!.hint && (
                      <p className="card-hint">{currentQuestion!.hint}</p>
                    )}
                  </div>
                </div>
              </div>
            </div>

            <div className="input-column">
              <div className="namebar">
                <label htmlFor="qc-name">Your name</label>
                <input
                  id="qc-name"
                  ref={nameRef}
                  type="text"
                  placeholder="Type here…"
                  autoComplete="off"
                  value={data.name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>

              {data.currentId ? (
                <div className="answer-block">
                  <div className="answer-label">Your answer</div>
                  <textarea
                    ref={answerRef}
                    className="answer-input"
                    placeholder="Type whatever comes to mind. It's OK if it's messy."
                    value={answerFor(data.currentId)}
                    onChange={(e) => upsertAnswerDraft(data.currentId!, e.target.value)}
                  />
                </div>
              ) : (
                <div className="answer-block empty">
                  {cardKind === 'empty' ? 'Tap "Review answers" above' : 'Draw a card to start'}
                </div>
              )}

              <div className="controls-block">
                <div className="controls-primary">
                  {data.currentId ? (
                    <button type="button" className="btn primary" onClick={saveAndNext}>
                      Save &amp; next card
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn primary"
                      onClick={drawCard}
                      disabled={drawDisabled}
                    >
                      {drawLabel}
                    </button>
                  )}
                </div>
                <div className="controls-secondary">
                  <button type="button" className="btn" onClick={startOver}>
                    Start over
                  </button>
                </div>
              </div>

              <div className="progress-row">
                <span>{answeredCount} answered</span>
                <span className="dots">{dots}</span>
              </div>
            </div>
          </div>
        </section>

        <section className={`mode${mode === 'summary' ? ' active' : ''}`}>
          <div className="summary-head">
            <h2>
              Your <em>answers</em>
            </h2>
            <div className="summary-meta">{metaText}</div>
          </div>
          <div>
            {answeredCount === 0 ? (
              <div className="summary-empty">No answers yet. Tap "Back to drawing" to start.</div>
            ) : (
              data.answers.map((a, idx) => {
                const q = QMAP[a.questionId];
                if (!q) return null;
                return (
                  <div key={a.questionId} className={`qa-item cat-${q.cat}`}>
                    <div className="qa-left">
                      <div className="qa-meta">
                        <span className="cat-label">
                          {q.label} · {String(idx + 1).padStart(2, '0')}
                        </span>
                        <button
                          type="button"
                          className="qa-remove"
                          title="Remove this answer"
                          onClick={() => removeAnswer(a.questionId)}
                        >
                          ✕
                        </button>
                      </div>
                      <div className="qa-question" dangerouslySetInnerHTML={html(q.q)} />
                      {q.hint && <div className="qa-hint">✶ {q.hint}</div>}
                    </div>
                    <div className="qa-right">
                      <AutoTextarea
                        value={a.answer}
                        active={mode === 'summary'}
                        onChange={(value) => upsertAnswerDraft(a.questionId, value)}
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>
          <div className="summary-actions">
            <button type="button" className="btn primary" onClick={() => setMode('draw')}>
              ← Back to drawing
            </button>
            <button type="button" className="btn" onClick={() => window.print()}>
              Print
            </button>
            {completed ? (
              <span className="qc-complete-badge">✓ Lesson complete</span>
            ) : (
              <button
                type="button"
                className="btn"
                onClick={markComplete}
                disabled={answeredCount === 0}
              >
                I'm done — mark complete
              </button>
            )}
          </div>
        </section>
      </div>

      <div className={`saved-flash${flash ? ' show' : ''}`}>✓ Saved</div>
    </div>
  );
}
