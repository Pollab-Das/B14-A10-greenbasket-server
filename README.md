<div align="center">

![Node.js](https://img.shields.io/badge/node-%3E%3D20-339933?logo=node.js&logoColor=white)
![Express](https://img.shields.io/badge/Express-5.1-000000?logo=express&logoColor=white)
![MongoDB](https://img.shields.io/badge/Mongoose-8.x-47A248?logo=mongodb&logoColor=white)
![Auth](https://img.shields.io/badge/auth-JWT%20HS256-000000?logo=jsonwebtokens&logoColor=white)
![Payments](https://img.shields.io/badge/pay-SSLCommerz%20%7C%20Stripe-635BFF?logo=stripe&logoColor=white)
![AI](https://img.shields.io/badge/AI-Gemini%20%2B%20catalogue-4285F4?logo=google&logoColor=white)
![Submission](https://img.shields.io/badge/submission-B14--A10-7C3AED)

# GreenBasket API

**A role-aware grocery marketplace backend: store-isolated catalog, server-priced checkout, verified payments, and catalogue-grounded shopping assistance.**

Developer **Pollab Das** � **B14-A10** � Express 5 � MongoDB � Node � 20

**Live Server:** https://b14-a10-greenbasket-server.onrender.com  
**Health:** https://b14-a10-greenbasket-server.onrender.com/api/health

</div>

> Payment status: **Stripe is active (webhook-verified). SSLCommerz is under construction/integration pending** (routes remain for sandbox flow). Forgot-password email reset delivery is not configured yet; the API returns a non-enumerating response. For delayed Stripe webhooks, authenticated clients can call `GET /api/orders/stripe-status?group=...&session_id=...` or `POST /api/orders/reconcile-stripe` to verify paid session status with Stripe and finalize idempotently.

---

## On this page

| Section | What you'll find |
| :-- | :-- |
| [Why this API](#why-this-api) | Design decisions behind the server |
| [Architecture](#architecture) | Request pipeline, collections, external services |
| [Role matrix](#role-matrix) | What each role can read and mutate |
| [Endpoint reference](#endpoint-reference) | Every route, action, and guard |
| [Payment & webhook lifecycle](#payment--webhook-lifecycle) | COD, SSLCommerz, and Stripe state machines |
| [Environment](#environment) | Complete configuration contract |
| [Run locally](#run-locally) | Setup, seed data, demo accounts |
| [Operations](#operations) | Rate limits, health, logging, failure modes |
| [Deploy notes](#deploy-notes) | Production checklist for PaaS and VPS |
| [Security](#security) | Credential handling and trust boundaries |

---

## Why this API

GreenBasket is a Dhaka grocery marketplace with three kinds of people in one system: **customers** who shop, **store managers** who own a shelf and its orders, and an **admin** who governs the whole marketplace. This server is the single source of truth for that arrangement.

## NPM Packages

- `express` (5.x) - HTTP API framework
- `mongoose` (8.x) - MongoDB ODM/models/aggregations
- `jsonwebtoken` - JWT auth tokens
- `dotenv` - environment config loading
- `cors` - CORS allowlist middleware (native Node `fetch` used for Stripe/SSLCommerz/Google/Gemini/ImgBB calls)

- **Money is never trusted from the client.** Unit prices, discounts, delivery, and totals are recomputed from MongoDB products at checkout. The browser only sends quantities and an address.
- **Stores are hard boundaries.** A manager's queries are scoped by `storeId`; `canAccessStore()` rejects cross-store mutations even if a product id is guessed.
- **One basket, many stores.** Checkout splits the cart into one order per store under a shared `paymentGroup`, so a mixed-shelf basket still pays once.
- **Payments converge on one finaliser.** Every successful rail calls `finalisePaymentGroup()` exactly once — stock is decremented, `sold` is incremented, the coupon is consumed, and the cart is cleared.
- **AI is grounded, not decorative.** The Gemini prompt is built from the live catalogue; answers reference `[id:N]` tokens that are converted to clickable `productIds`, with a deterministic catalogue assistant as fallback.
- **Degradation is deliberate.** HTTP listens before MongoDB connects, DB connectivity retries with backoff, every third-party call has an `AbortController` timeout, and optional integrations return explicit `503`s when unconfigured.

---

## Architecture

```mermaid
flowchart LR
    subgraph Client["Clients"]
      WEB["Next.js storefront"]
      CURL["curl / server-to-server"]
    end

    subgraph Edge["Express 5 app — src/index.js"]
      CORS["Dynamic CORS<br/>CLIENT_URL allowlist"]
      JSON["express.json 5mb<br/>+ rawBody for Stripe"]
      LOG["requestLogger"]
      JWT["attachUser<br/>Bearer → req.user"]
      GUARD["DB readiness guard<br/>(/api/health exempt)"]
      CORS --> JSON --> LOG --> JWT --> GUARD
    end

    subgraph Routes["Route modules — /api"]
      H["health"]
      A["auth"]
      P["products"]
      C["cart"]
      O["orders"]
      D["dashboard"]
      AI["ai"]
      UP["upload"]
    end

    subgraph Data["MongoDB — greenbasket"]
      M[("User · Store · Product<br/>CartItem · Wishlist<br/>Order · Transaction<br/>Coupon · Review · Counter")]
    end

    subgraph External["Third-party edges"]
      G["Google OAuth<br/>userinfo"]
      S["SSLCommerz<br/>session + validator"]
      ST["Stripe Checkout<br/>signed webhook"]
      IM["ImgBB"]
      GM["Gemini<br/>generateContent"]
    end

    WEB --> CORS
    CURL --> CORS
    GUARD --> H & A & P & C & O & D & AI & UP
    H & A & P & C & O & D & AI & UP --> M
    A --> G
    O --> S & ST
    UP --> IM
    AI --> GM
```

### Collection model

```mermaid
erDiagram
    USER ||--o{ ORDER : places
    USER }o--|| STORE : manages
    STORE ||--o{ PRODUCT : lists
    PRODUCT ||--o{ REVIEW : receives
    ORDER ||--o{ TRANSACTION : settled_by
    ORDER }o--|| COUPON : may_use
    USER ||--o{ CARTITEM : holds
    USER ||--o{ WISHLIST : saves
    COUNTER ||--o{ USER : allocates_id
    COUNTER ||--o{ PRODUCT : allocates_id
```

Numeric `id` fields are allocated through an atomic `Counter` (`$inc`, `upsert`), while `_id` stays internal and is stripped from JSON via a shared `toJSON` transform. Aggregations `$lookup` numeric foreign keys (`storeId`, `productId`, `userId`) rather than ObjectIds.

### Layering

| Layer | Files | Responsibility |
| :-- | :-- | :-- |
| Bootstrap | `src/index.js` | Middleware order, route mounting, listen-first boot, DB retry |
| Config | `src/config/env.js`, `db.js` | Env parsing, CORS origins, mongoose lifecycle |
| Guards | `src/middleware/*` | JWT extraction, role/store authorization, in-memory rate limits, CORS, 404/error normalization |
| Models | `src/models/index.js` | Mongoose schemas, counters, JSON sanitising |
| Routes | `src/routes/*` | HTTP contract and orchestration |
| Services | `src/services/*` | Catalogue join pipeline, idempotent seed |
| Utilities | `src/utils/*` | scrypt password hashing, JWT, id generation, timeout-aware fetch |

---

## Role matrix

`active: false` users are rejected at login and ignored by `attachUser`, so a deactivated manager loses access immediately even with a still-valid JWT.

| Capability | Customer | Manager | Admin |
| :-- | :--: | :--: | :--: |
| Browse/search/filter catalogue | ✅ | ✅ | ✅ |
| Read product detail, reviews, related items | ✅ | ✅ | ✅ |
| Review a **delivered** product | ✅ | — | — |
| Cart, wishlist, coupon preview | ✅ | ✅ | ✅ |
| Checkout & payment callbacks | ✅ | ✅ | ✅ |
| Read own orders | ✅ | — | — |
| Read store-scoped orders | — | ✅ | ✅ |
| Read all orders & transactions | — | — | ✅ |
| Create/update/delete products | — | own store only | ✅ |
| Update order status | — | own store only | ✅ |
| Save / delete own store | — | ✅ | — |
| Dashboard aggregates | own footprint | own store | marketplace-wide |
| Approve / deny / toggle managers | — | — | ✅ |
| Assign roles & store ownership | — | — | ✅ |
| Create / delete coupons | — | — | ✅ |

Store scoping is applied at three levels: query `$match`, `canAccessStore()` on mutations, and role checks on admin-only actions.

---

## Endpoint reference

All routes are mounted under `/api`. `Bearer` means `Authorization: Bearer <jwt>`. Action-style endpoints accept a JSON `action` discriminator to keep the frontend contract small.

### Health & identity

| Method | Path | Auth | Notes |
| :-- | :-- | :-- | :-- |
| `GET` | `/api/health` | — | `200` with `{ ok, service, database, timestamp }`, or `503` when MongoDB is down |
| `GET` | `/` | — | Service banner with a docs map |
| `GET` | `/api/auth` | optional | Returns `{ user }` (or `null`) from the Bearer token |
| `GET` | `/api/auth/me` | Bearer | Current user projection |
| `POST` | `/api/auth` | — | `action: login \| register \| forgot \| profile`; default `login` |
| `POST` | `/api/auth/login` | — | Email + password → `{ token, user }` |
| `POST` | `/api/auth/register` | — | Customer by default; `role: "manager"` auto-creates a store |
| `POST` | `/api/auth/forgot` | — | Acknowledge-and-inform flow (no email is dispatched) |
| `PATCH` | `/api/auth/profile` | Bearer | Update name, photo, phone, address |
| `GET` | `/api/auth/google/start` | — | Builds the Google consent URL when configured (`503` otherwise) |
| `POST` | `/api/auth/google/exchange` | — | Exchanges code at Google, verifies via `userinfo`, upserts user |

Password rules: 6+ characters with at least one uppercase and one lowercase letter. Storage is `scrypt` with a 16-byte random salt and `timingSafeEqual` comparison. Google users get a random unusable local password and `provider: "google"`.

### Catalogue & social

| Method | Path | Auth | Notes |
| :-- | :-- | :-- | :-- |
| `GET` | `/api/products` | optional | `id` switches to detail mode; otherwise list + facets |
| `GET` | `/api/products/:id` | optional | Product, enriched reviews, `purchased`, 4 related items |
| `POST` | `/api/products` | Bearer | `action: "review"` (delivered buyers) **or** manager product creation |
| `PUT` | `/api/products` · `/:id` | Bearer | Store-scoped update; id from body or path |
| `DELETE` | `/api/products` · `/:id` | Bearer | Store-scoped delete; id from query or path |

List query parameters:

| Param | Example | Effect |
| :-- | :-- | :-- |
| `q` | `rice` | Case-insensitive match over name, category, store, description, unit |
| `category` | `Bakery` | Exact category filter (`All` ignored) |
| `store` | `1` | Store filter (`All` ignored) |
| `maxPrice` | `500` | Filters on effective price (`discountPrice ?? price`) |
| `offers` | `1` | Discounted items only |
| `inStock` | `1` | `stock > 0` only |
| `minRating` | `4.5` | Minimum rating floor |
| `sort` | `price-asc` | `featured`, `price-asc`, `price-desc`, `discount`, `rating`, `popular`, `name` |
| `page` / `pageSize` | `2` / `12` | Slice with `total` and `pages` metadata |

Response also carries `stores` (product/order counts per store) and `categories` with counts — the storefront's filter bar needs no extra request.

### Cart & wishlist

| Method | Path | Auth | Notes |
| :-- | :-- | :-- | :-- |
| `GET` | `/api/cart` | optional | `{ cart, wishlist }`; anonymous callers get empty arrays |
| `POST` | `/api/cart` | Bearer | `action: add (default) \| set \| remove \| clear \| wishlist` |

Cart rows are joined to live product and store data through an aggregation. Quantities are clamped to stock, the response reports `capped: true` when a request asked for more, and a unique `(userId, productId)` index race is recovered by updating the existing row.

### Orders & payments

| Method | Path | Auth | Notes |
| :-- | :-- | :-- | :-- |
| `POST` | `/api/orders` | Bearer | Checkout, or `action: coupon \| cancel \| status \| payment-callback` |
| `GET` | `/api/orders` | Bearer | Role-scoped order history |
| `GET` · `POST` | `/api/orders/success` | Bearer | SSLCommerz success callback (`group`, `val_id`) |
| `GET` · `POST` | `/api/orders/fail` | Bearer | Failed-payment callback |
| `GET` · `POST` | `/api/orders/cancel` | Bearer | Cancelled-payment callback |
| `GET` | `/api/orders/stripe-status` | Bearer | Verify a paid Stripe session by `group`/`session_id` and finalize idempotently |
| `POST` | `/api/orders/reconcile-stripe` | Bearer | Same Stripe session reconciliation via JSON body |
| `POST` | `/api/orders/webhook/stripe` | signed | Raw-body HMAC verification; no Bearer required |

Checkout body: `{ name, phone, address, slot?, method?, coupon? }` where `method` is `Cash on Delivery`, `SSLCommerz`, or `Stripe`. Response: `{ orders, group, total, gatewayUrl? | sandbox? }`.

| Action | Guard | Behaviour |
| :-- | :-- | :-- |
| `coupon` | Bearer | Validate code, expiry, usage limit, minimum order → `{ discount, code }` |
| `cancel` | Owner | Only `Pending`/`Confirmed`; restocks items and marks order `Cancelled` |
| `status` | Manager (own store) or admin | Sets status; COD delivery flips payment status to `Paid` |
| `payment-callback` | Bearer + owner/admin | Same verifier as the explicit callback routes |

### Dashboard

| Method | Path | Auth | Notes |
| :-- | :-- | :-- | :-- |
| `GET` | `/api/dashboard` | Bearer | Role-scoped `{ stats, series, byStatus, byCategory, orders }` plus role extras |
| `POST` | `/api/dashboard` | Bearer | Five action families listed below |

`GET` runs parallel aggregation pipelines: `$match` for role scope, `$group` for stock/order facets, `$dateToString` for the seven-day series, `$lookup`/`$unwind`/`$project` for order rows with store and customer names. Admin extras: `managers`, `transactions`, `customers`, `coupons`, `stores`. Manager extras: `myProducts`, `store`.

| # | Action family | Discriminators | Allowed role |
| :--: | :-- | :-- | :-- |
| 1 | Store profile | `save-store` | Manager of that store |
| 2 | Store teardown | `delete-store` | Manager of that store |
| 3 | Manager moderation | `toggle-manager`, `approve-manager`, `deny-manager` | Admin |
| 4 | Role assignment | `change-role` | Admin |
| 5 | Coupon management | `coupon`, `delete-coupon` | Admin |

`delete-store` removes the catalog but preserves historical orders and transactions, then deactivates the manager and clears their `storeId`. `change-role` refuses self-modification, requires a real store for managers, and protects the last active admin.

### AI & uploads

| Method | Path | Auth | Notes |
| :-- | :-- | :-- | :-- |
| `POST` | `/api/ai` | — | `{ message, history? }` → `{ answer, productIds, source }` |
| `POST` | `/api/upload` | — | `{ image }` (data URL or raw base64) → `{ url }` |

`source` is `gemini` when the model answered, otherwise `catalogue` for the deterministic fallback (weekly list, biryani, breakfast, healthy basket, deals, out-of-stock swaps, generic match). Gemini receives only the last six history turns, a 600-token cap, and a 12-second timeout. ImgBB uploads are proxied so the API key never reaches the browser.

---

## Payment & webhook lifecycle

Every rail ends in the same idempotent group finalisation. `paymentGroup` (`PAY…`) is the correlation key shared by every split order and transaction in a checkout.

```mermaid
sequenceDiagram
    autonumber
    participant C as Customer
    participant API as GreenBasket API
    participant DB as MongoDB
    participant GW as Payment gateway
    participant W as Stripe webhook

    C->>API: POST /api/orders (method)
    API->>DB: split cart by store → Orders + Transactions (Unpaid)
    alt Cash on Delivery
        API->>DB: finalisePaymentGroup (stock/coupon/cart)
        API-->>C: placed: true
        Note over API,DB: Manager marks Delivered → paymentStatus Paid
    else SSLCommerz
        API->>GW: create session (tran_id = paymentGroup)
        API-->>C: gatewayUrl
        C->>GW: pay
        GW-->>C: redirect /success?group=…
        C->>API: POST /api/orders/success { group, val_id }
        API->>GW: validation API (status, amount, tran_id)
        GW-->>API: VALID / VALIDATED
        API->>DB: Paid + Confirmed + finalise
    else Stripe
        API->>GW: Checkout Session (metadata.paymentGroup)
        API-->>C: gatewayUrl
        C->>GW: pay
        GW->>W: checkout.session.completed
        W->>API: POST /api/orders/webhook/stripe
        API->>API: HMAC-SHA256(t + "." + rawBody) vs v1
        API->>DB: Paid + Confirmed + finalise
    end
    API-->>C: fresh orders + transactions + total
```

### State vocabulary

| Field | Values | Set by |
| :-- | :-- | :-- |
| `status` | `Pending`, `Confirmed`, `Processing`, `Ready for Delivery`, `Out for Delivery`, `Delivered`, `Cancelled` | Checkout, payment confirmation, manager updates |
| `paymentStatus` | `Unpaid`, `Paid`, `Failed`, `Cancelled` | Verification callback, signed webhook, COD delivery, customer cancel |
| `Transaction.status` | `Unpaid`, `Paid`, `Failed`, `Cancelled` | Same transitions as its order group |

### Trust rules

- **Stripe is webhook-only.** Browser callbacks with `method: "Stripe"` are rejected with `403`; only a valid `stripe-signature` over the captured raw body can confirm payment.
- **SSLCommerz is validator-backed.** Success requires `VALID`/`VALIDATED`, an amount within 0.01 of the group total, and a matching `tran_id`. Missing credentials produce an explicit verification failure rather than a silent pass.
- **Replay is harmless.** Confirmation is skipped when the group is already `Paid`; `finalisePaymentGroup()` is only reached from the non-paid branch.
- **Gateway keys are optional at boot.** With no Stripe/SSLCommerz credentials, checkout still creates unpaid orders and returns `sandbox: true`; real confirmation requires configuring the rail.
- **Delivery pricing is per store.** ৳60 below ৳1,500 subtotal, free at or above it. Coupon discount is distributed proportionally across split orders.

---

## Environment

Copy `.env.example` → `.env` and fill real values. `.env` is gitignored; the example contains placeholders only.

| Variable | Required | Default | Purpose |
| :-- | :--: | :-- | :-- |
| `PORT` | — | `5000` | HTTP listen port |
| `NODE_ENV` | — | `development` | `production` forbids fallback JWT secrets |
| `MONGODB_URI` | ✅ | — | Atlas URI or `mongodb://127.0.0.1:27017/greenbasket` |
| `DB_NAME` / `MONGODB_DB_NAME` | — | `greenbasket` | Database name passed to `mongoose.connect` |
| `JWT_SECRET` | ✅ in prod | dev fallback | HS256 signing secret (`BETTER_AUTH_SECRET` accepted as alias) |
| `BETTER_AUTH_SECRET` | — | — | Alternative signing secret |
| `JWT_EXPIRES_IN` | — | `7d` | Token lifetime |
| `CLIENT_URL` | — | `http://localhost:3000` | Comma-separated CORS allowlist |
| `GOOGLE_CLIENT_ID` | — | — | Enables Google OAuth start/exchange |
| `GOOGLE_CLIENT_SECRET` | — | — | Server-side code exchange |
| `STRIPE_SECRET_KEY` | — | — | Enables Checkout Session creation |
| `STRIPE_WEBHOOK_SECRET` | — | — | Verifies `stripe-signature` |
| `SSLCOMMERZ_STORE_ID` | — | — | Enables SSLCommerz session + validation |
| `SSLCOMMERZ_STORE_PASSWORD` | — | — | Gateway credential |
| `SSLCOMMERZ_API_URL` | — | sandbox URL | Session endpoint (validator base is derived from it) |
| `IMGBB_KEY` | — | — | Enables the image proxy |
| `GEMINI_API_KEY` | — | — | Enables live Gemini answers; fallback otherwise |
| `GOOGLE_API_KEY` | — | — | Alias for `GEMINI_API_KEY` |
| `GEMINI_MODEL` | — | `gemini-2.5-flash` | Model used for `generateContent` |

---

## Run locally

```bash
git clone https://github.com/Pollab-Das/B14-A10-greenbasket-server.git
cd B14-A10-greenbasket-server
npm install
cp .env.example .env        # Windows: copy .env.example .env
# set MONGODB_URI and JWT_SECRET in .env
npm run dev                 # node --watch src/index.js
```

```bash
npm start                   # node src/index.js
npm run seed                # explicit seed; also auto-runs when Product count is 0
```

Verify:

```bash
curl http://localhost:5000/
curl http://localhost:5000/api/health
curl -X POST http://localhost:5000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@greenbasket.com","password":"Admin123"}'
```

### Seeded demo accounts

These credentials are part of the public seed fixture in `src/services/seed.js`, not runtime secrets.

| Role | Email | Password | Scope |
| :-- | :-- | :-- | :-- |
| Admin | `admin@greenbasket.com` | `Admin123` | Whole marketplace |
| Manager | `manager@greenbasket.com` | `Manager123` | Store 1 — Harvest Lane |
| Manager | `farhana@rootsandgrains.com` | `Manager123` | Store 2 — Roots & Grains |
| Customer | `customer@greenbasket.com` | `Customer123` | Personal basket & orders |

Seed volume: **4 stores · 10 users · 32 products · 3 coupons · 18 orders · 5 reviews**, with counters raised so new ids never collide.

### Seeded coupons

| Code | Discount | Minimum | Cap | Expires |
| :-- | :--: | :--: | :--: | :-- |
| `FRESH10` | 10% | ৳500 | ৳200 | 2027-06-30 |
| `BASKET15` | 15% | ৳1,500 | ৳350 | 2027-03-31 |
| `WELCOME5` | 5% | — | ৳100 | 2027-12-31 |

---

## Operations

| Control | Policy |
| :-- | :-- |
| Auth read (`GET /api/auth`) | 120 requests / 1 min / IP |
| Auth login / register / forgot | 10 requests / 15 min / IP |
| Other auth POST | 30 requests / 15 min / IP |
| Payment callbacks & checkout | 20 requests / 1 min / IP |
| AI assistant | 15 requests / 1 min / IP |
| Upload proxy | 10 requests / 1 min / IP |

Buckets are in-memory per process and emit `Retry-After` plus `{ error, retryAfter }` on `429`. Use a shared store (Redis) if running multiple replicas.

| Behaviour | Detail |
| :-- | :-- |
| Boot order | HTTP listener starts first; DB connects afterwards with 3s → 30s exponential retry |
| DB guard | All `/api/*` routes except `/api/health` return `503` until mongoose is connected |
| Logging | `[API] METHOD path -> status (ms)`; health checks are excluded; no tokens or credentials are logged |
| Error shape | `{ error }`; 5xx details are generic, CORS denials become `403` |
| Timeouts | Google 10s · Gemini 12s · ImgBB 15s · Stripe/SSLCommerz 10s |
| CORS | Exact origin allowlist from `CLIENT_URL`, credentials enabled, `stripe-signature` allowed |

### Troubleshooting

| Symptom | Cause / fix |
| :-- | :-- |
| `503` from every `/api` route | `MONGODB_URI` missing/placeholder or Atlas unreachable; check `/api/health` |
| `JWT_SECRET … required in production` | `NODE_ENV=production` with no signing secret set |
| `Origin … not allowed by CORS` | Add the frontend origin to `CLIENT_URL` (comma-separated) |
| `Invalid Stripe webhook signature` | Webhook secret mismatch, or a proxy modified the raw body; this server needs the exact bytes |
| `Payment could not be verified…` | SSLCommerz credentials missing or validator rejected amount/`tran_id` |
| `AI assistant is busy` | Upstream Gemini `429`; respect `retryAfter: 30` |
| `ImgBB upload is not configured` | Set `IMGBB_KEY` server-side |

---

## Deploy notes

1. **Runtime:** Node ≥ 20 (native `fetch`, `AbortController`). Set the start command to `npm start` and expose `PORT`.
2. **Database:** MongoDB Atlas with network access for the host/IP; set `MONGODB_URI` and `MONGODB_DB_NAME`. Seed once via `npm run seed` if the database starts empty.
3. **Secrets:** set `JWT_SECRET`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `SSLCOMMERZ_STORE_ID`, `SSLCOMMERZ_STORE_PASSWORD`, `IMGBB_KEY`, `GEMINI_API_KEY` in the platform's secret store — never in the repository.
4. **CORS:** set `CLIENT_URL` to the deployed frontend origin(s), no trailing slash needed.
5. **Stripe webhook:** register `https://<api-host>/api/orders/webhook/stripe` for `checkout.session.completed` and paste the endpoint secret into `STRIPE_WEBHOOK_SECRET`. Keep raw-body passthrough enabled (no body-rewriting middleware in front).
6. **SSLCommerz callbacks:** point gateway success/fail/cancel URLs at the frontend routes `/success`, `/fail`, `/cancel`; the frontend then posts the `group` (and `val_id`) back to the API using the Bearer token.
7. **Health check:** use `GET /api/health`; it returns `503` while the database is disconnected, which is useful for readiness probes.
8. **Scaling:** rate-limit buckets are per-process; move to a shared store before horizontal scaling. Multi-replica Stripe delivery is safe because group finalisation is guarded by `paymentStatus !== "Paid"`.
9. **Logs:** capture stdout/stderr; each request is logged with status and duration, and third-party failures are reported without leaking keys.

---

## Security

- Credentials live only in `.env`; `.env.example` holds placeholders and `.env`, `.env.*.local`, and `*.log` are ignored.
- Passwords use `scrypt` + per-user salt and constant-time comparison; JWTs are HS256 with an explicit allowlist of algorithms.
- Deactivated accounts are rejected at login and ignored during token extraction.
- Store isolation is enforced server-side on both reads and writes; client-supplied prices are ignored.
- Stripe confirmations require a signed webhook; SSLCommerz confirmations require validation against the gateway.
- ImgBB and Gemini keys are used only by the server; the browser never receives them.
- Error responses never echo stack traces, tokens, or upstream credentials.

---

<div align="center">

Built for **GreenBasket** · Developer **Pollab Das** · **B14-A10**

</div>
