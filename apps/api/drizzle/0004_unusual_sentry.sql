ALTER TABLE "crew_member" ADD COLUMN "pending_revision_id" uuid;--> statement-breakpoint
ALTER TABLE "crew_member" ADD CONSTRAINT "crew_member_pending_revision_id_site_revision_id_fk" FOREIGN KEY ("pending_revision_id") REFERENCES "public"."site_revision"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- Data mapping for the Verification rewire: the old model verified a slug at
-- CLAIM time, so a row could carry slug_verified_at with no live Revision.
-- In the new lifecycle slug_verified_at means "live and advertised" and the
-- queue is fed by pending Revisions only — any claimed-but-not-live row maps
-- to claimed/building, with nothing pending until its first Publish arrives.
UPDATE "crew_member" SET "slug_verified_at" = NULL WHERE "live_revision_id" IS NULL;