# Gap Analysis — Old DubPlan vs. Updated Dubplan-Feltiv

**Old app**: `Dubbing-Workflow-NN-Feltiv/Dubbing-Workflow-NN-Feltiv` (Node/Express/Drizzle backend, React/Vite/Wouter/shadcn frontend)
**New app**: `Dubplan-Feltiv-updated/Dubplan-Feltiv` (Django/DRF backend, Next.js/antd frontend)

## Method

Both codebases were compared by reading actual source files, not by trusting either app's own documentation. This matters: the old app's own `FEATURE_MATRIX.md` claims several features are missing (dialogue search/filter, emotion-tag editing, song marking, studio conflict detection, calendar view, dynamic budget calculation) that are, in fact, fully implemented in the code — that doc is stale and was **not** used as a source of truth here. Every "old app behavior" claim below is backed by a specific component file. Every "new app behavior" claim is backed by reading the current file in the updated repo.

## What's genuinely new and good in the updated repo

Before the gaps: the updated repo isn't a strict regression. Four substantial, complete pages were added that didn't exist in the original migration scaffold at all:
- **`/actors`** — a full global actor directory (search/filter, profile editing, previous-work history with stats) — comparable in scope to the old app's Actors page.
- **`/studios`** — a global studio/room manager **with a real day/week calendar view** (`UnifiedStudioCalendar`), ported from the old app's flagship calendar component. This is a genuine, non-trivial port.
- **`/projects`** — a flat cross-series project list.
- **`/series/[id]` + `/series/[id]/master-characters`** — series detail management and a series-level master-character registry UI, exercising models that had no UI at all in the original scaffold.

The gaps below are about the **project-level workflow tabs** (Dashboard, Script, Characters, Casting, Dialogues, Review, Schedule, Analytics) and the **global sidebar**, which is where the old app's depth of feature is concentrated and where the new app is currently thinnest.

---

## 1. Global Sidebar / Chrome

**Old app** (`client/src/components/app-sidebar.tsx`): Logo/brand, a **global search box** that live-filters across all Series and Projects as you type; nav links to Titles/Actors/Studios; a **Favorites section** (star/pin any Series or Project, persisted to `localStorage`, syncs across tabs via a `favorites-updated` window event, capped to top 3); an **Ongoing Projects section** (auto-sorted by workflow stage priority — recording > review > scheduling > casting — with status dot, dub-language, progress %); a **Recently Viewed section** (auto-tracked on every route change, persisted to `localStorage`, capped to top 3, each row has an inline pin button); theme toggle (light/dark).

**New app** (`src/components/AppShell/AppShell.tsx`): Logo/brand, plain nav links (Titles, Projects, Actors, Studios). No search, no favorites, no recently-viewed, no ongoing-projects widget. Theme toggle exists (`next-themes` + `AntdThemeProvider`).

**Gap**: Global search, Favorites (with localStorage persistence + cross-tab sync), Recently Viewed, and the Ongoing Projects auto-sorted widget are all missing.

---

## 2. Series List (`/`)

**Old app** (`client/src/pages/series-list.tsx`, 686 lines): Two-pane workspace. Left pane: searchable list of all Titles with type icon, project count, hover-reveal star/delete. "Add Title" dialog: name, description, type, source language (150+ languages), genre, base currency (14 currencies), and a **multi-select dub-language chip builder** (pick from dropdown, click + to add as a removable badge, validates ≥1 dub language). Right pane: selected series' project workspace — metadata header, search + **status filter chips** (All/Recording/Casting/Review/Completed) driven by a shared `deriveProjectWorkflow()` stage-derivation function, grid of `ProjectCard`s (progress bar, micro-stats, favorite star).

**New app** (`src/components/SeriesList/SeriesList.tsx`): A single antd `Table`/`Card` list of series (name, genre, type, status tag). No two-pane workspace, no dub-language multi-select chip builder on create, no project workspace embedded in this page (projects live entirely on the separate `/projects` page instead), no status filter chips, no favorites.

**Gap**: The two-pane "series → its projects" workspace model, the dub-language chip-builder on series creation, project status filter chips, and `ProjectCard`'s progress/micro-stat treatment are all missing (though `/projects` now covers *a* project list, just not this one's UX).

---

## 3. Series Detail (`/series/:id`)

