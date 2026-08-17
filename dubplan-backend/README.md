# dubplan-backend

Standalone Django/DRF backend for DubPlan (pre-dubbing localisation workflow),
built to mirror Feltiv's production backend ("Panther") conventions so a
later merge is a small, well-defined step rather than a redesign. See the
full plan at:
`C:\Users\Dell\.claude\plans\c-users-dell-downloads-dubplan-architec-swift-perlis.md`

Auth and multi-tenancy logic (login flow, token issuance, permission
enforcement) are explicitly deferred — but `account.EntityMaster`/`account.User`
now carry the full field shape Panther's real versions do (status, entity
type, Azure AD `oid`, role mapping), so building the auth layer later means
writing logic against an already-correct schema, not another migration. See
`account/models.py`'s module docstring for exactly what's included/excluded
and why.

## Apps

- `internal/` — base model classes (`HashIDModel`, `CustomTimeStampedModel`,
  `CustomTimeStampedActivatorModel`) + reference/master data (Language,
  FileFormat, ProductGroup, ProductMaster, ModelMaster, JobFlowHeader,
  EntityType, RoleType). Mirrors Panther's real `internal` app field-for-field.
- `account/` — `EntityMaster`, `User`, `AzureToken`, `UserRoleMap` — schema
  mirrors Panther closely (see model docstring for the trimmed-down bits),
  but no login views, no Azure AD B2C integration, and no permission
  enforcement are wired up yet. `User`/`AzureToken`/`UserRoleMap` are
  deliberately **not** exposed via the API (the project-wide `AllowAny`
  permission class would make them publicly readable) — only
  `EntityMaster` has a read-only endpoint, matching other reference data.
- `core/` — `ProjectHeader → JobHeader → JobDetail → JobAsset` + `JobFlowStatus`,
  mirroring Panther's real `core` app (only deviation: `entity` is nullable
  here since tenancy isn't wired up yet).
- `dubbing/` — everything DubPlan-specific: Series/Season/Episode, character
  continuity registry, casting/actor pool, studio/scheduling, recording
  sessions, cost estimation. Links into `core` non-invasively (FKs point from
  `dubbing` into `core`, never the reverse).

## Setup

```bash
pip install -r requirements.txt
cp .env.example .env   # fill in DATABASE_URL to use Postgres; omit for sqlite
python manage.py migrate
python manage.py seed_dubbing      # seeds ProductGroup=DB, languages, file formats, JobFlowHeader stage codes
python manage.py createsuperuser
python manage.py runserver
```

Browsable API root: `http://localhost:8000/api/v1/{account,internal,core,dubbing}/`
Admin: `http://localhost:8000/admin/`

## Key endpoint

`POST /api/v1/core/dubbing_project/` — orchestration endpoint (mirrors
Panther's `core/products/*.py` pattern) that creates the full
Series/Season/Episode → ProjectHeader/JobHeader/JobDetail/JobAsset →
JobEpisodeMap chain in one call. See `core/products/dubbing.py`.

## AI script parsing

`POST /api/v1/core/job_asset/{id}/parse/` calls the existing `python_parser`
FastAPI microservice (from the original DubPlan repo, untouched) via
`dubbing/services/parser_client.py` — a direct re-implementation of
`server/services/pythonParser.ts`'s contract. Poll
`GET /api/v1/core/job_asset/{id}/parse-status/` for progress instead of the
old SSE stream (Express is retired; see the plan doc's streaming/async UX
notes).

## Deviations from Panther (tracked, temporary)

See the plan doc's "Explicit, tracked deviations from Panther" table —
nullable `entity` fields, a distinct `HASHID_FIELD_SALT`, and a minimal
`account` stub. All are called out in code comments at their definition site.
