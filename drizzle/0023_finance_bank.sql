CREATE TABLE "fin_bank_accounts" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"institution" text,
	"mask" text,
	"kind" text,
	"source" text NOT NULL,
	"teller_account_id" text,
	"teller_enrollment_id" text,
	"token_enc" text,
	"flip_sign" boolean DEFAULT false NOT NULL,
	"balance" numeric(12, 2),
	"last_sync_at" timestamp with time zone,
	"last_error" text,
	"hidden_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "fin_bank_rules" (
	"id" text PRIMARY KEY NOT NULL,
	"match" text NOT NULL,
	"category" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "fin_bank_txns" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"posted_on" date NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"description" text NOT NULL,
	"counterparty" text,
	"bank_category" text,
	"status" text DEFAULT 'posted' NOT NULL,
	"category" text,
	"categorized_by" text,
	"payout_id" text,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "fin_bank_txns" ADD CONSTRAINT "fin_bank_txns_account_id_fin_bank_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."fin_bank_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_bank_accounts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "fin_bank_txns" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "fin_bank_rules" ENABLE ROW LEVEL SECURITY;