**Old app** (`client/src/pages/series-detail.tsx`, 786 lines): Season/episode management (TV) or flat dub-project list (Movie). Each episode row shows **per-dub-language pill badges** that link to that language's project if it exists, or can be removed. **"Add Episode" dialog** includes a **checkbox list of dub languages to auto-create dub-projects for** (select-all toggle) — adding one episode can spin up N projects in one action. **"Add Dub Language" dialog** (on the series) includes a **checkbox list of existing episodes to backfill dub-projects for** — adding a language retroactively creates projects for every existing episode. Right sidebar: Dub Languages management, a link to the Series Master Registry, and summary stats.

**New app** (`src/components/Series/*` — read `pages/series/[id]/index.tsx`): Series detail page exists and orchestrates `core/dubbing_project/` (the backend's orchestration endpoint) to create per-episode/per-language projects, and has season/episode/dub-language management.

**Gap to confirm**: it's not yet confirmed whether the new page replicates the **cross-product auto-creation UX** (checkbox-driven bulk creation when adding one episode against N languages, or one language against N episodes) or only supports creating one project at a time. This is worth a direct UX check before assuming parity — the backend orchestration endpoint (`DubbingProjectView`) currently only creates one Series→Episode→Job chain per call, so bulk creation (if present in the new UI) would need to be calling it in a loop client-side; if that loop isn't there, this is a real gap, not just a UI-polish one.

---

## 4. Series Master Characters (`/series/:id/master-characters`)

**Old app** (`client/src/pages/series-master-characters-page.tsx`, 395 lines): Table of canonical series characters with linked-language badges. Create/Edit dialogs (canonical name + role type). Delete confirmation explicitly explains it only removes the series-level link, not underlying data. **"Manage Language Masters" dialog**: checkbox list of every per-language master character across all dub languages, to link/unlink to this series character.

**New app**: This page is new (didn't exist in the original scaffold) and covers the same underlying models (`SeriesMasterCharacter`, `SeriesMasterCharacterLink`). Confirmed present with CRUD.

**Gap**: Likely close to parity here — this is one of the stronger areas of the new app. No specific missing feature was identified in this page beyond what's called out in §5 below (the deeper per-language registry detail).

---

## 5. Language Master Characters (per-language continuity registry)

**Old app** (`client/src/pages/language-master-characters-page.tsx`, 303 lines — note: **not wired into the old app's own routing**, reachable only by direct URL, but fully built): Table with **possible-duplicate detection** (hover shows candidate duplicate names), Preferred Actor column with **status/warning badges** (retired/deceased/unavailable), a **Match column** showing how each character was resolved during parsing (`✓ Exact` / `+ New` / `≈ Fuzzy`) plus an Auto/Manual casting-provenance badge, First Seen/Last Seen episode, appearance count with hover tooltip listing every episode, and a pre-filled Merge action.

**New app backend** (`dubbing/services/continuity.py`): Character matching is **exact-normalized-name only** — no fuzzy matching, no duplicate detection, no Match-provenance tracking beyond `"new_registry_entry"` vs `"exact_normalized_name"`.

**Gap**: Fuzzy name matching, duplicate-candidate detection, and the richer per-language registry table (even though the old app never linked to it from its own nav, the underlying matching quality it exposes is real functionality worth replicating) are missing. This is a backend algorithm gap, not just a missing page — `continuity.py`'s `normalize_name()` would need real fuzzy-matching logic (e.g. token-sort ratio or similar) before a UI like this would have anything meaningful to show.

---

## 6. Projects List (`/projects`)

**Old app** (`client/src/pages/projects.tsx`, 201 lines): Status-group filter (All / Initial Setup & Casting / Active Production / Completed), sort options (Recently Created / Chronological / Name A-Z / Name Z-A), grid of `ProjectCard`s using the shared `deriveProjectWorkflow()` logic.

**New app** (`src/components/ProjectsList.tsx`): Flat table of all `JobEpisodeMap`s, filterable by `?series=` query param.

**Gap**: Status-group filtering, sort options, and the `ProjectCard` grid treatment (progress bar + micro-stats) are missing — it's a plain table today, not a filterable/sortable card workspace.

---

## 7. Project Dashboard (`/project/:id`)

**Old app** (`client/src/pages/project-dashboard.tsx`, 460 lines): A **5-step onboarding checklist** (Upload Script/Media → Review Characters → Review Dialogues → Cast Actors → Schedule Sessions) shown until the project has real content, each step clickable and dynamically describing progress (e.g. "3 characters identified"); once onboarded, collapses to a compact "X/5 done, next: Y" strip. 4 stat cards (Characters, Dialogues & Completion with progress bar, Est. Recording, Sessions). Estimation Accuracy card. **4 Recharts visualizations**: dialogue distribution per character, estimated session time per character, session status donut, character summary list.

**New app** (`src/components/ProjectDashboard/ProjectDashboard.tsx`): Job info card + a pipeline-stage progress bar with colored tags per stage (U001...P003). No onboarding checklist, no stat cards, no charts.

**Gap**: The onboarding checklist, all 4 charts, and the stat-card row are missing. The new dashboard shows pipeline-plumbing state (which stage codes are done) rather than the old app's task-oriented, data-rich landing page.

---

## 8. Script (`/project/:id/script`)

**Old app** (`client/src/pages/script-page.tsx`, 751 lines): **AI model picker** (GPT-4.1 vs Gemini 2.5 Flash, per-submission). Upload/Paste tabs; Upload tab has a real **drag-and-drop dropzone** (script + media simultaneously, broad extension allowlist, removable file chips, upload progress bar). **Real-time SSE transcription progress** for media uploads (`EventSource` at `/api/scripts/:id/transcription-stream`) — phases transcribing→parsing→done, with a per-clip status grid (pending/processing/done, timestamps). **Parsed summary card**: status badges, a metrics grid (characters/dialogues/scenes/duration), warnings banner, a read-only screenplay-style dialogue preview, extracted-character badges. **Parse summary toast** reports Matched Existing / Fuzzy Matched / Created New / Auto Casted / Preferred Actor Unavailable counts — visible proof the casting-inheritance pipeline ran during parse.

**New app** (`src/components/Script/Script.tsx`): A plain text `Input` for a script URL + Save button (PATCHes `source_scripts_link` directly), and a "Parse Script" button that calls the backend's synchronous parse endpoint. The component's own code comment states: *"there is no dedicated file-upload endpoint on the backend yet... swap this Input for a real Upload.Dragger once the upload endpoint exists."*

**Gap**: This is the single largest functional gap. Missing: real file upload (no endpoint exists on the backend at all — grep confirms zero Uppy/dropzone/FormData/multipart handling anywhere in the new app), the AI model picker, live SSE/progress UI for long-running parses, the parse-summary card (metrics/warnings/preview/extracted-characters), and the parse-summary toast counts. The backend's `parse` endpoint itself is synchronous (blocks until done) with no chunked-progress reporting mechanism, so replicating the SSE progress UI requires backend work, not just frontend.

---

## 9. Characters (`/project/:id/characters`)

**Old app** (`client/src/pages/characters-page.tsx`, 551 lines): **Grid/Table view toggle**. Grid cards show emotional-intensity badges (color-coded), actor assignment + computed cost, a "Cast Actor" CTA if unassigned. **Character detail dialog** on click (full stat breakdown + that character's dialogue lines). **Merge dialog** to fold a character into the language-master registry.

**New app** (`src/components/Characters/Characters.tsx`): A single antd `Table` (name, role, gender/age, dialogue count, word count, master-match tag). Row click navigates to Dialogues. No grid view, no detail dialog, no merge dialog, no emotional-intensity badge, no cost display.

**Gap**: Grid view, character detail dialog, merge-into-registry dialog, and emotional-intensity/cost display are missing.

---

## 10. Casting (`/project/:id/casting`)

**Old app** (`client/src/pages/casting-page.tsx`, 579 lines): **Auto-casting fires automatically** the first time the Casting tab opens for a project (`POST /api/projects/:id/auto-inherit`), pre-assigning actors from the same characters' prior-episode castings, confirmed via toast ("N characters automatically cast from previous episodes"). Header stat pills: Auto Casted / Left. Per-character **actor-history tooltip** ("History (N assignments)" — hover lists every actor + episode range). Cast state shows a **status/warning badge** if the actor is retired/deceased/unavailable/contract-ended — a real, visible business-logic warning. Editable "Negotiated Project Rate" separate from the actor's base rate.

**New app** (`src/components/Casting/Casting.tsx` + `CastingCharacterRow.tsx`, `useCastingBoard.ts`): Auto-suggestions are fetched and shown as an inline hint with an "Apply" button — **not applied automatically**. No actor-history hover tooltip (only a single suggestion reason string). No actor-availability warning badges (the `Actor` model's `status` field exists on the backend, but nothing in the casting UI surfaces "retired"/"deceased" as a warning).

**Gap**: Automatic silent auto-inherit-on-first-visit (vs. manual apply), the full actor-history tooltip, and actor-availability warning badges are missing. The negotiated-rate concept exists (`project_rate` field, editable in the assign form) so that part is close to parity.

---

## 11. Dialogue Editor (`/project/:id/dialogues`)

**Old app** (`client/src/pages/dialogue-editor.tsx`, 374 lines): Character summary table at top. **Search box** (dialogue content) + **character filter** dropdown. Dialogue rows use a **10-color deterministic character-color palette**. **Inline row editing**: re-assign character, edit an emotion-tag text input, toggle a Song button, Enter/Escape keyboard shortcuts to save/cancel.

**New app** (`src/components/DialogueEditor/DialogueEditor.tsx` + `RecordDialogueButton.tsx`): Character selector + a table of that character's dialogue lines, with a "mark recorded" action per row (session picker + confirm).

**Gap**: Search, character filter, character color-coding, and all inline editing (character reassignment, emotion-tag editing, song toggling, keyboard shortcuts) are missing. The new page covers *recording status* well but not *content editing*.

---

## 12. Review (`/project/:id/review`)

**Old app** (`client/src/pages/review-page.tsx`, 674 lines): A genuine media-review workspace — HTML5 **video player with a live caption overlay** (shows the currently-active dialogue line, colored by character, toggleable), auto **timing computation** if dialogues lack timestamps, a **synchronized script panel** that auto-highlights/auto-scrolls to the current line and supports click-to-seek + double-click-to-edit, and a collapsible **Timeline panel** with per-dialogue colored segments (click-to-seek), a **Web-Audio-API-rendered waveform** (canvas, downsampled amplitude), and a live playhead line.

**New app** (`src/components/Review/Review.tsx`): A `Steps` pipeline timeline plus two manual QC sign-off buttons (Q001 internal review, Q002 client sign-off) with a remarks field.

**Gap**: This is the second-largest functional gap. The entire media-review experience — video playback, caption overlay, synced script panel, timeline, and waveform — is missing. What exists instead is a QC-gate status tracker, which is a different (and much simpler) concept than the old app's Review page. No video upload/playback UI exists anywhere in the new app.

---

## 13. Schedule (`/project/:id/schedule`) + Dialogue completion tracking

**Old app** (`client/src/pages/schedule-page.tsx`, 767 lines + `DialogueWorkflowPrototype.tsx`, 465 lines): "Schedule Session" dialog with multi-actor/character picker, cascading studio→room select, a **live `StudioAvailabilitySummary` widget** (shows that room's hours/existing bookings/computed free slots as you pick a date), and a **live cost preview** (actor costs + studio cost = total, recalculated as inputs change). Validates against past dates and double-booking before submit. **"Mark Complete" is disabled for future-dated sessions.** **Post-Session Feedback dialog**: actual duration, retake count, complexity, a 1-5 performance slider, sync difficulty, notes. **"Track Completion"** opens `DialogueWorkflowPrototype` — a genuinely sophisticated bulk-action modal: dialogue lines grouped by character, status filter chips, **shift-click range-select, Cmd/Ctrl-click multi-select, and click-drag rubber-band selection**, a floating bulk-action bar ("N selected — Mark Recorded / Mark Pending"), and cross-session resolution (shows which *other* session a line was actually recorded in, if different from the one currently open).

**New app** (`src/components/Schedule/Schedule.tsx`): Studio/room selects, a 2-week availability list (not live-computed free-slots, just raw booking data), a booking form (date/time/character/actor/notes) that calls the backend's conflict-check-then-schedule endpoints, and a plain table of the job's sessions.

**Gap**: The live cost-preview breakdown, the `StudioAvailabilitySummary`-style free-slot computation inside the booking form, the post-session feedback form entirely, and the entire `DialogueWorkflowPrototype` bulk-completion-tracking modal (multi-select, drag-select, bulk mark recorded/pending, cross-session resolution) are missing. The backend has the pieces this would need (`SessionFeedback` model + `.../feedback/` endpoint exist; `Dialogue.record` endpoint exists per-line but nothing calls it in bulk).

---

## 14. Analytics (`/project/:id/analytics`)

**Old app** (`client/src/pages/analytics-page.tsx`, 283 lines): Estimation Accuracy %, a **dynamically computed** Total Est. Budget (actor rates × time + studio rates × session duration — the old app's own docs incorrectly claim this is hardcoded, it isn't), Session Completion %, Script Completion %. Two **grouped bar charts** (Estimated vs Actual Duration, Word Count vs Session Time). An **Estimation Log list** — one row per completed feedback log, with a deviation badge (green if within 5 minutes, red otherwise).

**New app** (`src/components/Analytics/Analytics.tsx`): 4 stat cards (estimated cost, actual cost, characters cast, variance) and **one** bar chart (estimated cost per character) plus a per-character cost table and time-tracking stats.

**Gap**: The second grouped bar chart, the session/script completion percentage cards, and the full Estimation Log list with per-entry deviation badges are missing. The new page's cost-focused framing is a reasonable but different angle than the old app's estimation-accuracy framing — both are valid, but the old app's specific views aren't reproduced.

---

## 15. Actors (`/actors`)

**Old app** (`client/src/pages/actors-page.tsx`, 924 lines): Master-detail layout, inline status select, 5 computed stat tiles (from previous-work history), previous-work section with 3-way filtering (language/year/role-type) and per-engagement "Rate Charged" tracking distinct from the actor's current base rate.

**New app**: A full actor directory exists (per the "what's new and good" section) covering profile CRUD and previous-work history.

**Gap**: Likely close to parity — this is one of the stronger areas of the new app. Worth spot-checking specifically: the 5 computed stat tiles (Total Projects/Episodes/Lead Roles/Supporting Roles/Languages Worked, all client-computed from work history) and the 3-way previous-work filter row, since those are the more intricate details that are easy to under-build even when the page "exists."

---

## 16. Studios (`/studios`)

**Old app** (`client/src/pages/studios-page.tsx`, 1964 lines — the largest page in the old app): List/Calendar toggle. List view has 4-level hierarchical CRUD (Studio→Room→Weekly Availability→Booking) with **live "Current Status" per room** (Occupied/Upcoming/Available, recomputed every minute, shows remaining minutes / next booking / today's session count). Calendar view (`UnifiedStudioCalendar`) has day/week toggle, studio/room-type filters, a **live "Bookings This Week" / "Live Now" counter** (pulses when >0), a 30-minute-resolution grid with a **self-correcting current-time redline**, click-to-book (pre-checks conflicts client-side before allowing the click), click-existing-booking-to-edit, and a **searchable IANA timezone combobox** for studio setup.

**New app**: A studios page with a real calendar exists (per the "what's new and good" section), porting `UnifiedStudioCalendar`.

**Gap**: This is the strongest area of the new app relative to the old one. Worth spot-checking: the live "Current Status" per-room widget (updates every minute) and the "Bookings This Week"/"Live Now" pulsing counters, since those are the kind of live-recompute details that are easy to miss even when the calendar grid itself is ported well.

---

## Full-parity checklist

Every gap above, restated as a flat checklist. Nothing here is prioritized — per direction, this is meant as a complete tracking list, not a sequenced roadmap.

### Sidebar / Global
- [ ] Global search box (live-filters Series + Projects)
- [ ] Favorites (star/pin Series or Project, localStorage-persisted, cross-tab sync)
- [ ] Recently Viewed (auto-tracked on route change, localStorage-persisted)
- [ ] Ongoing Projects widget (auto-sorted by workflow stage priority)

### Series List
- [ ] Two-pane workspace (series list + selected series' project grid)
- [ ] Dub-language multi-select chip builder on series creation
- [ ] Project status filter chips (All/Recording/Casting/Review/Completed)
- [ ] `ProjectCard` grid treatment (progress bar, micro-stats, favorite star)

### Series Detail
- [ ] Confirm/replicate cross-product auto-project-creation UX (checkbox-driven bulk creation on "Add Episode" against all dub languages, and on "Add Dub Language" against all existing episodes) — check whether this needs a backend loop around `DubbingProjectView` or a new bulk-creation endpoint

### Language Master Character Registry
- [ ] Fuzzy name matching in `continuity.py` (currently exact-normalized-name only)
- [ ] Duplicate-candidate detection UI
- [ ] Match-provenance badges (Exact/Fuzzy/New, Auto/Manual)
- [ ] Per-language registry table (first/last seen episode, appearance count with episode tooltip)

### Projects List
- [ ] Status-group filter (Initial Setup & Casting / Active Production / Completed)
- [ ] Sort options (Recently Created / Chronological / Name A-Z / Z-A)
- [ ] `ProjectCard` grid treatment

### Project Dashboard
- [ ] 5-step onboarding checklist (dynamic, clickable, progress-aware)
- [ ] Stat cards (Characters, Dialogues & Completion, Est. Recording, Sessions)
- [ ] Estimation Accuracy card
- [ ] Dialogue Distribution chart (bar, per character)
- [ ] Estimated Session Time chart (bar, per character)
- [ ] Session Status chart (donut)
- [ ] Character Summary scrollable list

### Script
- [ ] Real file-upload endpoint on the backend (script + media, multipart)
- [ ] Real drag-and-drop upload widget on the frontend
- [ ] AI model picker (e.g. GPT vs Gemini)
- [ ] Live parsing/transcription progress UI (backend needs a chunked-progress mechanism; SSE or polling both viable)
- [ ] Per-clip transcription status grid (if media transcription is chunked)
- [ ] Parse-summary card (metrics grid, warnings banner, dialogue preview, extracted-character badges)
- [ ] Parse-summary counts (matched/fuzzy/new/auto-casted) surfaced to the user

### Characters
- [ ] Grid view (toggle alongside table)
- [ ] Character detail dialog (full stat breakdown + dialogue lines)
- [ ] Merge-into-registry dialog
- [ ] Emotional-intensity badge
- [ ] Computed cost display (rate × estimated time)

### Casting
- [ ] Automatic silent auto-inherit-casting on first Casting-tab visit (not manual-apply-only)
- [ ] Toast confirmation + header stat pills (Auto Casted / Left) for auto-inherit
- [ ] Actor-history hover tooltip (every prior actor + episode range)
- [ ] Actor-availability warning badges (retired/deceased/unavailable/contract-ended)

### Dialogue Editor
- [ ] Search box (dialogue content)
- [ ] Character filter dropdown
- [ ] Character color-coding (deterministic palette)
- [ ] Inline character reassignment
- [ ] Inline emotion-tag editing
- [ ] Inline song toggle
- [ ] Enter/Escape keyboard shortcuts for inline edit save/cancel

### Review
- [ ] Video player with live caption overlay
- [ ] Auto timing computation for untimed dialogues
- [ ] Synchronized script panel (auto-highlight/scroll to current line)
- [ ] Click-to-seek from script panel
- [ ] Double-click inline dialogue editing from script panel
- [ ] Collapsible timeline with per-dialogue colored segments
- [ ] Audio waveform rendering (Web Audio API)
- [ ] Live playhead line synced to video position
- [ ] Video/media upload UI on this page (depends on the Script-page upload-endpoint gap above)

### Schedule
- [ ] Live cost-preview breakdown in the booking form (actor cost + studio cost = total, recalculated live)
- [ ] Live free-slot computation widget in the booking form (`StudioAvailabilitySummary`-equivalent)
- [ ] Post-session feedback form (duration, retakes, complexity, performance slider, sync difficulty, notes)
- [ ] Bulk dialogue-completion tracker modal (`DialogueWorkflowPrototype`-equivalent):
  - [ ] Group dialogue lines by character with per-group recorded/total counter
  - [ ] Status filter chips (All/Pending/Recorded)
  - [ ] Shift-click range-select
  - [ ] Cmd/Ctrl-click multi-select
  - [ ] Click-drag rubber-band selection
  - [ ] Floating bulk-action bar (Mark Recorded / Mark Pending / Clear)
  - [ ] Cross-session recorded-line resolution display

### Analytics
- [ ] Second grouped bar chart (Word Count vs Session Time, or equivalent)
- [ ] Session Completion % card
- [ ] Script/Dialogue Completion % card
- [ ] Estimation Log list with per-entry deviation badges

### Actors
- [ ] Confirm 5 computed stat tiles (Total Projects/Episodes/Lead/Supporting/Languages Worked)
- [ ] Confirm 3-way previous-work filter (language/year/role-type)
- [ ] Confirm per-engagement "Rate Charged" tracking distinct from base rate

### Studios
- [ ] Confirm live per-room "Current Status" widget (Occupied/Upcoming/Available, minute-level recompute)
- [ ] Confirm "Bookings This Week" / "Live Now" pulsing counters
