# Concepts

The vocabulary, identity model, workflow, and shared store behind hive.

## Vocabulary

| Term | Meaning |
|---|---|
| lead | The session you talk to. Plans, spawns workers, dispatches todos. `hive` starts one. |
| worker | A Claude or Codex session the lead spawns into a tmux pane, locked to the project. |
| actor | Who a write is attributed to: `user:<name>` for humans, `agent:<id>` for workers. |
| pad | A named shared document in the store. |
| runbook | The profile's standing instructions, or a runbook pad in a project without a profile. See [runbook and board](projects.md#runbook-and-board-hive-init). |
| board | The pad holding today's live state; archived and rewritten each day. |
| lane | One independent stream of work: typically one worker plus one or more todos. |
| queen | The one lead per data dir that reads every registered project and writes into another only through its lead. See [the queen guide](queen.md). |
| portfolio | `hive portfolio`: one row per project, sorted into waiting on you, stuck, moving and quiet. |
| needs-human | A tag on an unarchived todo with status `open` or `in_progress` that puts its project in the portfolio's waiting-on-you lane. |

## Why not subagents?

Claude Code's built-in subagents are great for fan-out within one conversation, and hive workers can still use them. Hive covers what subagents can't:

- Subagents are invisible while they run and report only at the end. Hive workers are live terminals you read mid-task and type into.
- Subagent results vanish with the conversation. Pads and todos outlive every session, so tomorrow's lead picks up where today's stopped.
- Subagents die with their parent. Hive workers keep running when the lead detaches, restarts, or crashes.
- Subagents serve one session. The hive store is shared: several sessions, several terminals, even several humans coordinate through the same pads and todos.

## Identity

Every write records who made it. Set identity through environment variables when starting a worker session:

```bash
HIVE_AGENT_ID=worker-1 HIVE_AGENT_NAME="API worker" claude
```

Without `HIVE_AGENT_ID`, you are `user:<username>`. Ask `whoami` inside a session to check.

## The workflow

Ask any session for `help(topic="workflow")`. Short version: the lead interviews you, writes the plan to a pad, splits it into todos with blockers, and workers pull unblocked todos, comment their handoffs, and complete them. Completing a todo reports which todos it unblocked.

A standing watch reports your crew as workers finish or go away. It skips workers you close yourself, including finish notices held before the close. Workers that end on their own or that another actor closes are still reported.

## Project scope

State is scoped to a project (a directory). The scope resolves in this order: an explicit `project_id` argument, the session's `project_select` choice, then auto-detection from the working directory. A working directory that matches no registered project becomes a new project automatically; sessions never silently attach to an unrelated one. Use `project_select` or `project_id` to reach another project's state on purpose.

The queen is the one exception to project scoping: it may read any registered project and write into one only through that project's lead. See [what it can read and write](queen.md#what-it-can-read-and-write).

Git worktrees and subdirectories resolve to the primary checkout's project, so a worker in a worktree shares the main repo's pads and todos. To treat a worktree as its own project instead, register its path explicitly with `project_add`.

## The shared store

Four primitives hold all coordination state. Each is project-scoped, lives in SQLite, and is visible to every session the moment it changes. Sessions die; the store lives.

**Pads** are named shared documents: the plan, research findings, a runbook pad in a project without a profile, and the daily board. A pad is the right home for anything a future session should be able to read without you re-explaining it. Every read returns a `revision`, and overwrites require `expected_revision`, so two sessions can never silently clobber each other; the loser gets a conflict and re-reads. Prefer `pad_append` and `pad_edit` for small changes so revisions stay cheap. Names are unique per project, and archiving retires a pad while keeping it readable by id, which gives you clean day-to-day rotation of pads like the board. See [runbook and board](projects.md#runbook-and-board-hive-init).

**Todos** are the work queue. Each one carries a body (objective, owned files, acceptance criteria), a priority, tags, and a comment thread. Blockers link todos into a dependency graph: blocked work stays out of the dispatch filter until its blockers complete, cycles are rejected outright, and completing a todo reports exactly which todos it freed. Comments double as the handoff trail between workers and sessions: changed files, tests run, decisions made, remaining risk.

**KV** is a small shared JSON scratch space for values other sessions should discover on their own: a dev server port, a feature flag, a shared setting. Values can carry a TTL and expire without cleanup.

**Leases** are soft claims on state more than one session can change, such as a shared checkout, a dev database or a port, keyed by convention (`db:dev`). A lease does not lock anything; it tells other sessions "someone is using this, pick something else." It cannot prevent a merge conflict between two branches. Leases expire on their own TTL, so a crashed worker never wedges the team, and re-acquiring your own lease extends it, which doubles as a heartbeat for long work. A worker's leases are also released when hive stops its pane, parks it or confirms it dead. With `wait: true`, `lease_acquire` queues behind a held key instead of failing and sends you one wake when the lease is granted; see [the tool table](tools.md).
