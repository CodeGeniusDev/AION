# PR #1 Reviewer Guide (abdullah → main) — for Mahnoor

Purpose of the branch: **human-in-the-loop desktop approvals + phased
desktop build-out** (Phases 0–7). No commits touch `main`; the branch is a
clean fast-forward over both `origin/main` and `origin/mahnoor` (both are
ancestors — verified 2026-11-02, zero merge conflicts).

Per-phase chronological log: `docs/PROGRESS.md`. Phase design docs:
`docs/plans/phase0..7.md`.

---

## 1. Shared apps/api files — what changed and why

| File                                                                                                                                                       | Change                                                                                                                                                                                                                                                     | Why                                                                                                                                                                                                                                                                  |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | ------ | ---- | -------- | --------- |
| `config.py`                                                                                                                                                | +10 settings (all with safe defaults, listed in §3)                                                                                                                                                                                                        | approval ledger, bridge client, scheduler, workflow/schedule stores are all env-opt-in; defaults keep current behavior (in-memory DBs, scheduler off, auth off)                                                                                                      |
| `main.py`                                                                                                                                                  | +14 lines: include 5 new routers (`approvals`, `desktop`, `workflows`, `schedules`, `voice`) and start the opt-in scheduler thread                                                                                                                         | pure additive wiring; no existing middleware/route order changed                                                                                                                                                                                                     |
| `.env.example`                                                                                                                                             | +24 lines: new env docs, no real values                                                                                                                                                                                                                    | onboarding template only                                                                                                                                                                                                                                             |
| `models/tasks.py`                                                                                                                                          | `TaskStatus` union extended with `"pending_approval"`                                                                                                                                                                                                      | approvals create tasks that await a human; existing statuses unchanged                                                                                                                                                                                               |
| `models/chat.py`                                                                                                                                           | `ChatResponse` gained optional `pending_approval: dict \| None`                                                                                                                                                                                            | additive; old clients ignore it (backward-compat guarantee §4)                                                                                                                                                                                                       |
| `routes/chat.py`                                                                                                                                           | after generating a reply, calls `chat_approval.handle_chat_desktop_request()` and attaches the pending-approval info to the response                                                                                                                       | the Phase 2 chat→approval link; create-only by construction                                                                                                                                                                                                          |
| `routes/approvals.py` (NEW)                                                                                                                                | queue list/get/approve/reject + `/api/audit`                                                                                                                                                                                                               | the human decision surface; role-gated (`WRITE_ROLES`) when auth is on                                                                                                                                                                                               |
| `routes/desktop.py` (NEW)                                                                                                                                  | `POST /api/desktop/execute` (creates a pending approval — never executes directly) + `GET /api/desktop/health`                                                                                                                                             | health degrades to `{"online": false}` instead of erroring                                                                                                                                                                                                           |
| `routes/workflows.py`                                                                                                                                      | demo data replaced by real store: GET list/detail, POST create, POST `{id}/run`                                                                                                                                                                            | same response shape as the old demo payload; `runs` is now a real counter, `state` derives from real execution                                                                                                                                                       |
| `routes/schedules.py` (NEW)                                                                                                                                | schedule CRUD (list/get/create/pause/resume/delete)                                                                                                                                                                                                        | auth + tenant scoped like approvals; creation only queues pending approvals                                                                                                                                                                                          |
| `routes/voice.py` (NEW)                                                                                                                                    | `GET /api/voice/status`, `POST /api/voice/say`                                                                                                                                                                                                             | availability-as-data; uninstalled optional deps are 200 JSON states, never crashes                                                                                                                                                                                   |
| `services/approval_service.py` (NEW)                                                                                                                       | ledger lifecycle: request → pending → (human) approve → claim → grant → execute; atomic transitions + append-only audit                                                                                                                                    | the single enforcement point for "nothing runs without a human"                                                                                                                                                                                                      |
| `services/desktop_bridge_client.py` (NEW)                                                                                                                  | HTTP client for the local bridge (shared secret header, one-time grant header)                                                                                                                                                                             | server-to-server only; secret never accepted from or returned to the frontend                                                                                                                                                                                        |
| `services/chat_approval.py` (NEW)                                                                                                                          | heuristic + optional LLM classifier that can ONLY produce pending rows                                                                                                                                                                                     | classifier uses plain `generate()` — physically cannot invoke tools; parameter whitelist drops spoofed keys (`token                                                                                                                                                  | grant | secret | hash | approval | approve`) |
| `services/schedule_runner.py` (NEW)                                                                                                                        | clock-injectable tick loop; at fire time calls `request_execution` only; backpressure: one outstanding decision per schedule                                                                                                                               | scheduled actions never auto-execute                                                                                                                                                                                                                                 |
| `services/workflows_service.py`, `memory/workflow_store.py`, `memory/schedule_store.py`, `memory/approval_store.py`, `memory/task_store.py` (NEW/extended) | SQLite-backed stores, `CREATE TABLE IF NOT EXISTS` on init, additive column migration for schedules (`tenant_id`)                                                                                                                                          | in-memory default when no DB path is set, so tests and dev need no files                                                                                                                                                                                             |
| `tools/registry.py` + `tools/schema.py` + `tools/local_tools.py`                                                                                           | desktop tools registered in a SEPARATE namespace from model-exposed function declarations                                                                                                                                                                  | **Gemini still sees exactly `calculator`, `text_analysis`, `current_datetime`** — enforced by `test_desktop_tools_isolation.py` and `test_chat_approvals.py`                                                                                                         |
| `routes/test_fixture.py` (NEW, Phase 2A)                                                                                                                   | five `POST /api/_test/{reset,seed/task,seed/alert,seed/conversation,seed/profile}` handlers, each guarded by `AION_TEST_MODE=1`; when the flag is unset they raise `HTTPException(404, "Not Found")` with the same body shape the global 404 handler emits | lets Playwright seed deterministic state without touching the developer's real stores; production deployments never set the flag so the routes are indistinguishable from unknown paths. Proven by `apps/api/tests/test_test_fixture_phase2a.py::TestTestModeGuard`. |
| `main.py` (Phase 2A diff)                                                                                                                                  | `+2` lines: `from routes.test_fixture import router as test_fixture_router` + `app.include_router(test_fixture_router, prefix="/api")`                                                                                                                     | additive wiring only; the router self-guards so including it unconditionally is safe. Existing route order and middleware untouched.                                                                                                                                 |

