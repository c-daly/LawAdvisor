# Legislative Insights MVP – Agent Instructions

## Current State
- Repository is empty; run `git init` before adding code.
- Plan for a Node.js 20 + TypeScript backend; no dependencies installed yet.

## Architecture North Star
- Core services: ingestion (OpenStates \u2192 normalized entities), retrieval (vector + metadata search), conversation orchestration (prompt assembly + LLM call).
- Proposed layout: `src/api`, `src/clients/openStatesClient.ts`, `src/services/{ingestion,conversation}.ts`, `src/routes/{bills,conversations}.ts`, `src/utils/logger.ts`.
- Persistence path: start with PostgreSQL for canonical bill/action data, add a vector store (pgvector or Pinecone) once retrieval is in place.

## External Integrations
- Primary datasource: OpenStates API v3 (`https://v3.openstates.org/`).
- Focus endpoints: `/bills` (use `updated_since`, `jurisdiction`, `classification` filters) and `/people` for sponsor metadata.
- Authenticate with header `X-API-KEY`; store as `OPENSTATES_API_KEY` in `.env` and never commit secrets.

## Developer Workflow
- Bootstrap tooling with `npm init -y`, TypeScript (`tsconfig.json`), ESLint, and Prettier.
- Prioritize API tests: create `tests/openstates/bills.spec.ts` exercising pagination, filtering, 401, and 429 flows against the live API (mark to skip in CI when key missing).
- Add npm scripts: `test` (Jest or Vitest), `lint`, and later `dev` (tsx or nodemon) once `src/app.ts` exists.

## Conventions & Patterns
- Keep HTTP handlers thin; delegate to services returning typed DTOs.
- Centralize OpenStates fetch/retry logic in `openStatesClient` (handle `Retry-After` backoff, map responses into internal models such as `BillSummary`, `BillAction`, `SponsorProfile`).
- Track incremental ingestion via timestamps (`lastFetchedAt`) to pull only new or updated bills.
- Use `pino` for structured logging and mask credentials in logs.

## Immediate Next Steps
1. Initialize the repo and TypeScript toolchain.
2. Generate OpenStates response types (e.g., with `openapi-typescript`) and implement `OpenStatesClient`.
3. Write integration tests for `/bills` happy path plus auth/rate-limit errors.
4. Scaffold an ingestion service stub that the tests can drive.

Let me know if any section needs more detail or if new workflows emerge that should be captured here.
