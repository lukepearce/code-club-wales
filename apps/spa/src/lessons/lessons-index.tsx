import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useEffect, useMemo } from 'react';
import {
  fetchLessonProgressList,
  LESSON_CATALOG,
  LESSON_PROGRESS_KEY,
  migratePhase0FromLocalStorage,
  type LessonProgressView,
} from '../lib/lessons';

type LessonStatus = 'not-started' | 'in-progress' | 'completed';

const STATUS_LABEL: Record<LessonStatus, string> = {
  'not-started': 'Not started',
  'in-progress': 'In progress',
  completed: 'Completed',
};

/**
 * /lessons — the index of available lessons with each lesson's progress state
 * (not started / in progress / completed), read from GET /api/lesson-progress.
 *
 * Also the place the one-time localStorage migration fires (per the contract, on
 * the lessons index OR the dashboard, once, when signed in): a legacy phase-0
 * snapshot is imported into lesson_progress and, if it inserted, the list is
 * refreshed so the card immediately reflects it.
 */
export function LessonsIndexPage() {
  const queryClient = useQueryClient();
  const listQuery = useQuery({
    queryKey: LESSON_PROGRESS_KEY,
    queryFn: fetchLessonProgressList,
  });

  useEffect(() => {
    void migratePhase0FromLocalStorage().then((migrated) => {
      if (migrated) {
        void queryClient.invalidateQueries({ queryKey: LESSON_PROGRESS_KEY });
      }
    });
  }, [queryClient]);

  const byId = useMemo(() => {
    const map = new Map<string, LessonProgressView>();
    (listQuery.data ?? []).forEach((row) => map.set(row.lessonId, row));
    return map;
  }, [listQuery.data]);

  function statusOf(lessonId: string): LessonStatus {
    const row = byId.get(lessonId);
    if (!row) return 'not-started';
    return row.completedAt ? 'completed' : 'in-progress';
  }

  return (
    <section className="lessons-index">
      <div className="eyebrow">Pre-code</div>
      <h1>
        The <em>lessons</em>
      </h1>
      <p>
        Work through a lesson, then pick up exactly where you left off — your progress is saved.
      </p>

      {listQuery.isError && (
        <div className="form-error" role="alert">
          <p>Could not load your progress. The lessons are still here — try refreshing.</p>
        </div>
      )}

      <ul className="lesson-list">
        {LESSON_CATALOG.map((lesson) => {
          const status = statusOf(lesson.lessonId);
          return (
            <li key={lesson.lessonId} className={`lesson-card accent-${lesson.accent}`}>
              <div className="lesson-card-head">
                <span className="lesson-phase">{lesson.phase}</span>
                <span className={`lesson-status status-${status}`}>{STATUS_LABEL[status]}</span>
              </div>
              <h2 className="lesson-title">{lesson.title}</h2>
              <p className="lesson-blurb">{lesson.blurb}</p>
              {lesson.available && lesson.to ? (
                <Link className="lesson-open" to={lesson.to}>
                  {status === 'not-started' ? 'Start lesson' : 'Continue'}{' '}
                  <span className="arrow">→</span>
                </Link>
              ) : (
                <span className="lesson-soon">Coming soon</span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