## 2. New endpoints (19)

All follow existing patterns: `response_model` + auth dependency +
rate limits; cross-tenant reads return 404.

- Approvals: `GET /api/approvals`, `GET /api/approvals/{id}`,
  `POST /api/approvals/{id}/approve` (202), `POST /api/approvals/{id}/reject`,
  `GET /api/audit`
- Desktop: `POST /api/desktop/execute` (202, creates pending approval),
  `GET /api/desktop/health`
- Workflows: `GET /api/workflows`, `GET /api/workflows/{id}`,
  `POST /api/workflows` (201), `POST /api/workflows/{id}/run`
- Schedules: `GET /api/schedules`, `GET /api/schedules/{id}`,
  `POST /api/schedules` (201), `POST /api/schedules/{id}/pause`,
  `POST /api/schedules/{id}/resume`, `DELETE /api/schedules/{id}`
- Voice: `GET /api/voice/status`, `POST /api/voice/say`
- Chat (existing endpoint): response gains `pending_approval` field

## 3. New environment variables (apps/api/.env.example has details)

| Var                            | Default                     | Notes                                                                                              |
| ------------------------------ | --------------------------- | -------------------------------------------------------------------------------------------------- |
| `AION_AGENT_BRIDGE_URL`        | `http://127.0.0.1:8080`     | local desktop bridge                                                                               |
| `AION_AGENT_SECRET`            | empty                       | REQUIRED to execute anything; the bridge refuses empty/placeholder secrets. Env-only, never logged |
| `AION_BRIDGE_TIMEOUT_SECONDS`  | `30`                        |                                                                                                    |
| `AION_PROTECTED_DESKTOP_TOOLS` | 8 tools incl. `social_post` | comma list; anything not protected/known is 404 everywhere                                         |
| `AION_APPROVAL_DB_PATH`        | empty = in-memory           | SQLite ledger                                                                                      |
| `AION_APPROVAL_TTL_SECONDS`    | `300`                       | expired requests can never run                                                                     |
| `AION_APPROVAL_DISPATCH_ASYNC` | `1`                         | `0` dispatches inline (tests use this)                                                             |
| `AION_WORKFLOW_DB_PATH`        | empty = in-memory           |                                                                                                    |
| `AION_SCHEDULE_DB_PATH`        | empty = in-memory           |                                                                                                    |
| `AION_SCHEDULER_ENABLED`       | `0`                         | daemon thread only when explicitly on                                                              |

Desktop-side (`desktop/.env.example`): `AION_AGENT_SECRET`, and Phase 7
placeholders `AION_SOCIAL_META_*`, `AION_SOCIAL_PINTEREST_*`,
`AION_SOCIAL_TIKTOK_*` (all empty → dry-run only).

