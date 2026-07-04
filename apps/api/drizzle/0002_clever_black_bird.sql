CREATE TABLE "site_draft_file" (
	"crew_member_id" uuid NOT NULL,
	"path" text NOT NULL,
	"content" "bytea" NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "site_draft_file_crew_member_id_path_pk" PRIMARY KEY("crew_member_id","path")
);
--> statement-breakpoint
CREATE TABLE "site_revision" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"crew_member_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "site_revision_file" (
	"revision_id" uuid NOT NULL,
	"path" text NOT NULL,
	"content" "bytea" NOT NULL,
	CONSTRAINT "site_revision_file_revision_id_path_pk" PRIMARY KEY("revision_id","path")
);
--> statement-breakpoint
ALTER TABLE "crew_member" ADD COLUMN "live_revision_id" uuid;--> statement-breakpoint
ALTER TABLE "site_draft_file" ADD CONSTRAINT "site_draft_file_crew_member_id_crew_member_id_fk" FOREIGN KEY ("crew_member_id") REFERENCES "public"."crew_member"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_revision" ADD CONSTRAINT "site_revision_crew_member_id_crew_member_id_fk" FOREIGN KEY ("crew_member_id") REFERENCES "public"."crew_member"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_revision_file" ADD CONSTRAINT "site_revision_file_revision_id_site_revision_id_fk" FOREIGN KEY ("revision_id") REFERENCES "public"."site_revision"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crew_member" ADD CONSTRAINT "crew_member_live_revision_id_site_revision_id_fk" FOREIGN KEY ("live_revision_id") REFERENCES "public"."site_revision"("id") ON DELETE set null ON UPDATE no action;