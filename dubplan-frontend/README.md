# DubPlan Frontend

Standalone Next.js frontend for DubPlan (dubbing pre-production workflow tool). This is a fresh rebuild on Next.js 13 (Pages Router) / antd / react-query v3 / zustand, replacing the previous React/Vite/Wouter/shadcn stack, so it can eventually be folded into Feltiv's production frontend ("FeltivFront") as a directory copy rather than a rewrite.

See the approved migration plan (`Align DubPlan with Feltiv's Core Architecture`) for full context, model mapping, and the phased build order this repo follows. This repo currently covers **Phase 0**: project scaffold plus one working vertical slice (Series List -> Project Dashboard shell with all 8 project tabs wired up, 7 of them placeholder).

This app is standalone and independently run — it does not import from or call the real FeltivFront or Panther repos, and it runs against its own backend (`dubplan-backend`, not yet built as of this pass) or no backend at all.

## Getting started

```bash
npm install
npm run dev
```

Open http://localhost:3000.

`npm run build` / `npx tsc --noEmit` should both complete without errors.

## Backend API base URL

The API client (`src/utils/apiWithoutEncryption.ts`) reads its base URL from the `SERVER_URL` environment variable, falling back to `http://localhost:8000/api/v1/` if unset. Create a `.env.local` with:

```
SERVER_URL=http://localhost:8000/api/v1/
```

pointing at wherever the DubPlan Django backend ends up running. Until that backend exists, pages that fetch data (e.g. the series list on `/`) render a loading skeleton and then an inline warning instead of crashing.

## Conventions

Mirrors FeltivFront's folder layout and patterns so a later merge is a low-friction copy:

- `src/pages/` — thin (3-5 line) page wrappers only; real UI lives in `src/components/<Feature>/`.
- Path aliases: `@components`, `@hooks`, `@utils`, `@contexts`, `@constants`, `@styles`, `@assets`, `@types` (see `tsconfig.json`).
- Server state via `react-query` v3, called inline per component — no centralized query-hooks layer.
- `zustand`, scoped per-feature only where local interaction state needs it — never one global store.
- All API calls go through `src/utils/api.ts` / `src/utils/apiWithoutEncryption.ts` — never raw `fetch`.
- Auth is stubbed out entirely for now (`src/components/AuthWrapper/AuthWrapper.tsx` renders its children unconditionally) — see the plan doc's "Auth seam" subsection.
- `next.config.js` deliberately does **not** set `output: 'export'` yet; that's deferred until the real FeltivFront merge.