## 4. Backward-compatibility guarantees

- No existing endpoint URL, method, or response field changed shape.
  Additions only (`pending_approval` in chat, `runs`/`state` semantics in
  workflows keep the old field set).
- The frontend consumes these additively (`types/index.ts`,
  `services/api.ts` follow existing call patterns); no new npm deps
  (Web Speech wrapper is hand-typed).
- `AION_REQUIRE_AUTH` opt-in semantics unchanged; with auth off, everything
  behaves as before on the `default` tenant.
- All new stores default to in-memory unless a DB path env is set — CI and
  test suites stay hermetic (`:memory:`).
- Gemini function declarations verified by tests to remain exactly
  `calculator, text_analysis, current_datetime`.

## 5. New SQLite tables (created idempotently on first use)

- `approval_requests`, `audit_log` (approval store)
- `tasks` (task store — status may be `pending_approval`)
- `workflows` (workflow store, seeds 3 demo rows once)
- `schedules` (schedule store; has an additive `ALTER TABLE` migration for
  `tenant_id` guarded by `PRAGMA table_info`)
- existing `memories` / `conversations` / `messages` / `alerts` untouched

## 6. Threat model — what reviewers must not let slip

- Chat, scheduler and LLM paths can **only create pending approvals**.
  Approving, executing, or seeing grant tokens is physically unreachable
  from them (spied/ExplodingBridge tests prove zero calls).
- Bridge enforces two gates: shared secret + one-time, tool-bound,
  expiring grant hash (SHA-256 only; raw tokens never stored).
- Config decides security-relevant modes (browser headlessness, voice
  backends, social live mode) — request parameters are ignored.
- OAuth tokens live only in `~/.aion` (0600, symlink/permission-refusing
  vault) and never enter git, logs, results, or the audit trail.

## 7. How to run the full suite

```bash
# Backend (456 tests)
cd apps/api && ../../.venv/bin/python -m pytest tests/ -q

# Desktop bridge (63 tests)
cd desktop && ../.venv/bin/python -m pytest tests/ -q

# Frontend gates
cd apps/web && npx tsc --noEmit && npm run lint

# Playwright smoke (needs dev server, see e2e/smoke.spec.ts)
cd apps/web && npx playwright test

# Preflight before any real run
bash scripts/preflight.sh
```

## 8. Known follow-ups (intentionally not in this PR)

- Live social posting is dark: needs owner developer apps/credentials +
  TikTok & `instagram_content_publish` app review (docs/PROGRESS.md).
- `business_schedule` tool, browser click/type, PyAutoGUI-grade input:
  planned, not built.
- Docker/compose updates: see docs/DEPLOYMENT.md (bridge stays a HOST
  process — never containerized with host access).

## 9. UI Overhaul Phase 1 — shared apps/api files (for Mahnoor)

All changes are ADDITIVE/backward compatible; the approval gate, threat
model and Gemini tool declarations (calculator, text_analysis,
current_datetime) were not touched and their tests stay green.

| File                                                                                                                                                                                                                   | Change                                                                                                                                                   | Why                                                                                                                                     |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `models/settings.py`, `routes/settings.py`                                                                                                                                                                             | theme Literal extended with `"dark"`; legacy `"dim"` normalized to `"dark"` on read and write                                                            | single light/dark/system vocabulary across header, Settings and Profile                                                                 |
| `memory/alert_store.py`, `models/notifications.py`, `routes/alerts.py`                                                                                                                                                 | additive `created_at` (ISO) and `link` fields on alerts (+ task-alert deep links)                                                                        | bell popover needs relative time and real deep-links (`/tasks?open=ID`, `/desktop?approval=ID`)                                         |
| `memory/profile_store.py` (NEW), `models/profile.py` (NEW), `routes/profile.py` (NEW)                                                                                                                                  | SQLite profile + persisted settings store (`AION_PROFILE_DB_PATH`, default git-ignored `apps/api/.data/profile.db`), GET/PUT `/api/profile`              | header/greeting/Profile read ONE real profile; settings survive restart; conftest forces a temp path so tests never touch the real file |
| `routes/search.py` (NEW), `models/search.py` (NEW), `main.py`                                                                                                                                                          | additive GET `/api/search?q=&limit=` — 8 grouped collectors over existing stores, ranking, tenant isolation; approval/schedule parameters NEVER returned | global search without new DBs or demo data                                                                                              |
| `security/redaction.py` (NEW), `routes/chat.py`, `models/chat.py`                                                                                                                                                      | credentials stripped at the chat request boundary BEFORE store/model/approval/alert paths; additive `ChatResponse.warnings: list[str]`                   | Secret Guard: raw values never reach conversation store, memory, logs, approval params or Gemini                                        |
| `config.py`, `.env.example`                                                                                                                                                                                            | +`profile_db_path` setting, env documented                                                                                                               | follows the existing AION\_\*\_DB_PATH pattern                                                                                          |
| `services/dashboard_service.py`, `services/task_service.py`, `routes/events.py`, `cognitive_bus/bus.py`, `services/approval_service.py`, `services/startup_guard.py`, `models/dashboard.py`, `models/notifications.py` | 1A–1C support: real dashboard intelligence fields, event stream wiring, startup warning tweaks consumed by the new header/shell                          | additive fields only — response shapes of existing endpoints unchanged                                                                  |
| `tests/conftest.py` + 8 new test modules                                                                                                                                                                               | temp profile-DB env, agent-registry isolation snapshot, ~140 new tests (search, profile, alerts, redaction tables, shell endpoints)                      | test data lives only in temp/in-memory DBs                                                                                              |

