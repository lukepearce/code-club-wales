CREATE TABLE "site_chat_transcript" (
	"crew_member_id" uuid PRIMARY KEY NOT NULL,
	"messages" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "site_chat_turn" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"crew_member_id" uuid NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "site_chat_transcript" ADD CONSTRAINT "site_chat_transcript_crew_member_id_crew_member_id_fk" FOREIGN KEY ("crew_member_id") REFERENCES "public"."crew_member"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_chat_turn" ADD CONSTRAINT "site_chat_turn_crew_member_id_crew_member_id_fk" FOREIGN KEY ("crew_member_id") REFERENCES "public"."crew_member"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "site_chat_turn_member_at_idx" ON "site_chat_turn" USING btree ("crew_member_id","at");