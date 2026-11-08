# UI Phase 3 — Real data and truthful controls

Status: **3A audit complete; implementation paused pending approval.**

## Guardrails

- Work only on branch `abdullah`; never push, merge, force-push, or touch `main`.
- Keep API changes additive and preserve existing response fields.
- Use the existing local SQLite stores. Do not add an external database or a new
  dependency without a written justification.
- Never seed the real application database. Test fixtures and generated data must
  target temporary databases only; `scripts/gen_test_data.py` must refuse known
  real paths unless explicitly overridden.
- Leave the approval gate and Gemini declarations unchanged. Gemini declarations
  remain exactly `calculator`, `text_analysis`, and `current_datetime`.
- After every sub-step: run backend pytest, desktop pytest, TypeScript, lint, and
  the isolated Playwright suite; make a small conventional commit and stop for
  approval before the next sub-step.
- Shared files under `apps/api` are listed in `docs/PR_NOTES.md` for each step.

## 3A audit (no application edits)

The audit found the following sources of demo/fake/placeholder behavior:

### Workflows

- `apps/api/memory/workflow_store.py:11-12,72-97,128,159-177` defines and
  inserts three demo workflows whenever the table is empty. Phase 3B will remove
  startup seeding and leave a real empty state.
- The workflow UI already has a real create/run path, but duplicate/edit/delete,
  run history, and template-on-click behavior still need to be added in 3B.

### Memory

- `apps/api/services/memory_service.py:6-9,52` explicitly describes usage as
  presentational and computes `min(100, count * 4)`. This is the fake
  “capacity used” metric targeted by 3C.
- `apps/web/components/memory/memory-view.tsx:199-208` renders that metric as
  `Capacity used`; the page needs real type counts, byte size, dates, and
  verification breakdowns instead.
- The existing record browser is search-only and lacks the required filters,
  pagination, provenance drawer, typed add form, and confirmed delete flow.

### Research

- `apps/web/components/research/research-view.tsx:57-67` renders a disabled
  `New Note` control with “coming soon”.
- `apps/web/components/research/research-view.tsx:123-131` renders a disabled
  note-viewer action with “coming soon”.
- `apps/web/components/research/research-view.tsx:152-163` renders a disabled
  `Add an idea` control with “coming soon”.
- The page is still labelled “Lab notebook” and presents `ResearchNote` rows;
  3D will replace this with verified `ResearchPipeline` evidence plus real
  SQLite notes CRUD and an honest no-live-web-research message where applicable.
- `apps/api/models/knowledge.py:5-8` documents an older static research-notes
  endpoint; the old route/model boundary must be reconciled with the real
  pipeline without breaking additive API compatibility.

### Agents

- `apps/web/components/agents/agents-view.tsx:92-97` renders a disabled `New
  Agent` control with “coming soon”; 3E will remove the dead control.
- `apps/api/agents/base.py:13` uses “Base agent placeholder” as the generic
  description. This is an internal fallback label, but it must not surface as
  a fake capability in the real agent view.
- `apps/api/services/agents_service.py` currently exposes declared proficiency
  separately from measured success; 3E will ensure the UI also shows real run
  history, capabilities, limitations, and availability without invented values.

### Notifications and other startup seeds

- `apps/api/routes/chat.py:23-29` creates a “Welcome to AION” alert at module
  import time. This makes a fresh real app look pre-populated and will be
  removed or replaced with an explicitly user-triggered event in a later
  sub-step.
- `apps/api/services/gemini.py:64` describes a cache size as covering “demo
  usage patterns”. The cache is functional, but the wording should be made
  product-neutral during the relevant cleanup.
- `apps/api/services/langgraph.py:2`, `apps/api/database/__init__.py:1`,
  `apps/api/database/supabase.py:2`, and `apps/api/memory/pgvector.py:1,12`
  are explicit future-integration placeholders. They are not seeded data, but
  must remain clearly labelled as unavailable rather than rendered as working
  integrations.

### Disabled controls and placeholder copy sweep

The repository-wide search also found intentional disabled states for loading,
submission, empty selections, and unsaved settings. Those remain valid. The
user-facing dead controls that must be removed or made real are the three
Research controls above and `New Agent`; every remaining rendered control must
be verified as an actual state-changing action.

## Implementation order

### 3B — Workflows

Remove startup seeds. Add real edit/delete/duplicate operations, run history,
real counters and state, template suggestions that create only after a click,
and SSE updates. Add temp-DB tests and update the shared API file ledger.

### 3C — Memory

Replace capacity usage with real counts, SQLite byte size, oldest/newest rows,
verification breakdown, filters/search/pagination, provenance details, manual
user-saved memory, and confirmed deletion.

### 3D — Research

Expose verified pipeline evidence and provider/conflict state. Add SQLite notes
CRUD, tags, a real Run research form, and honest capability messaging.

### 3E — Agents

Remove the dead creation button. Show measured success and run counts separately
from declared proficiency, real recent run history, capabilities, limitations,
and availability.

### 3F — Tasks and settings

Add real task filters/sort/pagination/detail timeline/retry/delete. Add settings
export/import and typed local-data clearing. Verify chat memory and verification
flags change backend behavior.

### 3G — Sweep

Run repository-wide searches for demo/fake/placeholder/Lorem/coming-soon copy and
hardcoded counts, then verify every page's loading, empty, and error states in
both themes with isolated Playwright data.

## Verification and stop gate

3A changes documentation only. Runtime implementation, test-data generator,
and all gates are intentionally deferred until the user says `go` for 3B.
