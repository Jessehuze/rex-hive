# Architecture

Eight diagrams for a reader who has to reason about a change, not perform a task. `README.md` and `docs/install.md` cover install, and `docs/daily-driver.md` covers daily use. `CLAUDE.md` states the invariants that must never break. `.claude/rules/*.md` explains why one specific guard exists, and fires automatically when you open the file it guards. None of the three gives you the shape of the whole system before you decide where a change belongs, and that gap is what this document fills.

This document is not setup instructions, not the invariant list, and not per-guard reasoning. It links to a rule rather than restating it: the rule is the authority, and a second copy of its reasoning is a second copy that can drift. Where the `hive-internals` skill holds the evidence behind a rule, this document links to that reference too rather than restating its measurement. Read a rule or a reference when you need the why; read this when you need the shape.

Every mechanical claim here cites `file:line`. A diagram is a claim that reads as settled, so an unverified one is worse than no diagram: each diagram below was checked against the current source, not against a rule's description of it, and two places where a live description had drifted from the code are called out inline. Some claims describe an observed behavior rather than an invariant enforced in code; those state the date and Claude Code build they were measured against, because that kind of claim is only as current as its last measurement.

## 1. Process topology

The thing newcomers get wrong first: hive has no daemon. Every Claude Code session runs its own `hive` MCP server (`McpServer`/`StdioServerTransport`, `src/index.ts:2-11`) as a plain child process talking JSON-RPC over stdio, and every one of those processes, plus the `hive` CLI, opens the same WAL-mode SQLite file directly (`new Database`, `src/db.ts:18`; `src/cli.ts:65` imports `db`, `dataDir`, and `migrate` from that same module, a different door onto the same store). The CLI makes one npm registry request only for `hive --version --check`, `hive upgrade`, or an interactive doctor refresh; the MCP server, hooks, and scheduler never do, and `HIVE_NO_UPDATE_CHECK=1` disables it. Coordination beyond the database goes through one shared tmux server: one session per store, one window per project inside it (`.claude/rules/tmux-and-panes.md`).

`usageLimit.ts` owns local limit evidence, episode deadlines, admission checks and Codex continuation (`observeUsageLimit`, `src/usageLimit.ts:273`; `limitedHarness`, `src/usageLimit.ts:322`; `continueLimitedCodexWorkers`, `src/usageLimit.ts:338`). It reads only the agent's own validated transcript or rollout and, for Codex, the currently owned pane. `StopFailure` records Claude evidence without changing `agents.agent_state` or `lead_turn_state` (`observeClaudeStopFailure`, `src/usageLimit.ts:247`; `hookEntry`, `src/hooks.ts:21`). Episodes live in `agent_usage_limits` (`src/db.ts:661`), separate from `agent_state` and its append-only event log. The scheduler checks the shared episode before wake claims, socket retries and pane writes (`usageLimitHeld`, `src/scheduler.ts:1026`); the tool layer uses the same owner for spawn and resume refusal (`refuseLimitedHarness`, `src/agentResume.ts:41`). Submitted messages remain in `agent_messages` through `sendUsageHeldMessage` (`src/leadMessageDelivery.ts:324`).

`tick()` attempts `continueLimitedCodexWorkers` (`src/scheduler.ts:919`; `src/usageLimit.ts:338`) before draining wakes and messages. It requires a known reset, an assigned Codex worker, its own live pane still showing the limit, no dialog or pending input, and a pane lease; a compare-and-set claim prevents another server from typing a second `continue` for that episode. The six-hour unknown-reset cap is a bounded release, not evidence that the harness recovered (`UNKNOWN_RESET_MS`, `src/usageLimit.ts:13`).



```mermaid
flowchart TB
    subgraph S1["Claude Code session 1"]
      P1["node dist/index.js (MCP server, stdio)"]
    end
    subgraph S2["Claude Code session 2"]
      P2["node dist/index.js (MCP server, stdio)"]
    end
    subgraph SN["hive CLI (human or script, not a Claude Code session)"]
      P3["node dist/cli.js"]
    end
    P1 --> DB[("~/.hive/hive.db, one WAL SQLite file")]
    P2 --> DB
    P3 --> DB
    P1 --> TMUX["one tmux server (default socket)"]
    P2 --> TMUX
    P3 --> TMUX
    TMUX --- W1["window: project A"]
    TMUX --- W2["window: project B"]
```

## 2. Module layering

An arrow means "imports" in this diagram. The source is not one stack: `db`, `context`, tmux, and other leaves support both the CLI and MCP paths, while shared resource owners sit below the two entry surfaces. The CLI imports `getTodoDetail` (`src/cli.ts:284`) and `createPad` (`src/cli.ts:290`); it also imports `listQuestions` (`src/cli.ts:295`) and the active-wake predicate (`ACTIVE_TIMER_WHERE`, `src/cli.ts:102`). The MCP entry imports registrations such as `registerAgents` (`src/index.ts:6`), and those registration modules use the same resource owners. Only `src/index.ts` imports tool registration modules from outside `src/tools/`, enforced by `test/import-graph.test.mjs`. The same test fails when any other `src/` file passes the literal `"tmux"` to `execFileSync`, `execFile`, `spawnSync` or `spawn`, so the CLI attaches and reads the tmux version through `attachTmux` and `tmuxVersion` (`src/tmux.ts:1841,1845`).

