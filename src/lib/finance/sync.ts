import { eq, inArray, isNotNull } from "drizzle-orm";
import { db, schema as s } from "@/db";
import { shopifyGql } from "@/lib/shopify/admin";
import { autoMatch, type MatchContext } from "./match";

/** How far back the finance page keeps Shopify orders up to date (Anai: about 90 days). */
export const SYNC_DAYS = 90;
const LAST_SYNC_KEY = "finance_last_sync";

const ORDERS = `query($after: String, $q: String) {
  orders(first: 50, after: $after, query: $q, sortKey: CREATED_AT) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id name createdAt sourceName displayFinancialStatus paymentGatewayNames cancelledAt
      subtotalPriceSet { shopMoney { amount } }
      totalTaxSet { shopMoney { amount } }
      totalShippingPriceSet { shopMoney { amount } }
      totalPriceSet { shopMoney { amount } }
      totalRefundedSet { shopMoney { amount } }
      lineItems(first: 100) {
        nodes {
          id title vendor sku quantity currentQuantity
          product { id }
          originalUnitPriceSet { shopMoney { amount } }
          originalTotalSet { shopMoney { amount } }
          discountAllocations { allocatedAmountSet { shopMoney { amount } } }
        }
      }
    }
  }
}`;

type Money = { shopMoney: { amount: string } } | null;
type ShopifyOrder = {
  id: string;
  name: string;
  createdAt: string;
  sourceName: string | null;
  displayFinancialStatus: string | null;
  paymentGatewayNames: string[];
  cancelledAt: string | null;
  subtotalPriceSet: Money;
  totalTaxSet: Money;
  totalShippingPriceSet: Money;
  totalPriceSet: Money;
  totalRefundedSet: Money;
  lineItems: {
    nodes: {
      id: string;
      title: string;
      vendor: string | null;
      sku: string | null;
      quantity: number;
      currentQuantity: number;
      product: { id: string } | null;
      originalUnitPriceSet: Money;
      originalTotalSet: Money;
      discountAllocations: { allocatedAmountSet: Money }[];
    }[];
  };
};

const amt = (m: Money) => Number(m?.shopMoney.amount ?? 0);
const money = (n: number) => (Math.round(n * 100) / 100).toFixed(2);

export async function matchContext(): Promise<MatchContext> {
  const artists = await db.select({ id: s.artists.id, name: s.artists.name }).from(s.artists);
  const works = await db
    .select({ id: s.works.id, artistId: s.works.artistId, productId: s.works.shopifyProductId })
    .from(s.works)
    .where(isNotNull(s.works.shopifyProductId));
  const rules = await db.select().from(s.finMatchRules);
  return {
    artists,
    products: new Map(works.map((w) => [w.productId!, { workId: w.id, artistId: w.artistId }])),
    rules: new Map(rules.map((r) => [r.key, { artistId: r.artistId, kind: r.kind }])),
  };
}

export async function lastSync(): Promise<{ at: string; orders: number } | null> {
  const [row] = await db.select().from(s.appSettings).where(eq(s.appSettings.key, LAST_SYNC_KEY));
  try {
    return row ? (JSON.parse(row.value) as { at: string; orders: number }) : null;
  } catch {
    return null;
  }
}

/**
 * Copies the last SYNC_DAYS of Shopify orders into fin_orders / fin_lines. Shopify's fields
 * are refreshed every time; a match someone made by hand is never touched. Lines still
 * without an artist get another try at matching (new works, new rules).
 */
export async function syncShopifyOrders(days = SYNC_DAYS): Promise<{ orders: number; newLines: number; matched: number }> {
  const since = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
  const orders: ShopifyOrder[] = [];
  let after: string | null = null;
  for (let page = 0; page < 40; page++) {
    const data: { orders: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: ShopifyOrder[] } } = await shopifyGql(ORDERS, { after, q: `created_at:>=${since}` });
    orders.push(...data.orders.nodes);
    if (!data.orders.pageInfo.hasNextPage) break;
    after = data.orders.pageInfo.endCursor;
  }

  const ctx = await matchContext();
  const lineIds = orders.flatMap((o) => o.lineItems.nodes.map((l) => l.id));
  const existing = new Map<string, { matchedBy: string | null; kind: string; artistId: string | null }>();
  for (let i = 0; i < lineIds.length; i += 500) {
    const rows = await db
      .select({ id: s.finLines.id, matchedBy: s.finLines.matchedBy, kind: s.finLines.kind, artistId: s.finLines.artistId })
      .from(s.finLines)
      .where(inArray(s.finLines.id, lineIds.slice(i, i + 500)));
    for (const r of rows) existing.set(r.id, r);
  }

  let newLines = 0;
  let matched = 0;
  for (const o of orders) {
    const order = {
      id: o.id,
      name: o.name,
      createdAt: new Date(o.createdAt),
      source: o.sourceName,
      financialStatus: o.displayFinancialStatus,
      gateways: o.paymentGatewayNames ?? [],
      subtotal: money(amt(o.subtotalPriceSet)),
      tax: money(amt(o.totalTaxSet)),
      shipping: money(amt(o.totalShippingPriceSet)),
      total: money(amt(o.totalPriceSet)),
      refunded: money(amt(o.totalRefundedSet)),
      cancelledAt: o.cancelledAt ? new Date(o.cancelledAt) : null,
      syncedAt: new Date(),
    };
    await db.insert(s.finOrders).values(order).onConflictDoUpdate({ target: s.finOrders.id, set: { ...order, id: undefined } });

    for (const l of o.lineItems.nodes) {
      const discount = l.discountAllocations.reduce((sum, d) => sum + amt(d.allocatedAmountSet), 0);
      const shopify = {
        title: l.title,
        vendor: l.vendor || null,
        sku: l.sku || null,
        productId: l.product?.id ?? null,
        quantity: l.quantity,
        currentQuantity: l.currentQuantity,
        netPrice: money(amt(l.originalTotalSet) - discount),
        listPrice: money(amt(l.originalUnitPriceSet)),
      };
      const before = existing.get(l.id);
      if (!before) {
        const m = autoMatch(shopify, ctx);
        if (m.artistId) matched++;
        newLines++;
        await db.insert(s.finLines).values({ id: l.id, orderId: o.id, ...shopify, ...m });
      } else if (before.matchedBy !== "manual" && !before.artistId && before.kind === "sale") {
        const m = autoMatch(shopify, ctx);
        if (m.artistId || m.kind !== "sale") {
          if (m.artistId) matched++;
          await db.update(s.finLines).set({ ...shopify, ...m }).where(eq(s.finLines.id, l.id));
        } else await db.update(s.finLines).set(shopify).where(eq(s.finLines.id, l.id));
      } else {
        await db.update(s.finLines).set(shopify).where(eq(s.finLines.id, l.id));
      }
    }
  }

  const value = JSON.stringify({ at: new Date().toISOString(), orders: orders.length });
  await db.insert(s.appSettings).values({ key: LAST_SYNC_KEY, value }).onConflictDoUpdate({ target: s.appSettings.key, set: { value } });
  return { orders: orders.length, newLines, matched };
}