## 10. UI Overhaul Phase 2B — shared apps/api files (Real-time SSE Event Hub)

All changes are ADDITIVE. The approval gate, threat model, Gemini tool
declarations and all existing response shapes remain untouched.

| File                                                                      | Change                                                                                                                                | Why                                                                                                                      |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `realtime/__init__.py`, `realtime/hub.py`, `realtime/publishers.py` (NEW) | EventHub (ring buffer, per-client queues, backpressure, connection cap, thread-safe publish), typed publisher wrappers                | Core SSE infrastructure: tenant-scoped notifications without leaking secrets; hub failure NEVER blocks the approval gate |
| `routes/stream.py` (NEW)                                                  | `GET /api/stream` (text/event-stream) — auth via `get_current_principal`, Last-Event-ID resume, 15 s heartbeat, 503 on cap            | Single real-time endpoint for the frontend RealtimeProvider (Phase 2C)                                                   |
| `main.py` (2B diff)                                                       | +2 lines: `from routes.stream import router as stream_router` + `app.include_router(stream_router, prefix="/api")`                    | Pure additive wiring                                                                                                     |
| `services/approval_service.py`                                            | 5 `publish_approval_*()` calls after committed transitions: created, rejected, running, completed, failed                             | Terminal approval events for live UI updates; payloads carry ONLY ids + status strings                                   |
| `memory/task_store.py`                                                    | 1 `publish_task_updated()` call in `update_status()` after DB write                                                                   | Every task transition fires an SSE event regardless of caller                                                            |
| `memory/alert_store.py`                                                   | 1 `publish_alert_created()` call in `create()`                                                                                        | New alerts notify subscribers in real time                                                                               |
| `memory/consolidation.py`                                                 | 1 `publish_memory_written()` call after episodic+semantic writes                                                                      | Memory consolidation signals propagate to the UI                                                                         |
| `routes/chat.py`                                                          | 2 publisher calls after saving an assistant reply: `publish_conversation_updated`, `publish_task_updated`                             | Conversation and task state changes are live                                                                             |
| `routes/desktop.py`                                                       | 2 `publish_bridge_status()` calls in `/api/desktop/health` (reachable and not)                                                        | Bridge connectivity is visible without polling                                                                           |
| `services/schedule_runner.py`                                             | 1 `publish_schedule_fired()` call after successful fire                                                                               | Scheduled approval requests notify the UI                                                                                |
| `services/workflows_service.py`                                           | 2 `publish_workflow_run_updated()` calls (failure path, success path)                                                                 | Workflow completion is real-time                                                                                         |
| `tests/test_realtime_hub_phase2b.py` (NEW)                                | 9 tests: ordering, Last-Event-ID resume, tenant isolation, redaction, backpressure drop-oldest, connection cap, hub-failure isolation | Proves the 6 contract points required by the spec                                                                        |

## 11. UI Overhaul Phase 2E — gates and live E2E

Phase 2E remains additive and isolated from developer data. The theme sweep
now waits for the requested `data-theme`, computed body background,
`color-scheme`, fonts, and two animation frames before auditing surfaces and
contrast. The full Playwright suite ran three consecutive times with retries
disabled: `57 passed` on each run.