`findAgent` (`src/agentRecords.ts:82`), `resolveWakeDelivery` (`src/wakeTarget.ts:28`), `createPad` (`src/pads.ts:96`), and `listTodoSummaries` (`src/todos.ts:94`) are shared operations, not MCP request or response shapes. Their modules import only the store, identity, pane, harness, and query helpers each operation needs. Tool registration keeps schemas, argument validation, receipts, and registration. The CLI calls the owners directly.

`resumeWorker` (`src/agentResume.ts:169`) owns resume preparation and launch for both `agent_resume` and `hive crew-restore`. The tool wrapper resolves a row by name or id and keeps its existing terminal-attach side effect; the CLI uses the same helper sequentially and prints per-row outcomes. Recovery-only resumes add `recovery_state = 'pending'` to the atomic closed-to-running claim (`resumeFlipSql`, `src/spawn.ts:464`), so the candidate query is not the concurrency guard.

`questions` is another shared resource module. Dashboard imports `listQuestions` (`src/dashboard.ts:2`) alongside `ACTIVE_TIMER_WHERE` (`src/dashboard.ts:3`). `wakeSql.ts` owns that predicate (`ACTIVE_TIMER_WHERE`, `src/wakeSql.ts:12`); the scheduler imports it directly (`src/scheduler.ts:3`) and re-exports it for existing consumers. The CLI, kickoff, crew, tools, portfolio, and dashboard also import the leaf directly. `src/db.ts` remains the shared store door for both CLI and MCP, and `context.ts` still owns project scope and actor identity. The full source graph has no import cycles, including type-only and dynamic edges, as checked by `test/import-graph.test.mjs`.

`leaseStore.ts` owns generic lease SQL, the shared wake-pane claim, and the FIFO waiter queue. Release, timeout, expiry grant and ordinary wake insertion share its SQLite transaction; the scheduler calls `maintainLeaseWaiters` after the janitor (`src/leaseStore.ts:190`; `src/scheduler.ts:907`). The lease tool resolves a safe delivery target before enqueue, while the store rechecks the running row at grant time. Grant wakes use the existing wake delivery and pane claim path, so normal holds still apply. The pane claim keeps its legacy key, 6-second TTL and expiry-token release (`tryAcquirePaneLease`, `src/leaseStore.ts:277`; `releasePaneLease`, `src/leaseStore.ts:293`). A worker's leases and queued waits are released in the same transaction that closes or parks its row, or marks it lost (`releaseWorkerLeases`, `src/leaseStore.ts:247`; `closeAgentRowWithLeases`, `src/spawn.ts:718`; `parkAgentRowWithLeases`, `src/spawn.ts:604`; `markWorkerLost`, `src/workerRecovery.ts:19`). `agent_close` with `row_only` cancels the waits and keeps the leases (`cancelWorkerLeaseWaits`, `src/leaseStore.ts:202`). `agent_park` takes the outermost write transaction before it kills the pane, so a concurrent janitor cannot close the worker between the kill and the park write. `claudeWake.ts` owns the socket envelope and transport (`socketSenderAddress`, `src/claudeWake.ts:26`; `promptMarkerEvidenceSql`, `src/claudeWake.ts:46`; `socketGraceDue`, `src/claudeWake.ts:70`; `postClaudeWake`, `src/claudeWake.ts:95`). `wakeSql.ts` owns the delivery-method values and SQL predicates that classify socket and fallback firings. Wake and message callers share that transport while keeping their own state transitions and fallback policies.

```mermaid
flowchart TB
    index["src/index.ts (MCP entry)"] --> registrations["src/tools/*.ts (schemas and registration)"]
    cli["src/cli.ts"] --> owners["shared resource owners"]
    cli --> agentResume["src/agentResume.ts"]
    agents["src/tools/agents.ts"] --> agentResume
    agentResume --> spawn["src/spawn.ts"]
    agentResume --> usageLimit["src/usageLimit.ts"]
    registrations --> owners
    cli --> questions["src/questions.ts"]
    dashboard["src/dashboard.ts"] --> questions
    dashboard --> wakeSql["src/wakeSql.ts"]
    cli --> wakeSql
    scheduler["src/scheduler.ts"] --> wakeSql
    leaseTool["src/tools/leases.ts"] --> leaseStore["src/leaseStore.ts"]
    scheduler --> leaseStore
    scheduler --> usageLimit["src/usageLimit.ts"]
    agents["src/tools/agents.ts"] --> usageLimit
    messageDelivery["src/leadMessageDelivery.ts"] --> usageLimit
    hook["src/hook.ts"] --> usageLimit
    usageLimit --> transcript["src/transcript.ts"]
    usageLimit --> codexHome["src/codexHome.ts"]
    usageLimit --> leaseStore
    scheduler --> claudeWake["src/claudeWake.ts"]
    messageDelivery["src/leadMessageDelivery.ts"] --> leaseStore
    messageDelivery --> claudeWake
    leadState["src/leadState.ts"] --> claudeWake
    leadMessage["src/leadMessage.ts"] --> claudeWake
    crew["src/crew.ts"] --> wakeSql
    portfolio["src/portfolio.ts"] --> wakeSql
    owners --> db["src/db.ts"]
    owners --> context["src/context.ts"]
    owners --> leaves["tmux, harnesses, result, slug, todoScope"]
    abi["src/abi.ts"] --> db
    dataDir["src/dataDir.ts"] --> db
```

## 3. Spawn sequence

