CREATE TABLE "fin_adjustments" (
	"id" text PRIMARY KEY NOT NULL,
	"artist_id" text NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"due_on" date NOT NULL,
	"label" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"payout_id" text,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "fin_lines" (
	"id" text PRIMARY KEY NOT NULL,
	"order_id" text NOT NULL,
	"title" text NOT NULL,
	"vendor" text,
	"sku" text,
	"product_id" text,
	"quantity" integer NOT NULL,
	"current_quantity" integer NOT NULL,
	"net_price" numeric(12, 2) NOT NULL,
	"list_price" numeric(12, 2),
	"kind" text DEFAULT 'sale' NOT NULL,
	"artist_id" text,
	"work_id" text,
	"matched_by" text,
	"share_pct" numeric(5, 2),
	"amount_override" numeric(12, 2),
	"note" text,
	"payout_id" text,
	"paid_amount" numeric(12, 2)
);
--> statement-breakpoint
CREATE TABLE "fin_match_rules" (
	"key" text PRIMARY KEY NOT NULL,
	"artist_id" text,
	"kind" text DEFAULT 'sale' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "fin_orders" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"source" text,
	"financial_status" text,
	"gateways" text[] DEFAULT '{}' NOT NULL,
	"subtotal" numeric(12, 2),
	"tax" numeric(12, 2),
	"shipping" numeric(12, 2),
	"total" numeric(12, 2),
	"refunded" numeric(12, 2),
	"cancelled_at" timestamp with time zone,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "fin_payouts" (
	"id" text PRIMARY KEY NOT NULL,
	"artist_id" text NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"paid_on" date NOT NULL,
	"method" text DEFAULT 'Zelle' NOT NULL,
	"reference" text,
	"note" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"voided_at" timestamp with time zone,
	"voided_by" text
);
--> statement-breakpoint
CREATE TABLE "fin_takeover_terms" (
	"show_id" text PRIMARY KEY NOT NULL,
	"fee" numeric(12, 2) DEFAULT '0' NOT NULL,
	"deposit" numeric(12, 2) DEFAULT '0' NOT NULL,
	"commission_pct" numeric(5, 2) DEFAULT '10' NOT NULL,
	"note" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "fin_adjustments" ADD CONSTRAINT "fin_adjustments_artist_id_artists_id_fk" FOREIGN KEY ("artist_id") REFERENCES "public"."artists"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_lines" ADD CONSTRAINT "fin_lines_order_id_fin_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."fin_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_lines" ADD CONSTRAINT "fin_lines_artist_id_artists_id_fk" FOREIGN KEY ("artist_id") REFERENCES "public"."artists"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_lines" ADD CONSTRAINT "fin_lines_work_id_works_id_fk" FOREIGN KEY ("work_id") REFERENCES "public"."works"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_match_rules" ADD CONSTRAINT "fin_match_rules_artist_id_artists_id_fk" FOREIGN KEY ("artist_id") REFERENCES "public"."artists"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_payouts" ADD CONSTRAINT "fin_payouts_artist_id_artists_id_fk" FOREIGN KEY ("artist_id") REFERENCES "public"."artists"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_takeover_terms" ADD CONSTRAINT "fin_takeover_terms_show_id_shows_id_fk" FOREIGN KEY ("show_id") REFERENCES "public"."shows"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_orders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "fin_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "fin_payouts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "fin_adjustments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "fin_takeover_terms" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "fin_match_rules" ENABLE ROW LEVEL SECURITY;
