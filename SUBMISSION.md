# GreenBasket API — Submission Notes

| Field | Value |
| :-- | :-- |
| Project | GreenBasket API (Express + MongoDB marketplace backend) |
| Developer | Pollab Das |
| Roll / Group | B14-A10 |
| Repository | `B14-A10-greenbasket-server` |
| Branch | `main` |
| Runtime | Node.js ≥ 20 |
| Entry point | `src/index.js` |
| Health probe | `GET /api/health` |

## What is included

- JWT HS256 authentication with scrypt password hashing, Google OAuth code exchange, and role/store guards.
- Three roles: `admin`, `manager`, `customer`; managers are confined to their own `storeId`.
- Store-isolated product CRUD, search/filter/sort/pagination, delivered-buyer reviews, cart and wishlist.
- Server-priced checkout that splits one basket into one order per store under a single `paymentGroup`.
- Cash on Delivery, SSLCommerz session + validation callback, and Stripe Checkout with signed raw-body webhook.
- MongoDB aggregation dashboards for all three roles, with five admin/manager action families.
- Gemini assistant grounded in the live catalogue with a deterministic fallback, plus an ImgBB upload proxy.
- Idempotent auto-seed: 4 stores, 10 users, 32 products, 3 coupons, 18 orders, 5 reviews.

## Quick verification

```bash
npm install
cp .env.example .env       # set MONGODB_URI + JWT_SECRET
npm run seed
npm run dev
curl http://localhost:5000/api/health
```

Demo logins are documented in [README.md](README.md#seeded-demo-accounts). They are public seed fixtures, not runtime secrets.

## Submission hygiene

- `.env` and `*.log` are gitignored; only `.env.example` with placeholders is tracked.
- No API keys, tokens, or customer data are committed.
- Optional integrations degrade explicitly (`503` when unconfigured) instead of failing boot.
- Every third-party HTTP call has an `AbortController` timeout.

## Known boundaries

- Rate-limit buckets are in-memory per process; use Redis for multi-replica deployments.
- Stripe/SSLCommerz confirmation requires real gateway credentials; without them checkout returns `sandbox: true` and remains unpaid.
- The forgot-password endpoint acknowledges requests but does not dispatch email.
- The Stripe signature check is a direct HMAC-SHA256 verification over the captured raw body; preserve raw bytes through any reverse proxy.
