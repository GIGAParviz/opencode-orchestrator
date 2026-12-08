---
name: backend-engineering
description: Use when changing an API, server-side workflow, database schema, or persistence behavior.
---

# Backend Engineering

1. **Contract:** Identify callers and pin request/response shapes, status codes, and failure behavior. Keep existing callers working or provide a migration path.
2. **Trust boundaries:** Validate shape, bounds, and business invariants at HTTP, queue, and other untrusted inputs. Authorize the action on the specific resource; authentication alone is not enough.
3. **Persistence:** Use parameterized queries. Protect multi-write invariants with transactions and database constraints. Stage incompatible migrations so old and new code can coexist; verify the backfill before removing old data, and document rollback or recovery.
4. **Retries:** For retryable writes, persist an idempotency key scoped to the caller and operation. Enforce uniqueness under concurrency, reject reuse with a different payload, and return the prior result for a matching retry.
5. **Errors:** Use stable error codes and actionable client messages. Log structured context and a correlation ID internally without secrets or sensitive payloads.

Test the contract, rejected input and access, repeat/concurrent writes, and any applicable migration and recovery path.
