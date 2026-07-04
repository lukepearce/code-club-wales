import type { ChatCoach } from '@codeclub/shared';
import {
  type AnyPgColumn,
  boolean,
  customType,
  index,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

/**
 * Postgres `bytea` — drizzle has no built-in binary column type. Reads come
 * back as node Buffers; callers converting to web-platform types (e.g. Hono
 * response bodies) must convert to Uint8Array explicitly.
 */
const bytea = customType<{ data: Buffer }>({
  dataType: () => 'bytea',
});

// ---------------------------------------------------------------------------
// Better Auth core tables (VANILLA) + username plugin columns.
//
// These mirror Better Auth's expected model fields EXACTLY. The Drizzle adapter
// matches Better Auth field names to columns by the table's *property keys*
// (camelCase), so the property keys here must stay camelCase. The SQL column
// names are kept camelCase too, matching `better-auth generate` output.
//
// Do not add domain columns here — domain data lives on crew_member below.
// ---------------------------------------------------------------------------

export const user = pgTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('emailVerified').notNull().default(false),
  image: text('image'),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updatedAt', { withTimezone: true }).notNull().defaultNow(),
  // username plugin
  username: text('username').unique(),
  displayUsername: text('displayUsername'),
});

export const session = pgTable('session', {
  id: text('id').primaryKey(),
  expiresAt: timestamp('expiresAt', { withTimezone: true }).notNull(),
  token: text('token').notNull().unique(),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updatedAt', { withTimezone: true }).notNull().defaultNow(),
  ipAddress: text('ipAddress'),
  userAgent: text('userAgent'),
  userId: text('userId')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
});

export const account = pgTable('account', {
  id: text('id').primaryKey(),
  accountId: text('accountId').notNull(),
  providerId: text('providerId').notNull(),
  userId: text('userId')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  accessToken: text('accessToken'),
  refreshToken: text('refreshToken'),
  idToken: text('idToken'),
  accessTokenExpiresAt: timestamp('accessTokenExpiresAt', { withTimezone: true }),
  refreshTokenExpiresAt: timestamp('refreshTokenExpiresAt', { withTimezone: true }),
  scope: text('scope'),
  password: text('password'),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updatedAt', { withTimezone: true }).notNull().defaultNow(),
});

export const verification = pgTable('verification', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: timestamp('expiresAt', { withTimezone: true }).notNull(),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updatedAt', { withTimezone: true }).notNull().defaultNow(),
});

// ---------------------------------------------------------------------------
// crew_member — the domain table. One row per Better Auth user.
//
// Column *property keys* are snake_case ON PURPOSE: rows read out of this table
// are passed straight to the pure domain modules (admission-gate, organiser-
// policy, reset-window), whose interfaces read member.admitted_at,
// member.is_organiser, member.reset_allowed_until, etc.
//
// NO dob / consent / parent-permission columns ever (ADR 0001).
// ---------------------------------------------------------------------------

export const crewMember = pgTable('crew_member', {
  id: uuid('id').defaultRandom().primaryKey(),
  user_id: text('user_id')
    .notNull()
    .unique()
    .references(() => user.id, { onDelete: 'cascade' }),
  display_name: text('display_name').notNull(),
  is_organiser: boolean('is_organiser').notNull().default(false),
  // NULL = pending (cannot sign in); stamped when the Organiser grants Admission.
  admitted_at: timestamp('admitted_at', { withTimezone: true }),
  // Organiser-opened 5-minute password-reset window; NULL when closed.
  reset_allowed_until: timestamp('reset_allowed_until', { withTimezone: true }),
  // Personal-site slug. UNIQUE so two concurrent claims can never double-claim
  // a name — the claim routes' check-then-set is a courtesy for friendly
  // errors; this constraint is the truth (races surface as slug_taken).
  slug: text('slug').unique(),
  slug_claimed_at: timestamp('slug_claimed_at', { withTimezone: true }),
  slug_verified_at: timestamp('slug_verified_at', { withTimezone: true }),
  // The Revision `<slug>.codeclub.wales` serves. THE serving invariant: a site
  // is on the air iff this is non-null. Lifecycle actions keep it consistent
  // with slug_verified_at ("live and advertised"). The lazy AnyPgColumn
  // reference breaks the circular TS type between this table and site_revision.
  live_revision_id: uuid('live_revision_id').references((): AnyPgColumn => siteRevision.id, {
    onDelete: 'set null',
  }),
  // The Revision a first Publish (or the first after a trust reset) froze for
  // the Organiser's Verification. Non-null iff the member is awaiting
  // verification; verify moves it into live_revision_id, reject just clears it
  // (the member keeps name and Draft). The Verification queue is fed by THIS
  // pointer — claiming a slug enqueues nothing.
  pending_revision_id: uuid('pending_revision_id').references((): AnyPgColumn => siteRevision.id, {
    onDelete: 'set null',
  }),
  created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// ---------------------------------------------------------------------------
// lesson_progress — one row per (Crew member, lesson).
//
// Lessons are CONTENT in the SPA, not rows in a `lesson` table: `lesson_id` is a
// stable string slug baked into the lesson code (e.g. 'phase-0-question-cards')
// and `lesson_type` names the payload shape ('question-cards'). The lifecycle
// timestamps are first-class columns so future analytics/rewards queries never
// have to unwrap JSON; `payload` is the opaque, envelope-validated JSON blob the
// lesson owns. The pure lesson-progress domain module (@codeclub/shared) is the
// single source of truth for the registry, envelope validation, and the
// lifecycle-stamping decisions the API composes on every write.
//
// crew_member_id is a uuid FK to crew_member.id (matching its PK type exactly);
// the composite PRIMARY KEY (crew_member_id, lesson_id) makes every write an
// upsert per (member, lesson) and indexes the by-member list read.
// ---------------------------------------------------------------------------

export const lessonProgress = pgTable(
  'lesson_progress',
  {
    crew_member_id: uuid('crew_member_id')
      .notNull()
      .references(() => crewMember.id, { onDelete: 'cascade' }),
    lesson_id: text('lesson_id').notNull(),
    lesson_type: text('lesson_type').notNull(),
    // Stamped once on the first write; preserved by later saves.
    started_at: timestamp('started_at', { withTimezone: true }).notNull(),
    // Stamped on every write.
    last_active_at: timestamp('last_active_at', { withTimezone: true }).notNull(),
    // Monotonic: stamped when completed first arrives, never cleared afterwards.
    completed_at: timestamp('completed_at', { withTimezone: true }),
    // Opaque per-lesson JSON object; envelope-validated (plain object, size cap).
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
  },
  (table) => [primaryKey({ columns: [table.crew_member_id, table.lesson_id] })],
);

// ---------------------------------------------------------------------------
// Personal-site storage — a site is a flat set of files (CONTEXT.md).
//
// site_draft_file    the member's private working copy: one row per file per
//                    Crew member; every write is an upsert on the composite PK.
// site_revision      the immutable snapshot a Publish creates. NEVER updated —
//                    rollback re-points crew_member.live_revision_id instead.
// site_revision_file the files frozen into a Revision.
//
// Paths are canonical (normalised + validated by the shared site-file-policy)
// BEFORE they reach these tables; content is raw bytes for text and images
// alike, so serving never guesses at encodings.
// ---------------------------------------------------------------------------

export const siteDraftFile = pgTable(
  'site_draft_file',
  {
    crew_member_id: uuid('crew_member_id')
      .notNull()
      .references(() => crewMember.id, { onDelete: 'cascade' }),
    path: text('path').notNull(),
    content: bytea('content').notNull(),
    updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.crew_member_id, table.path] })],
);