`apps/web/e2e/realtime.spec.ts` runs only with `AION_LIVE_E2E=1`. It starts a
real `aion_desktop.bridge` process with a test-only environment secret and a
disposable workspace, then proves task/approval visibility across two browser
contexts, exactly-once `file_write`, bridge kill → health score reduction and
pending 503, bridge restart → live recovery, UI reconnect state, and
Last-Event-ID replay. The captured SSE payloads contain only event type, id,
task id and status; no secret, token, or unredacted parameter data is emitted.

The shared Gemini declaration contract is unchanged and still exactly:
`calculator`, `text_analysis`, `current_datetime`.

Final live evidence tail:

```text
LIVE TASK/APPROVAL task=Live task 1794141797840 approval=appr-e7bc277b visible_in_context_b=true
LIVE HEALTH score_before=97 score_after=87 bridge=unavailable
LIVE DB ROW after_503 {"id":"appr-0e948237","status":"pending_approval","error":null}
LIVE BRIDGE restarted=true approval=appr-0e948237 status=completed
LIVE SSE EVENT IDS before=122 after=123
LIVE SSE PAYLOADS {"type":"task.updated","id":"test-333d118cb462","status":"completed"}
2 passed (17.9s)
```

## 12. UI Phase 3A — audit and plan

`docs/plans/ui-phase3.md` records the audit and implementation order for
removing demo/fake data. This sub-step changes documentation only; no shared
`apps/api` runtime files were modified. The first audit targets workflow
startup seeds, the memory `count * 4` capacity presentation, the welcome-alert
startup seed, disabled Research/Agent controls, and explicit future-integration
placeholders. Implementation is paused at 3A pending approval.

## 13. UI Phase 3B — real workflows

Shared `apps/api` files changed in 3B:

| File | Change |
| --- | --- |
| `memory/workflow_store.py` | Removed startup seeds; added workflow CRUD and persistent run-history table. |
| `models/workflows.py` | Added additive update, template, and run-history schemas. |
| `services/workflows_service.py` | Added safe templates, edit/duplicate/history operations, and start/finish SSE events. |
| `routes/workflows.py` | Added additive template, edit, duplicate, delete, and run-history endpoints. |
| `routes/chat.py` | Removed the startup welcome-alert seed. |
| `tests/test_workflows.py` | Proves fresh stores are empty, unsafe agents are rejected, CRUD/templates/history work, and SSE start/finish events publish. |

The frontend workflow page now renders user-clicked template suggestions,
real CRUD/history actions, and live run refreshes. No desktop, browser, file,
or social tool can enter a workflow because create and edit share the strict
model-safe agent whitelist.

## 14. UI Phase 3A — approval card UX + hydration fix (branch `abdullah`)

Shared `apps/api` files changed in 3A (all additive; approval gate,
one-time grant, params redaction and Gemini declarations untouched):

| File | Change |
| --- | --- |
| `models/approval.py` | Additive `execution_mode` field on approval responses. |
| `routes/approvals.py` | Approve response now reports `execution_mode`. |
| `routes/desktop.py` | `/api/desktop/health` reports `configured` + bridge `social` platform modes. |
| `routes/test_fixture.py` | TTL override for expiry tests; `POST /api/_test/bridge-status` publishes a real `bridge.status` SSE event (404-guarded, `AION_TEST_MODE` only). |
| `services/approval_service.py` | `execution_mode_for` derived from real config/vault state; TTL override for fixtures. |
| `tests/test_desktop_approvals.py`, `tests/test_test_fixture_phase2a.py` | Backend coverage: execution_mode safety, fixture guards. |

`desktop/aion_desktop/bridge.py` `/health` now reports per-platform social
`dry_run`/`live` modes from actual config + `TokenVault` state (no secrets
in the payload); covered by `desktop/tests/test_social.py`.

Frontend: `approval-queue.tsx` rework (bridge chip, disabled Approve,
countdown/expiry, dry-run badge, bridge-start disclosure + copy, human
tool labels), shared helpers `lib/approval-ui.ts` + `lib/desktop.ts`,
`desktop-view.tsx` uses the shared start command.

Hydration fix (`8e5a20d`, web-only — no shared `apps/api` files):
`data-hydrated` readiness attribute, hydration-independent theme toggle
via the no-flash script's delegated `[data-theme-toggle]` handler +
`aion:theme-changed` sync, sequence-checked health/SSE reconciliation in
the approval queue, `e2e/helpers.ts` (`gotoReady`/`reloadReady`,
`AION_E2E_CPU_THROTTLE`), and `text-red-600` → `text-danger-text` token
migration fixing a latent dark-mode contrast failure.