`agent_spawn` resolves the target project and refuses a `cwd` whose own project (`cwdProject`) is different from and already registered before the one being spawned into (`resolveProject`, `src/tools/agents.ts:693-710`). `launchAgent` (`src/spawn.ts:339-419`) then does something specific on purpose: it `INSERT`s the `agents` row (`:359-376`) and mints `agentId` from the insert's row id (`:386`) *before* a pane exists. The row exists first because the worker's brief needs `agentId` and `actorId` to write itself (`buildCommand`'s closure, `src/tools/agents.ts:802-810`, calling `writeAgentBrief`/`workerBrief`), and that brief path has to be ready before the pane that will read it is created. The brief reaches the worker's system prompt through `--append-system-prompt-file` (`src/harnesses.ts:188`, the claude harness's own `briefDelivery`), not through anything typed into the pane. `placeAgentPane` creates the pane only after that, claiming the shared tmux window internally via `withWindowClaim` (`src/spawn.ts:276`), and `recordPane` stores its target and socket (`:415`). Back in the tool handler, `pollPaneReadiness` polls for the worker's prompt box - or its process having already exited - before the receipt returns (`src/tools/agents.ts:836`; `src/tmux.ts:1678`).

`agent_fork` reuses `launchAgent` for a new row and pane. It stores source lineage and the first-assignment latch in that row's insert. Claude receives a fresh session id with `--resume <source> --fork-session` and can use another same-project cwd. Codex gets a fresh `CODEX_HOME`, seeded from the source's completed rollout, and starts with `-C <source cwd> fork <source>`. Codex forks must stay in the source directory; use `agent_spawn` in another directory and pass it a handoff pad. Hive binds the Codex session only after its new `session_meta` names the captured source session. A source-session hook is rejected before it can bind identity, clear the latch, write worker state, or fire a context checkpoint (`agent_fork`, `src/tools/agents.ts:972`; `seedCodexFork` and `findCodexFork`, `src/codexHome.ts:125,179`; `acceptsForkHook`, `src/hook.ts:83`).

Nothing is typed into a spawned worker's pane to brief it, so the receipt field is `ready`. The `agent_spawn` tool description says the worker is `briefed automatically` (`src/tools/agents.ts:620`), and `src/help.ts:98` says it `briefs itself`.

```mermaid
sequenceDiagram
    participant Lead
    participant Tool as agent_spawn handler
    participant Spawn as launchAgent
    participant DB as agents table
    participant Tmux as tmux.ts
    Lead->>Tool: agent_spawn(name?, cwd?, ...)
    Tool->>Tool: resolveProject / cross-project cwd refusal
    Tool->>Spawn: launchAgent(spec)
    Spawn->>DB: INSERT INTO agents (...) -- mints agentId, precedes the pane
    Spawn->>Spawn: writeAgentBrief -> --append-system-prompt-file
    Spawn->>Tmux: withWindowClaim(placeAgentPane)
    Spawn->>DB: recordPane (tmux_target, tmux_socket, pane_pid)
    Tool->>Tmux: waitForPaneInput(target, 45000ms)
    Tool-->>Lead: receipt {ready, brief_path} -- nothing typed into the pane
```

## 4. Wake lifecycle

The transition people get wrong is the one with no arrow drawn on the obvious version of this diagram: a held wake does not always return to scheduled. `deliverable()` (`src/scheduler.ts:2380-2480`) holds a timer for several reasons, drawn from the `HELD_REASON_*` constants (`src/wakeSql.ts:98-198`, starting at `HELD_REASON_MODAL_CHOICE`): a modal choice, unsubmitted human text in the input box, a Claude lead's input box missing during the 60 seconds after its pane is recorded, the lead's own pane gone, a pane id that was reissued, a row whose pane ownership cannot be verified (no recorded pane pid, or the row records a different pane than the wake), a closed lead row waiting for `hive lead` to re-point it, a pane that could not be read at all (transient, so it retries on the next tick), a pane whose harness hive cannot classify (nothing hive does on its own lifts this one - only replacing that pane with one hive starts itself), a harness at its usage limit (`HELD_REASON_USAGE_LIMIT`, `src/wakeSql.ts:198`; released by the recorded reset plus 60 seconds, or six hours after first observation when no reset is known), and `HELD_REASON_CONVERSATION` (`src/wakeSql.ts:189-190`) for a lead-bound wake landing while a human recently talked to that lead. `holdTimer` re-stamps `held_at` on every tick the condition still applies (`src/scheduler.ts:1012-1014`). If the target pane is confirmed dead outright, and it is not the lead's pane, and it was not already held for a reissue or unverifiable ownership, `cancelTimer` cancels the timer rather than holding it (`src/scheduler.ts:580`); a wake ALREADY held for either identity reason and then found dead stays held under its `_THEN_DEAD` reason rather than cancelling. A wake whose worker row is closed is cancelled with `HELD_REASON_ACTOR_CLOSED` (`src/wakeSql.ts:144-148`) and is never typed, and a wake whose row stops owning the pane between the claim and the Enter records `delivery stopped after claim` rather than being re-armed. Any other error after a one-shot wake is claimed or pasted leaves the same lost-after-claim record. The scheduler runs each tick step and each timer on its own, so a failure in one is logged to stderr as `[scheduler] <step> failed` and costs only that step or timer. `wake_cancel` can also cancel a wake directly from either `Scheduled` or `Held`. `cmdLead` stamps nullable `pane_started_at` on the agent row when it records a new pane (`src/cli.ts:1006`). `leadBootSessionIsFresh` checks that timestamp against the current pane pid (`src/scheduler.ts:1053`). If input-box capture fails during the 60-second window, `observation.captured` skips that tick (`src/scheduler.ts:2430`); outside it, hive treats the failed capture as an absent box and preserves delivery.

A clock wake (`wake_set` with `at`) stores its `HH:MM`, the creating server's IANA zone and an optional daily repeat on the wakes row. Each repeating firing computes its next due time from that rule rather than adding a fixed interval, which is what keeps a daily wake at the same local minute across a DST change (`nextClockDue`, `src/wakeClock.ts:38`; claim path at `src/scheduler.ts:2556`). A stored rule that no longer validates holds the wake under `HELD_REASON_INVALID_CLOCK` (`clockRuleValid`, `src/scheduler.ts:2556`; `src/wakeSql.ts:208`).

The worker finish predicate lives in `finishedIdle` and `finishedIdleSql` (`src/firstPrompt.ts:9-14`). It answers only whether a worker's stored state is a completed idle turn after the resume latch clears; callers still decide liveness, watch membership, freshness, and ownership.

Separately, a hold for a modal choice or unsubmitted input can tell the wake's owner about it, but only when the owner is a different actor from the wake's delivery target and has a live pane of its own (`ownerPaneToTell`, `src/scheduler.ts:1210`). `noteModalHold` and `noteUnsubmittedInputHold` both insert a notice parent-linked to the wake it is about (`insertNotice(..., timer.id)`, `src/scheduler.ts:1307` and `src/scheduler.ts:1356`), so cancelling that wake cascades to cancel a notice that would otherwise go on saying something about a wake that no longer exists. Neither can ever be AGED OUT by `NOTICE_MAX_AGE`, though, and that is deliberate: `noticeDisposition` (`src/scheduler.ts:2238`) only ages a FINISH-shaped notice - one holding a claim in `wake_idle_notices` - and a notice about a wake's own hold has no such claim, so the cascade and the age-out are independent consequences of the same parent link rather than a package deal. That independence is the point: a worker stuck on a dialog for an hour is more likely still stuck, not less, so ageing that notice out the way a finish ages out would be exactly backwards. The same function orphans a notice about a wake once that wake reaches ANY terminal state, not only cancellation: a one-shot parent that FIRED for good has nothing left to report either, though a repeating parent's `fired_at` is set on every cycle and is never terminal on its own. The standing `wake_when_idle` watch's own coalesced notice DOES claim `wake_idle_notices` rows and gets its `created_at` refreshed by `updateNoticeInPlace` each time the watch re-fires (`pendingNoticeFor`/`updateNoticeInPlace`, called from `claimStandingBatch` (`src/scheduler.ts:1990`) and `updateNoticeInPlace` (`src/scheduler.ts:1258`)), which is what actually ages out past one hour (`NOTICE_MAX_AGE`, `src/scheduler.ts:1526`) once the watch goes quiet. Ageing one out does not destroy the finish silently: the cancel and a short replacement notice naming the workers it covered are one transaction (`ageOutNotice`, `src/scheduler.ts:2329`), and the replacement carries no parent, so it cannot age out in its turn. A hold for a dead or reissued pane produces no notice at all; only the two reasons above reach `ownerPaneToTell`. The conversation hold (above) files no notice of its own, by design: splitting the hold reason into reported and unreported variants only holds if every writer of that value is gated by the same predicate, and the fallback path was not.

Once a wake clears its hold, `claimOneShot` is an atomic conditional `UPDATE` (`src/scheduler.ts:2672`) so two scheduler ticks can never both claim the same delivery. `deliver()` then pastes the body and sends Enter; the wakes row records `typed_busy` when the pane was busy at type time (`src/scheduler.ts:3158`). Confirmation is not something hive's SQL enforces, and this claim is only as current as its last measurement: on Claude Code 2.1.237 (2026-08-20), delivery into a busy pane was absorbed into the pane's running turn, produced no fresh `UserPromptSubmit`, and never confirmed. An earlier trial on Claude Code 2.1.231 observed the same kind of enqueue instead draining as a fresh turn that did confirm. Nobody has evidence for why the two disagree: a real behavior change, a timing shift, and a difference in how the two measurements were run are all still open. Method, trial counts, and why the 2.1.237 negative is bounded rather than settled: `.claude/skills/hive-internals/references/tmux-and-panes.md`.

With quiet messaging on (the default; `quiet_messaging: false` in `docs/projects.md` turns it off), the last hop of a wake to a live Claude lead changes and nothing before it does: the same holds apply, the same claim fires it, and the same rendered text is sent. `socketRoute` (`src/scheduler.ts:3073`) admits only a row-owned lead whose `SessionStart` hook registered its socket from the current pane pid (`registerLeadMessagingSocket`, `src/hook.ts:251`). `postClaudeWake` (`src/claudeWake.ts:95`) writes one JSON line in a named-sender envelope, and the row records `delivery_method = 'socket'` and `socket_attempt_at`, never `typed_at`. `checkConfirmations` (`src/scheduler.ts:838`) confirms it from the prompt hook exactly as it does a typed wake, measured from `socket_attempt_at`. Every tick, `retryUnconfirmedSocketWakes` (`src/scheduler.ts:3338`) selects socket wakes still unconfirmed; `socketGraceDue` (`src/claudeWake.ts:70`) makes one due 60 seconds after the lead's first `stop` following the post, or after the post when no turn was running; and `fallbackClaimed` (`src/scheduler.ts:3322`) re-runs `deliverable()` under `withPaneClaim` (`src/scheduler.ts:2487`), wins a conditional `UPDATE`, and types the same firing once, marked `re-delivered`, recording `pty-after-socket-timeout`. A failed socket write takes that path at once. A repeating wake takes the same route on every firing, and its row describes only the current firing. The repeat claim in `fireDelayClaimed` (`src/scheduler.ts:2543`) clears the previous firing's delivery columns in the same conditional `UPDATE` that advances `fire_count`. The post is marked `[hive wake #N firing #F]`, the row records `socket-repeating`, and every later write for that firing is keyed on the wake id and `fire_count`. `repeatingEvidenceSql` (`src/scheduler.ts:3067`) confirms only that exact marker, at the start of the typed prompt or of hive's own envelope body. `claimRepeatingFallback` (`src/scheduler.ts:3122`) allows at most one fallback per firing and also requires `socket_attempt_at >= fired_at`, so an attempt left behind by an older server's claim is never retried. While a firing is posted and unsettled, or its fallback is claimed but not typed, `repeatingFiringPending` (`src/scheduler.ts:3045`) uses the shared SQL fragment (`repeatingFiringPendingWhere`, `src/wakeSql.ts:56`) to hold the next claim; once it settles, one overdue firing goes out and the next is scheduled from then. An older hive server sharing the store does none of this: it types repeating wakes, ignores the wait, and its claim makes new code drop the earlier firing's pending fallback. Workers and Codex leads stay on the typed path.

`DELIVERED_BY` (`src/version.ts:120`) captures the server pid and existing build label once when the version module loads. `deliveredByForFiring` (`src/scheduler.ts:217`) adds the current `fire_count` to identities for repeating wakes. Every update that sets `delivery_method` also writes that identity to `delivered_by`; a repeating claim clears it with the other columns for the previous firing. `deliveryState` (`src/tools/wakes.ts:83`) exposes the identity through `wake_get` and `wake_list`, so a fallback typed by a second server replaces the earlier socket attempt identity. When `wake_get` finds that the stored firing number differs from `fire_count`, it says the current firing was claimed by an older build; that build types it into the pane and does not record `delivered_by`. A row with a delivery method and no identity predates this field, and `wake_get` says so explicitly. Every notice hive files (finish, held-wake, blocked-worker, stall, aged-out, dead-process, changed-build and handoff-wait notices) records `minted_by`, the `DELIVERED_BY` identity of the server that first filed it, because another server can deliver it (`insertNotice`, `src/scheduler.ts:1230`; `recordHandoffWait`, `src/leadHandoff.ts:379`); an in-place update of a pending finish notice keeps that value; lease grant and lease timeout, question answer and handoff request wakes leave it null; `wake_list` returns it on `recently_delivered` entries.

A worker's submitted `agent_send` to that lead takes the same hop with a row of its own rather than a wake. `sendQuietLeadMessage` (`src/leadMessageDelivery.ts:352`) stores the message in `agent_messages`, posts it with `postClaudeWake`, and returns a pending receipt; a missing registration or a failed post goes straight to one guarded pane fallback. `retryQuietLeadMessages` (`src/leadMessageDelivery.ts:524`), called from `tick()` after the wake retry (`src/scheduler.ts:946`), confirms each row from the exact `[hive:worker NAME] [message #N,` marker in the lead's prompt, starts the same first-stop-plus-60-second clock, and types an unconfirmed message into the pane at most once, under the pane lease owned by `tryAcquirePaneLease` (`src/leaseStore.ts:277`) and `releasePaneLease` (`src/leaseStore.ts:293`), behind the same holds.

When the recipient owns an active standing project watch, `storedWorkerContextSuffix` (`src/leadMessage.ts:126`) appends the worker's current context after the existing inline or pointer render. It samples again on each render, so a PTY fallback may show a newer value than the socket attempt. `storedMessageCoversIdle` (`src/scheduler.ts:1913`) runs inside the immediate standing-claim transaction. It skips a separate idle notice only for a non-redirected watch owner, a complete managed message from that worker after its latest prompt, and one unambiguous idle Stop within 30 seconds. A Claude Stop must include a valid task list with no live background tasks. Codex never sends that field, so its missing list counts as empty; its bounded open-subagent latch still decides whether the worker reads idle. Pending, failed, typed rows without managed delivery status, and ambiguous event ordering leave the normal notice in place; the episode claim remains with `notice_wake_id` NULL when coverage succeeds.

```mermaid
stateDiagram-v2
    [*] --> Scheduled: wake_set / wake_when_idle
    Scheduled --> Claimed: deliverable() true, claimOneShot()
    Scheduled --> Held: deliverable() false, several hold reasons
    Scheduled --> Cancelled: pane confirmed dead, non-lead, not reissue-held
    Scheduled --> Cancelled: wake_cancel
    Held --> Held: still held, holdTimer() re-stamps, reissue-then-dead stays held
    Held --> Cancelled: pane confirmed dead, non-lead, not reissue-held
    Held --> Cancelled: wake_cancel
    Held --> Claimed: hold clears
    Claimed --> Typed: deliver() pastes plus Enter
    Typed --> Confirmed: later prompt row names this wake
    Typed --> UnconfirmedBusy: pane was busy at type time
```

## 5. Worker state

Two harnesses drive `agent_state` through `src/hook.ts`, and each supplies its own evidence. Claude Code fires Stop, UserPromptSubmit, Notification, and SessionEnd, mapped to the corresponding hive event labels. `stateHookSettings` defines those mappings (`src/hooks.ts:53`). A lead launched with quiet messaging on (the default) also fires `SessionStart` as `session_start`, which writes no state and only records the session's socket. Codex fires the same `stop`/`prompt` pair plus two more, `SubagentStart`/`SubagentStop` (`src/codexHome.ts`), and carries no `Notification` analog at all - `notify` is claude-only and proven unreachable for codex by construction, not merely unused (`test/codex-notify-unreachable.test.mjs`). A generated-home Codex worker is checked against its row's canonical transcript path before state, identity, last-seen, log or checkpoint effects. The predicate is `acceptsWorkerHook` (`src/hook.ts:60-78`). The accepted state and identity writes use an immediate `db.transaction` (`src/hook.ts:386`). An absent transcript path is accepted only for an already-bound matching session. Owned paths can replace the session id. `stateFor` (`src/hook.ts:285-307`) turns an event into a state: `prompt` is always `working`; `stop` is `idle` unless a subagent is still live, decided from whichever channel the payload actually carries rather than trying both (`waitingOnSubagents`, `:161-165`) - claude's own `background_tasks` field when the payload carries it at all, or codex's `SubagentStart`/`SubagentStop` log rows read back within a bounded window when it does not (`hasOpenSubagent`, `:177-197`; model, and why a crash, a second concurrent subagent, or log retention evicting the evidence cannot break it: `.claude/skills/hive-internals/references/worker-state.md`). `subagent_start`/`subagent_stop` are log-only and never force a state write, the same as `notify`'s `idle_prompt` case. `notify` becomes `waiting` via `stateForNotification` (`src/hook.ts:206-212`), except `idle_prompt`, which returns `null`. An event `stateFor` has no case for does nothing (`null`) rather than asserting a state it does not have - an earlier version returned `waiting` for anything unrecognized, indistinguishable from a real notify payload's own fallback. That does not skip the log: `record()` runs unconditionally with `state ?? UNCHANGED` (`src/hook.ts:137-150,462`), so a log-only or unmapped accepted event still appends a row to `agent_state_log`, with state `unchanged`. Rejected foreign-home Codex events append nothing. Each accepted state-hook invocation appends exactly one row, keyed by `HIVE_AGENT_ID` (`.claude/rules/worker-state.md`).

```mermaid
stateDiagram-v2
    [*] --> unknown
    unknown --> working: UserPromptSubmit ("prompt")
    working --> idle: Stop, no live subagent
    working --> working: Stop, subagent still open
    idle --> working: UserPromptSubmit
    working --> waiting: Notification, not idle_prompt (claude only)
    idle --> waiting: Notification, not idle_prompt (claude only)
    waiting --> working: UserPromptSubmit
    waiting --> idle: Stop, no live subagent
    working --> working: SubagentStart, SubagentStop (codex, log-only, no state write)
    note right of unknown
      every hook call appends one row to agent_state_log
    end note
```

### Resume and recovery

`hive crew-restore` recovers worker rows marked `pending` after a confirmed pane loss. Its dry run reads pane ownership and row blockers without marking a loss or launching a pane. Per-row output includes pending rows and every running, non-parked row, whether pane ownership is live, gone, unknown or reissued; historical, excluded and parked rows are omitted and counted in `not_considered` (also shown in the human totals line). An executing run marks a newly observed gone or reissued pane through `markWorkerLost` (`src/workerRecovery.ts:19`), then resumes that row through `resumeWorker` (`src/agentResume.ts:169`). Each resume uses the original actor, stored parent placement, session id, cwd, per-worker Codex home, model and extra launch arguments. It does not replay the previous assignment. A surviving watch still addresses the same row id; replay-only idle remains suppressed by the existing `resumed_at` first-prompt latch (`awaitingFirstPromptSql`, `src/firstPrompt.ts:5`).

### Worker context fill and checkpoints

`readContextFill` (`src/transcript.ts:112`) derives `{ used_tokens, window_tokens, used_percent }` from at most the final 256 KiB of the worker's transcript or rollout. Claude uses the latest usable assistant message's `input_tokens + cache_read_input_tokens + cache_creation_input_tokens`, counting a repeated message only once and excluding output. Codex uses the latest usable `token_count` event's `info.last_token_usage.input_tokens` and `info.model_context_window`. Its cached input count is already included; cumulative totals never describe the current window. Missing or unusable evidence produces `null`. Display percentages round to the nearest whole number and can differ from a harness TUI that adjusts its own denominator.

Claude's transcript does not supply its window size. `recordClaudeWindowSize` (`src/statusline.ts:35`) records `context_window.context_window_size` from the worker's statusline input in a per-actor file under the data directory. It replaces the file atomically only when the size changes. `statusLineEntry` (`src/statusline.ts:58`) runs under the same pinned interpreter as hive, using a matching stable Homebrew link when available, forwards the original stdin to the saved statusline command, and relays its stdout. The saved command follows local project, shared project, then user setting precedence. Only the denominator comes from this channel; statusline usage can lag a tool call, so the numerator still comes from the transcript.

`contextFillField` (`src/tools/agents.ts:557`) supplies both `agent_list` and `agent_status` through their shared summary. Claude's compatibility `context_tokens` field remains available even before a window is known, using `readContextTokens` (`src/transcript.ts:140`) when a fill object cannot provide it. `contextClause` (`src/scheduler.ts:1758`) adds the same derived percentage, or “context unavailable,” to delivery-time standing crew lines and one-shot watched-agent trailers. Stored author wake bodies do not change.

`ensureWorkerHooksFile` (`src/hooks.ts:65`) adds the statusline wrapper and disables cross-session peer messaging with `permissions.deny` for `SendMessage` and `ListAgents` plus `crossSessionInbound: "refuse"` to separate Claude worker settings; a Claude lead with quiet messaging enabled gets a per-project lead file from `ensureLeadHooksFile`, with `crossSessionInbound: "accept"` and a `SessionStart` hook. It registers `PostToolUse` only when the project configures `context_checkpoint_percent`. `ensureCodexHooksFile` (`src/codexHome.ts:443`) applies the same worker-only gate to each generated Codex home. Spawn and resume capture the project value; a running worker keeps its launch value. Common Claude settings and Codex lead homes omit this hook. With no configured threshold, no PostToolUse process starts. Read-only workers add file-tool deny rules and a filesystem sandbox to their Claude settings, with writes denied to the worker's cwd and its Git common directory and a private temp dir (`readOnlyTmpDir`, `src/hooks.ts:100`) set as `CLAUDE_CODE_TMPDIR` and removed on close. Every Codex home uses a Hive-only MCP approval override; read-only workers use `--sandbox read-only` by default. With `writable_paths`, Claude's sandbox settings also allow writes to those paths, and Codex selects the generated `hive-read-only` permission profile, which grants root read access and writes only to the canonical paths. The mode and paths are stored alongside launch arguments and decoded on resume; legacy launch arrays remain readable.

The `post_tool_use` branch (`src/hook.ts:311-336`) runs before the ordinary state-hook database import. Claude and disabled or invalid Codex checkpoints keep the no-store fast path. An enabled Codex checkpoint reads the worker row, applies the same home-ownership check and passes its already parsed payload to `runContextCheckpointHook` (`src/contextCheckpoint.ts:24-45`). `contextCheckpointAdditionalContext` (`src/contextCheckpoint.ts:6`) compares the unrounded token fraction against the configured percentage. An exclusive per-actor file creation records the upward crossing, so concurrent high observations have one winner. Later high calls stay silent; a low observation removes the marker and permits another crossing. The marker survives resume and never writes worker state or its log. A crossing returns `hookSpecificOutput.additionalContext` with only the measured percentage, window size, and configured threshold. It does not block the worker or prescribe an action. Invalid or missing input exits quietly.

### Lead auto-handoff

With a `lead_turn_budget` set and `auto_handoff` left at its default of true, a Claude lead past its turn budget is replaced by a fresh session in the same pane and on the same lead row, so its wakes, workers and standing watches carry over. The lead's own MCP server decides when (`driveLeadHandoff`, `src/leadHandoff.ts:508`), one request per (lead, pane pid, session) epoch. Each pass loosens what counts as a quiet moment (`passPolicy`, `src/leadHandoffState.ts:38`). A lead can also start the handoff itself with `hive lead-handoff` and no `--request`: that inserts a `requested` row with reason `manual`, needs no budget, and works with `auto_handoff: false` (`armManualHandoff`, `src/leadHandoff.ts:219`).

```mermaid
stateDiagram-v2
    [*] --> pending: warn budget reached
    [*] --> wind_down: stop budget reached
    pending --> wind_down: stop budget reached
    pending --> requested: quiet moment
    wind_down --> requested: next idle
    requested --> grace: hive lead-handoff accepts the pad
    grace --> postponed: human prompt or typed text
    postponed --> requested: next quiet moment, fresh pad
    grace --> respawning: grace passes quietly
    respawning --> started: bootstrap publishes the new pid
    respawning --> ambiguous: respawn-pane timed out
    started --> completed: successor's first completed turn
    pending --> failed: key off or session changed
```

Every server holds automated lead deliveries through one predicate (`readHandoffGate`, `src/leadHandoffState.ts:130`; `handoffHoldsWake`, `src/leadHandoffState.ts:139`), checked before a held notice can age out (`fireDelay`, `src/scheduler.ts:2505`) and before a message's pane fallback (`paneFallback`, `src/leadMessageDelivery.ts:212`). Respawn safety is separate from idleness: any live background task except an artifact live-update monitor, a Stop without evidence, or a prompt newer than the last Stop vetoes it. The exception requires a running monitor whose description names an HTTPS artifact URL on claude.ai and ends with a parenthesized reason. The request tells the lead to record each artifact URL in its handoff pad; the successor prompt also lists the watched artifacts from the predecessor snapshot and asks it to re-watch each one. Live subagents count through the Stop payload's `background_tasks`, because a lead's hooks receive no SubagentStart or SubagentStop (`backgroundVeto`, `src/leadHandoff.ts:107`). The store enforces the same hold for every build: trigger `fence_handoff_held_claim` (`src/db.ts:622`) makes any build's claim of a held lead's wake change no row, so a server built before the handoff feature cannot claim a wake for a held lead. `agent_messages` are not fenced, and a claim won before the hold starts still delivers. The hold lasts through `started` and ends only when the row completes at the successor's first completed turn, because the bootstrap publishes `started` before it execs Claude and a booting TUI swallows typed input; a successor that has not finished that turn 15 minutes after `started_at` is named in `blocked_reason`, and the trigger's 3600 s ceiling still ends the hold.

The lead writes the `hive-lead-handoff` pad and runs `hive lead-handoff` (`cmdLeadHandoff`, `src/leadHandoffCli.ts:78`), which hands the grace to one detached owner (`runHandoffGrace`, `src/leadHandoffCli.ts:225`). That owner respawns the pane into a bootstrap that publishes the new pid by CAS and then execs Claude (`runHandoffStart`, `src/leadHandoffCli.ts:324`), launched the way `hive lead` launches it (`appendClaudeLeadArgs`, `src/leadLaunch.ts:44`). Only an answered fork ENXIO retries, at most three attempts 200 ms apart; a timeout keeps the handoff ambiguous. The successor's SessionStart carries the pad in full (`handoffInjection`, `src/leadHandoff.ts:716`), and its first completed turn archives that exact revision (`completeHandoffOnStop`, `src/leadHandoff.ts:804`).

## 6. Identity and project scoping

A call with no explicit `project_id` resolves through `resolveHomeProject` (`src/context.ts:252-269`), which first returns an already-cached `selectedId` if one is set (`:253`): a `project_select` call or an earlier resolution in the same process beats both the pin and cwd. Failing that, it checks the pin before it checks the working directory: `agentProjectPin()` runs first (`:254`), and `detectFromCwd()` only runs if that returns `null` (`:259`).

The pin is implemented by `agentProjectPin` (`src/context.ts:218`). It only activates when `HIVE_AGENT_ID` is set and the guard `HIVE_PROJECT_LOCK !== "1"` is false. Its body looks up the caller's `agents` row and returns that row's `project_id`, gated by `projectPathGuard` comparing it against `HIVE_PROJECT_PATH` (`:198-216,249`). An explicit `project_id` argument goes through `assertAccessible` instead, which refuses any id other than the home project once `HIVE_PROJECT_LOCK` is set (`:82-90`). `agent_spawn`'s call to `resolveProject` applies the same lock to a `cwd` that resolves to a different, already-registered project than the one being spawned into (`src/tools/agents.ts:693-710`), with the specific refusal shaped by whether the caller is locked at all.

```mermaid
flowchart TD
    Start["MCP call needs project scope"] --> Cached{"selectedId already set?"}
    Cached -->|yes| UseCached["project = selectedId (beats pin and cwd)"]
    Cached -->|no| Pin["agentProjectPin(): HIVE_AGENT_ID + HIVE_PROJECT_LOCK==='1'"]
    Pin -->|found| UsePin["project = pinned id (beats cwd)"]
    Pin -->|no lock/no id| Cwd["detectFromCwd()"]
    Cwd -->|found| UseCwd["project = cwd-resolved"]
    Cwd -->|none| Create["addProject(cwd)"]
    Override["explicit project_id arg"] --> Locked{"HIVE_PROJECT_LOCK==='1' and id != home?"}
    Locked -->|yes| Refuse["throw: crossing refused"]
```

Why a worker's files and its store are separate questions, and the accepted residuals of that split, are in `.claude/rules/project-scoping.md`.

## 7. Store and server identity

`HIVE_DATA_DIR` resolves to a `storeDir()` (`src/dataDir.ts:10,48-55`, guarded against the default store for a non-product entry point), and `dataDirTag()` derives a short hash of that directory for anything that has to stay unique per store (`:96-97`). The tmux session name is one of those things: `hive-{tag}main`, one session per store rather than one per project (`.claude/rules/tmux-and-panes.md`). A tmux socket path is computed at spawn or resume time (`tmuxSocketPath`, `src/tmux.ts:307`) and stored per agent row (`agents.tmux_socket`). Every later liveness check compares that recorded socket against the current one (`foreignSocket`, `:587`); when they differ, hive is looking at a row it cannot see into, and the answer is `null`, never a guess (`rowLive`, `:591-593`).

```mermaid
flowchart TD
    A["HIVE_DATA_DIR (dataDir.ts)"] --> B["guardStoreDir()"]
    B --> C["dataDirTag()"]
    C --> D["sessionName(): hive-{tag}main"]
    F["tmuxSocketPath()"] --> H["stored per row: agents.tmux_socket"]
    H --> I{"foreignSocket: recorded != current socket?"}
    I -->|true| J["liveness probes return null, never guess"]
    I -->|false| K["probe the pane for real liveness"]
```

Why a socket path is a location and not a server identity, and why that is accepted rather than fixed, is in `.claude/rules/tmux-and-panes.md`.

## 8. Todo completion gate

The optional project `completion_gate` is read by `loadProjectYml` (`src/projectYml.ts:467`) and uses the existing command-trust descriptor (`completionGateTrust`, `src/todoCompletionGate.ts:20`). `hive lead` records approval through `ensureTrusted` (`src/cli.ts:457`); it does not run the gate. On either completion path, `throughCompletionGate` (`src/tools/todos.ts:56`) resolves the owning project, captures the row, and awaits `runTodoCompletionGate` (`src/todoCompletionGate.ts:80`) before opening the immediate write transaction. After exit 0 it reloads trust/config, then the transaction checks the persisted row snapshot before updating status. The await leaves the event loop and SQLite write transaction available while the child runs.

## Upgrades

`src/upgrade.ts` classifies the running package and describes executable steps. A checkout wins over npm detection; a global install must match the canonical package under `npm root -g`. `cmdUpgrade` in `src/cli.ts` owns parsing, output, and execution. It queries the registry without writing the update cache, then runs setup from the newly installed CLI under the current absolute interpreter. Checkouts print the recipe unless `--run` is present. `src/mcpConfig.ts` owns the path-aware Claude and Codex diagnostics shared by setup and doctor for registrations recognised as hive; renamed registrations pointing outside the current hive dist are not detected, and neither command rewrites another tool's configuration. The CLI opens SQLite at import time even for a preview, but upgrade skips migrations.
