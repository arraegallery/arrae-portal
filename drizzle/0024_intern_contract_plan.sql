ALTER TABLE "intern_cards" ADD COLUMN "plan_key" text;--> statement-breakpoint
ALTER TABLE "internships" ADD COLUMN "plan" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "internships" ADD COLUMN "own_contract_path" text;--> statement-breakpoint
ALTER TABLE "internships" ADD COLUMN "own_contract_name" text;--> statement-breakpoint
ALTER TABLE "internships" ADD COLUMN "own_contract_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "internships" ADD COLUMN "own_contract_note" text;