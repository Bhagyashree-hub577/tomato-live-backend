# Architecture

## Overview
Express HTTP server (`index.js`) with raw-body capture for webhook verification and in-memory state (`actors`, `orders`, `offers`, `idempotencyMap`, `processedWebhooks`).

## Key Flows
- **Actors & Offers:** `POST /api/eval/actors` seeds riders/restaurants/customers; order creation generates pending rider offers.
- **Idempotency:** `POST /api/orders` requires `Idempotency-Key` and replays existing orders on retry.
- **State Machine:** Enforces allowed transitions (`PLACED -> ACCEPTED -> READY -> PICKED_UP -> DELIVERED`, plus `CANCELLED`).
- **Webhooks:** `POST /api/payments/webhook` validates `X-Signature` (`t=...,v1=...`) via HMAC-SHA256 and deduplicates webhook IDs.

## Trade-offs & Next Steps
- Current storage is in-memory (resets on Render free-tier sleep/restart).
- Next: PostgreSQL for persistence, Redis for distributed locks/idempotency, WebSockets for live tracking, and automated tests.
-
