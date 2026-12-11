import { NextResponse } from "next/server";
import { shopifyConfigured } from "@/lib/shopify/admin";
import { syncAllBanks } from "@/lib/finance/bank";
import { syncShopifyOrders } from "@/lib/finance/sync";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Daily job (see vercel.json): copies the last 90 days of Shopify orders and the linked bank accounts' recent transactions. */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return new NextResponse("Unauthorized", { status: 401 });
  const out: Record<string, unknown> = {};
  try {
    out.shopify = shopifyConfigured() ? await syncShopifyOrders() : "Shopify isn't connected";
  } catch (e) {
    out.shopify = { error: (e as Error).message };
  }
  try {
    out.bank = await syncAllBanks();
  } catch (e) {
    out.bank = { error: (e as Error).message };
  }
  return NextResponse.json(out);
}
