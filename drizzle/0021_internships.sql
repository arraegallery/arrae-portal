CREATE TABLE "intern_cards" (
	"id" text PRIMARY KEY NOT NULL,
	"internship_id" text NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"status" text DEFAULT 'todo' NOT NULL,
	"due_date" date,
	"checklist" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"submitted_at" timestamp with time zone,
	"done_at" timestamp with time zone,
	"reminded_soon_at" timestamp with time zone,
	"reminded_due_at" timestamp with time zone,
	"reminded_late_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "intern_comments" (
	"id" text PRIMARY KEY NOT NULL,
	"card_id" text NOT NULL,
	"author" text NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "intern_files" (
	"id" text PRIMARY KEY NOT NULL,
	"internship_id" text NOT NULL,
	"card_id" text,
	"storage_path" text,
	"url" text,
	"file_name" text NOT NULL,
	"content_type" text,
	"size_bytes" integer,
	"work_sample" boolean DEFAULT false NOT NULL,
	"uploaded_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "intern_journal" (
	"internship_id" text NOT NULL,
	"week_start" date NOT NULL,
	"body" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "intern_journal_internship_id_week_start_pk" PRIMARY KEY("internship_id","week_start")
);
--> statement-breakpoint
CREATE TABLE "internships" (
	"id" text PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"school" text,
	"semester" text NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"required_hours" real NOT NULL,
	"manager_email" text,
	"duties" text,
	"panther_id" text,
	"student_email" text,
	"phone" text,
	"course" text,
	"credits" integer,
	"details_at" timestamp with time zone,
	"student_signature" text,
	"student_signed_at" timestamp with time zone,
	"supervisor_signature" text,
	"supervisor_signed_at" timestamp with time zone,
	"supervisor_signed_by" text,
	"fiu_signed_path" text,
	"fiu_signed_at" timestamp with time zone,
	"final_report" text,
	"final_report_at" timestamp with time zone,
	"evaluation" text,
	"evaluation_signature" text,
	"evaluation_signed_at" timestamp with time zone,
	"welcome_sent_at" timestamp with time zone,
	"behind_alert_at" date,
	"ended_at" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "hour_logs" ADD COLUMN "card_id" text;--> statement-breakpoint
ALTER TABLE "intern_cards" ADD CONSTRAINT "intern_cards_internship_id_internships_id_fk" FOREIGN KEY ("internship_id") REFERENCES "public"."internships"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intern_comments" ADD CONSTRAINT "intern_comments_card_id_intern_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."intern_cards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intern_files" ADD CONSTRAINT "intern_files_internship_id_internships_id_fk" FOREIGN KEY ("internship_id") REFERENCES "public"."internships"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intern_files" ADD CONSTRAINT "intern_files_card_id_intern_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."intern_cards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intern_journal" ADD CONSTRAINT "intern_journal_internship_id_internships_id_fk" FOREIGN KEY ("internship_id") REFERENCES "public"."internships"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "internships" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "intern_cards" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "intern_files" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "intern_comments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "intern_journal" ENABLE ROW LEVEL SECURITY;
