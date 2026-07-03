CREATE TABLE "lesson_progress" (
	"crew_member_id" uuid NOT NULL,
	"lesson_id" text NOT NULL,
	"lesson_type" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"last_active_at" timestamp with time zone NOT NULL,
	"completed_at" timestamp with time zone,
	"payload" jsonb NOT NULL,
	CONSTRAINT "lesson_progress_crew_member_id_lesson_id_pk" PRIMARY KEY("crew_member_id","lesson_id")
);
--> statement-breakpoint
ALTER TABLE "lesson_progress" ADD CONSTRAINT "lesson_progress_crew_member_id_crew_member_id_fk" FOREIGN KEY ("crew_member_id") REFERENCES "public"."crew_member"("id") ON DELETE cascade ON UPDATE no action;