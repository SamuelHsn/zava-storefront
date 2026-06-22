import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { cartItemSchema, applyPercentDiscount, computeTax } from "@/lib/cart";

/**
 * Request shape for POST /api/promo.
 * All fields are validated at the boundary before any DB access.
 */
const PromoRequestSchema = z.object({
  cartItems: z.array(cartItemSchema).min(1),
  code: z.string().min(1).max(50).regex(/^[A-Z0-9_-]+$/i, "invalid code format"),
  region: z.string().min(2).max(8),
});

type PromoCodeRow = {
  discount_pct: number;
};

/**
 * POST /api/promo
 *
 * Applies a promo-code percentage discount to a cart and returns the
 * updated totals.
 *
 * @returns 200 with `{ subtotalCents, discountCents, taxCents, totalCents }`
 *          on success; 400 for invalid input; 404 if the code is unknown
 *          or inactive.
 *
 * @example
 *   POST /api/promo
 *   { "cartItems": [{ "productId": "p1", "quantity": 1, "unitPriceCents": 2000 }],
 *     "code": "SAVE15", "region": "GB" }
 *   → { "subtotalCents": 2000, "discountCents": 300, "taxCents": 340, "totalCents": 2040 }
 */
export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }

  const parsed = PromoRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }

  const { cartItems, code, region } = parsed.data;
  // Normalise the code so lookup is case-insensitive without relying on DB collation.
  const normalisedCode = code.toUpperCase();

  let promoRow: PromoCodeRow | undefined;
  try {
    const { rows } = await db.query<PromoCodeRow>(
      `SELECT discount_pct FROM promo_codes WHERE code = $1 AND active = true`,
      [normalisedCode],
    );
    promoRow = rows[0];
  } catch {
    // Do not expose DB errors to the client.
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }

  if (!promoRow) {
    return NextResponse.json({ error: "promo_code_not_found" }, { status: 404 });
  }

  const subtotalCents = cartItems.reduce(
    (sum, item) => sum + item.unitPriceCents * item.quantity,
    0,
  );
  const discountCents = applyPercentDiscount(subtotalCents, Number(promoRow.discount_pct));
  const taxableCents = Math.max(0, subtotalCents - discountCents);
  const taxCents = computeTax(taxableCents, region);
  const totalCents = taxableCents + taxCents;

  return NextResponse.json({ subtotalCents, discountCents, taxCents, totalCents });
}
