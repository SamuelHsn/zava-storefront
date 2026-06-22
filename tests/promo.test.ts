import { describe, it, expect, vi, beforeEach } from 'vitest';
import { applyPercentDiscount } from '../lib/cart';

// ---------------------------------------------------------------------------
// Pure-function unit tests — no DB needed
// ---------------------------------------------------------------------------

describe('applyPercentDiscount', () => {
  it('applies a whole-number percentage', () => {
    expect(applyPercentDiscount(10_000, 10)).toBe(1_000);
  });

  it('floors fractional cent results', () => {
    // 10 % of £19.99 = 199.9 → floors to 199
    expect(applyPercentDiscount(1_999, 10)).toBe(199);
  });

  it('returns 0 for a 0 % discount', () => {
    expect(applyPercentDiscount(5_000, 0)).toBe(0);
  });

  it('returns full subtotal for 100 % discount', () => {
    expect(applyPercentDiscount(5_000, 100)).toBe(5_000);
  });

  it('returns 0 for a negative percentage (out of range)', () => {
    expect(applyPercentDiscount(5_000, -1)).toBe(0);
  });

  it('returns 0 for a percentage over 100 (out of range)', () => {
    expect(applyPercentDiscount(5_000, 101)).toBe(0);
  });

  it('returns 0 for a negative subtotal (invalid input)', () => {
    expect(applyPercentDiscount(-100, 10)).toBe(0);
  });

  it('returns 0 for NaN percentage', () => {
    expect(applyPercentDiscount(5_000, NaN)).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Route handler integration tests — DB is mocked
// ---------------------------------------------------------------------------

// Mock the DB module before importing the route handler
vi.mock('../lib/db', () => ({
  db: { query: vi.fn() },
}));

// Import after vi.mock so the mock is in place
import { db } from '../lib/db';
import { POST } from '../app/api/promo/route';
import { NextRequest } from 'next/server';

function makeRequest(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/promo', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const sampleCart = [{ productId: 'p1', quantity: 2, unitPriceCents: 1_000 }];

beforeEach(() => {
  vi.resetAllMocks();
});

describe('POST /api/promo', () => {
  it('returns 400 for an empty body', async () => {
    const req = new NextRequest('http://localhost/api/promo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: 'not-json',
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
  });

  it('returns 400 when cartItems is missing', async () => {
    const res = await POST(makeRequest({ code: 'SAVE10', region: 'GB' }));
    expect(res.status).toBe(400);
  });

  it('returns 400 for an invalid code format', async () => {
    const res = await POST(makeRequest({ cartItems: sampleCart, code: 'bad code!', region: 'GB' }));
    expect(res.status).toBe(400);
  });

  it('returns 404 when the promo code is not found', async () => {
    vi.mocked(db.query).mockResolvedValueOnce({ rows: [] });
    const res = await POST(makeRequest({ cartItems: sampleCart, code: 'MISSING', region: 'GB' }));
    expect(res.status).toBe(404);
    const json = await res.json() as { error: string };
    expect(json.error).toBe('promo_code_not_found');
  });

  it('returns 500 when the DB throws', async () => {
    vi.mocked(db.query).mockRejectedValueOnce(new Error('db down'));
    const res = await POST(makeRequest({ cartItems: sampleCart, code: 'SAVE10', region: 'GB' }));
    expect(res.status).toBe(500);
    const json = await res.json() as { error: string };
    expect(json.error).toBe('internal_error');
  });

  it('returns correct totals for a valid code', async () => {
    vi.mocked(db.query).mockResolvedValueOnce({ rows: [{ discount_pct: 10 }] });
    // cartItems: 2 × £10.00 = £20.00 subtotal = 2000 cents
    // 10 % discount = 200 cents; taxable = 1800; GB tax 20 % = 360; total = 2160
    const res = await POST(makeRequest({ cartItems: sampleCart, code: 'SAVE10', region: 'GB' }));
    expect(res.status).toBe(200);
    const json = await res.json() as Record<string, number>;
    expect(json.subtotalCents).toBe(2_000);
    expect(json.discountCents).toBe(200);
    expect(json.taxCents).toBe(360);
    expect(json.totalCents).toBe(2_160);
  });

  it('normalises the code to uppercase before DB lookup', async () => {
    vi.mocked(db.query).mockResolvedValueOnce({ rows: [{ discount_pct: 15 }] });
    await POST(makeRequest({ cartItems: sampleCart, code: 'save15', region: 'GB' }));
    expect(vi.mocked(db.query)).toHaveBeenCalledWith(
      expect.any(String),
      ['SAVE15'],
    );
  });
});