export const siteRevision = pgTable('site_revision', {
  id: uuid('id').defaultRandom().primaryKey(),
  crew_member_id: uuid('crew_member_id')
    .notNull()
    .references(() => crewMember.id, { onDelete: 'cascade' }),
  created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const siteRevisionFile = pgTable(
  'site_revision_file',
  {
    revision_id: uuid('revision_id')
      .notNull()
      .references(() => siteRevision.id, { onDelete: 'cascade' }),
    path: text('path').notNull(),
    content: bytea('content').notNull(),
  },
  (table) => [primaryKey({ columns: [table.revision_id, table.path] })],
);

// ---------------------------------------------------------------------------
// AI site chat — one capped transcript per member + one row per spent turn.
//
// site_chat_transcript  the member's ONE conversation with the site coach:
//                       a capped jsonb message array (the lesson_progress
//                       payload pattern), replace-on-write. Server-side so it
//                       survives the shared-family-laptop / club-machine edge;
//                       same data class as lesson_progress payloads (no new
//                       UK-GDPR category). "Fresh start" deletes this row and
//                       ONLY this row — the Draft is re-sent every turn, so
//                       clearing loses the conversation, never the site.
// site_chat_turn        the spend ledger: one row per spent turn, read by the
//                       turn-budget's rolling burst/daily windows. Append-only
//                       (fresh start does NOT touch it — clearing context must
//                       never mint turns).
// ---------------------------------------------------------------------------

/**
 * One persisted chat message. Server-authored on every write (never raw
 * client JSON): user turns store the member's message; assistant turns store
 * the parsed reply plus the coach block so the SPA can re-render the coach
 * callout after a reload. Only role + content are ever sent to the model.
 */
export interface SiteChatTranscriptMessage {
  role: 'user' | 'assistant';
  content: string;
  /** The prompt-coach block on assistant turns; absent/null on user turns. */
  coach?: ChatCoach | null;
}

export const siteChatTranscript = pgTable('site_chat_transcript', {
  crew_member_id: uuid('crew_member_id')
    .primaryKey()
    .references(() => crewMember.id, { onDelete: 'cascade' }),
  messages: jsonb('messages').$type<SiteChatTranscriptMessage[]>().notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const siteChatTurn = pgTable(
  'site_chat_turn',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    crew_member_id: uuid('crew_member_id')
      .notNull()
      .references(() => crewMember.id, { onDelete: 'cascade' }),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  // The budget read is always "this member's turns in the last 24 hours".
  (table) => [index('site_chat_turn_member_at_idx').on(table.crew_member_id, table.at)],
);

export type User = typeof user.$inferSelect;
export type Session = typeof session.$inferSelect;
export type Account = typeof account.$inferSelect;
export type Verification = typeof verification.$inferSelect;
export type CrewMember = typeof crewMember.$inferSelect;
export type LessonProgress = typeof lessonProgress.$inferSelect;
export type SiteDraftFile = typeof siteDraftFile.$inferSelect;
export type SiteRevision = typeof siteRevision.$inferSelect;
export type SiteRevisionFile = typeof siteRevisionFile.$inferSelect;
export type SiteChatTranscript = typeof siteChatTranscript.$inferSelect;
export type SiteChatTurn = typeof siteChatTurn.$inferSelect;
