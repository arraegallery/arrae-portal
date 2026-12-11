import { NextResponse } from "next/server";
import { shopifyConfigured } from "@/lib/shopify/admin";
import { syncShopifyOrders } from "@/lib/finance/sync";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Daily job (see vercel.json): copies the last 90 days of Shopify orders for the Finance page. */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return new NextResponse("Unauthorized", { status: 401 });
  if (!shopifyConfigured()) return NextResponse.json({ skipped: "Shopify isn't connected" });
  try {
    return NextResponse.json(await syncShopifyOrders());
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
