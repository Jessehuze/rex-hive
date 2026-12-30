# Projects

Setting a project up, `hive.yml`, the store's automatic backups, and reaching pads and todos from the shell.

## Runbook and board (`hive init`)

`hive init` sets a project up. It writes a starter `hive.yml`, asks which profile the project should use (or takes `--profile <name>` / `--no-profile`), and seeds the `board` pad, the live picture of the work.

When you pass a path, `hive init` registers the git checkout containing that path, or the path itself when it is not in a checkout. It can register a new project below an existing registration and reports the ancestor so you know which registration is deepest.

A project **with** a profile reads its process from `hive runbook` and gets no runbook pad; a second copy in the store would only go stale. A project on `profile: none` gets the `runbook` pad instead, seeded with a starter template whose first-run section has the lead interview you (how work arrives, branch and PR rules, worktree setup, how workers verify, what needs explicit approval) and rewrite it to fit. Either way `hive runbook` prints the right one.

After that, opening the lead with "good morning, let's triage" is enough; every hive session is instructed to read the standing process before orchestrating. The server also exposes one prompt, which Claude Code surfaces as a slash command: `/mcp__hive__runbook` loads whatever this project's runbook says. hive registers nothing beyond that on purpose. A prompt reaches every user of every project, so a routine that belongs to one team's way of working belongs in that project's runbook or its profile, not in the server.

The board holds today's lanes, what's waiting on you, and what's next up. The runbook instructs the lead to update it the moment tasks change (todos created, re-scoped, blocked, completed; lanes started or finished), keep it small, and at day end `pad_archive` it and write a fresh one under the same name. Archiving frees the name and keeps history readable via `pad_list(include_archived=true)`.

## Project commands (hive.yml)

Project settings can inherit machine-wide defaults from `$HIVE_DATA_DIR/hive.yml`; see [global defaults](configuration.md#global-defaults) for precedence, null behavior, and the full merge rules.

Define a project's dev processes and lead in a `hive.yml` at the project root; `hive` starts them with the session:

```yaml
lead: claude --model opus     # optional command for the lead window
placement: split              # optional placement for workers and visible processes: split
                              # (panes, default) or window (tabs)
layout: main-vertical         # optional pane arrangement for split: tiled (default),
                              # main-vertical, main-horizontal, even-horizontal, even-vertical
terminal: tmux                # optional; tmux (default) or rex. Read when a lead starts;
                              # HIVE_TERMINAL beats it, and it beats the global value set by
                              # `hive setup --terminal`. Workers, processes and handoff
                              # successors keep their lead's terminal. A lead resolved to Rex
                              # refuses to start when rex is missing, its server is down, or the
                              # server is too old; see docs/tmux.md#rex.
workers: shown                # optional; shown (default) or hidden: how new workers start
retile: true                  # optional, Rex only; true (default) re-applies layout to the
                              # lead's tab after each split spawn, resume, fork, close, show or
                              # hide; false leaves blocks where they are. tmux ignores it.
agents: [claude, codex]       # optional allowed harness set for spawned crew; first entry is
                              # the default. Absent or empty means claude only, and agent_spawn
                              # REFUSES a harness or command outside this list. lead: above is a
                              # separate key and stays reachable regardless of this list.
lead_branches: [main, master] # branches where a session gets hive's kickoff
first_message: "..."         # a lead's first turn; absent or "" sends none
context_checkpoint_percent: null # unset means off; integer 1-100 to enable
completion_gate: [node, .hive/check-completion.mjs] # optional todo completion command
lead_turn_budget: {warn: 300, stop: 600} # optional thresholds; auto_handoff defaults true
dashboard: true               # optional; default false. Writes a generated, auto-refreshing
                              # HTML dashboard to .hive/dashboard.html on every tick (see [the dashboard guide](dashboard.md)):
                              # the board pad, open todos, running agents, pending wakes, and
                              # recent activity. Read-only, self-contained, opens from file://.
                              # `hive`/`hive lead` opens it in a browser once per ~8h of use
                              # (`hive lead --no-dashboard` skips this run's open).
lead_sidebar: true            # default true. A claude lead gets a crew pane (workers,
                              # todos, wakes) from `hive crew --json`. Restart the lead after
                              # changing it (see [the crew sidebar](crew.md)).
quiet_messaging: true         # default true. Wakes and workers' messages reach a claude lead
                              # as one "Message from @hive" row instead of typed text. Set
                              # false to keep them typed. Restart the lead after changing it
                              # (see [Quiet messaging](#quiet-messaging)).
vars:                         # substituted into the profile runbook
processes:
  npm:dev: npm run dev        # shorthand; auto-starts with the session
  typecheck:                  # expanded form
    command: npx tsc --watch --preserveWatchOutput
    dir: ./packages/api       # relative to the project root
    auto_start: false         # start manually with: hive start typecheck
    wait_for_port: 3000       # optional; a port from 1 through 65535, or true for any port
    visible: false            # optional; default true. true follows placement: above, the
                              # same as a worker (split beside the lead, or its own window).
                              # false tiles it as a pane in one shared `<project>/processes`
                              # window instead, so N background processes cost one tab.
    env:
      NODE_ENV: development
```

Commands run in panes or windows of the session (see [Background processes](#background-processes-visible-false)) and show up in `agent_list`, so the lead can read their output with `agent_output` - that works for a process exactly as it does for a worker, including a hidden one, so you can read a dev server's log without putting it on screen. Because the file is repo-controlled, each command runs only after you approve it once interactively; changing a command in any way requires re-approval, and `dir` cannot escape the project root. Unknown keys are ignored, so configs from similar tools parse after a copy.

### Worker context checkpoint

Set `context_checkpoint_percent` to an integer from 1 through 100 to notify workers when their context fill reaches that percentage. An absent key or `null` disables the hook. Invalid values are ignored with a warning. Hive sends a factual context reading once per upward crossing; it does not stop the worker or prescribe an action. A below-threshold observation after compaction allows another crossing.

The value is captured in the worker-only `HIVE_CONTEXT_CHECKPOINT_PERCENT` environment variable when a worker spawns or resumes. Editing `hive.yml` affects the next spawn or resume, not a running worker. This setting applies to Claude and Codex workers only. It has no `agent_spawn` argument and does not instrument the lead.

### Background processes (`visible: false`)

A visible process follows `placement:` exactly like a worker does: beside the lead under the default `split`, or its own tab under `placement: window`. Set `visible: false` instead and the process tiles as a pane in one shared `<project>/processes` window per project, so six background processes across two projects cost two tabs, not six.

Visibility is not part of what hive approves. Toggling `visible` never re-opens the trust prompt, because the command hive runs is unchanged; only its name, its command, its `dir` and its `env` are hashed.

Two commands move a running process between the two places:

```bash
hive show queue:work    # move its pane beside the lead
hive hide queue:work    # move it back into <project>/processes
```

Neither restarts anything. The pane keeps its process, its pid and its scrollback; only its window changes. While it is in the group its pane is titled `<project>/processes · <name>`, and beside the lead it is titled `<project>/<name>`, so a tmux status line that renders the pane title tells you which process you are looking at either way.

Where a process is showing is derived from tmux every time it is asked, never stored: tmux destroys a window when its last pane leaves, so the `<project>/processes` window comes and goes as you show and hide the last tile. `hive hide` recreates it when it is gone.

One case does not tile. If a `visible: false` process is the thing that opens the project's tmux session, it takes that session's first window, because a session's first window belongs to whoever created it. `hive start` says so and tells you the `hive hide` that moves it in.

`hive status` labels each running process `shown` or `hidden`, `hive doctor` reports one line counting them, and the dashboard gets a Processes card and section listing every process the project defines - running or not - with its state, where it is showing, and when it started.

On Rex (`terminal: rex`), `wait_for_port` makes `hive start` wait up to 60 seconds for that port to be listening, or for any port with `true`, before it reports: `web: started (ports 3000, 9229)`, or `web: started; port 3000 not listening after 60s`, which leaves the process running. `hive status` and the dashboard also list each running Rex process's listening TCP ports. On tmux, `hive start` prints `wait_for_port needs terminal: rex; ignoring` and does not wait. A lead's `auto_start` never waits on either terminal.

### Allowed harnesses (`agents:`)

Unlike `processes:`, which carries an arbitrary string hive executes, `agents:` needs no approval, and that is deliberate. Each `agents:` entry is checked against hive's own fixed table of known harnesses at parse time and dropped with a warning if it isn't one - the repo can only ever pick among names hive's code already recognizes, never smuggle in a command of its own. `agent_spawn`'s `harness` and `command` parameters are gated the same way: a command that resolves to a known harness (by basename) not in this list is refused; a command hive doesn't recognize as any harness at all was never part of this pool and is unaffected by it.

### Todo completion gate

Set `completion_gate` in the project `hive.yml` to a non-empty argv list. Hive runs that executable with literal arguments from the project root before an unfinished todo becomes completed through `todo_complete` or `todo_update(status="completed")`. Exit 0 lets the write continue. A nonzero exit, signal, timeout, spawn failure, untrusted command, invalid field, or stale todo/config refuses the entire write. The error includes the reason, exit status or signal when available, and up to 4096 bytes from each output stream. The command has a 30-second timeout and receives `HIVE_TODO_ID`, `HIVE_TODO_TITLE`, `HIVE_PROJECT_ID`, and `HIVE_ACTOR_ID` in its environment.

The gate may run more than once when completion requests overlap, so it must be side-effect-free or idempotent.

`hive lead` reviews the gate with the same interactive approval it uses for other project commands. Approval records trust for the current argv and does not run the gate. If approval is absent or the argv changes, completion refuses and tells you to run `hive` in a terminal in the project. There is no separate trust command. With the key absent or set to `null`, completions keep their existing behavior. A malformed `completion_gate` field in valid YAML refuses completion; a malformed whole project `hive.yml` follows the existing no-config behavior, so the gate does not run. The key is project-only and a global occurrence warns and is ignored.

### Recovering a worker after pane loss

When hive confirms that a running worker's recorded pane is gone or belongs to another process, it closes that worker's row, releases its leases and marks the crash for recovery. A process-stopping `agent_close` or `agent_park` also releases the worker's leases and is excluded from crash recovery. `agent_close({row_only: true})` retires the row without stopping the pane, so it leaves leases in place. Run `hive crew-restore [--dry-run] [--json]` to resume pending crash recoveries on their existing rows; `agent_resume(agent_id: <id>)` remains available for one closed worker. Both preserve the worker's session, working directory and launch options when those resources remain available. Per-row output covers pending recovery rows and every running, non-parked row, with pane ownership live, gone, unknown or reissued, plus each outcome and reason. Historical, deliberately closed and parked rows stay out of that list; JSON adds a numeric `not_considered` count, and the human totals line shows the same count. Crew restore never replays the previous assignment. Hive keeps a crashed Codex worker's home for seven days from the detected loss, then reaps it; a deliberate close releases the home immediately. Historical closed rows are not inferred to be crashes. Restart all hive servers after upgrading before relying on this retention, since an older server still reaps every closed, non-parked home.

### Process lifetime

A process never outlives the lead that owns the session unless you chose that. Four things stop one, and each names its own reason:

| What happened | Reason hive records |
|---|---|
| You ran `hive stop <name>` or `hive stop --all` | `hive stop` |
| You ended the lead's session cleanly: `/exit` or a logout for claude, `/quit` or Ctrl-C twice for codex | `lead session ended` |
| The lead's own process died: a crash, a signal, or you quit it | `lead pane exited` |
| A fresh `hive lead` found processes a previous lead had left running | `left running by a previous lead` |

Each harness gets its own allowlist of reasons that count as the session ending for good, because their vocabularies do not overlap. For claude, only `/exit` and a logout count, the two reasons Claude Code documents as the session being over. Everything else is treated as the lead still being there; `/clear` is the obvious one, since it ends the session and starts a new one in the same pane, so that lead still owns its processes. For codex, the only reason ever observed is the one both its quit command and Ctrl-C twice send; codex has no `/clear` equivalent. Being careful here costs nothing, since a lead whose pane really died is covered by the tmux hook instead, the `lead pane exited` row above.

If you exit a lead cleanly and then start it again in that pane by hand, its processes are already stopped and nothing brings them back: only `hive lead` starts them. Start them with `hive start <name>`, or restart the lead through `hive lead` and let it do it for you.

Workers are never stopped by any of this, deliberately. You often want to finish with a worker after the lead is closed, so closing a lead takes down its processes and leaves its crew alone.

A stop is graceful first: hive types C-c into the pane, waits two seconds for the process to exit, and kills the pane only if it is still there. The receipt says which one ended it, so `stopped` never covers for a process that is still holding its port:

```bash
hive stop npm:dev     # npm:dev: stopped (C-c)
hive stop queue:work  # queue:work: stopped (killed after 2s)
hive stop --all       # one line per running process
```

The two automatic paths cover different deaths, and you need both. The session-end hook covers a session that ends cleanly, and both harnesses have it: claude fires it through its own `SessionEnd` hook, codex through the same event on its own lead home. The tmux hook covers a process that dies without ending its session, for both harnesses alike.

One gap is worth knowing about. tmux fires nothing at all for a pane destroyed with `tmux kill-pane`, so a process survives that until something else stops it. The documented restart path, `scripts/restart-lead.sh`, kills the lead pane and then runs `hive lead`, and that `hive lead` is what stops the leftovers and starts them again. If you kill a lead pane by hand and do not restart it, clear its processes with `hive stop --all`.

A fresh `hive lead` reports what it found:

```
- npm:dev: stopped (C-c); left running by a previous lead
- npm:dev: started (hidden)
```

Re-running `hive lead` while the lead is alive adopts that pane and stops nothing, because those processes belong to the lead that is still running.

A process that dies on its own tells the lead so, once, as `[hive] process "<name>" exited on its own; its pane is gone. Restart it with: hive start "<name>"`. A process you stopped says nothing, and neither does a death when the lead has no live pane hive can classify, since nothing could deliver the notice. What tells the two apart is a short-lived marker hive writes before it touches the pane, so an interrupted stop is not reported as a crash either.

A stop that cannot finish says so rather than pretending. If the process survives both C-c and the kill, you get `<name>: still running: its pane survived C-c and kill-pane, so hive left the row open` and the process stays visible to `hive status` and to the next `hive stop`.

### Quiet messaging

By default, wakes to Claude Code leads use the lead's cross-session message socket. Claude Code draws each wake as one dim row, `Message from @hive: [hive wake #N] ...`, and you press ctrl+o to expand it. The lead still reads the whole body. Workers, Codex leads, and Claude leads started without the generated quiet-messaging hooks file receive typed wakes.

**Turn it off.** Set the key to `false` in your global `~/.hive/hive.yml` to use typed delivery everywhere, or in one project's `hive.yml` to disable it for that project:

```yaml
quiet_messaging: false
```

A project's value wins over the global one, so `quiet_messaging: false` in a project's `hive.yml` keeps that project on typed delivery while the global default is on elsewhere. A YAML `null` resets the value to the built-in default, `true`. If you set `HIVE_DATA_DIR`, the global file is `$HIVE_DATA_DIR/hive.yml`.

**Restart the lead after upgrading.** The setting takes effect when `hive lead` starts a new Claude Code session. That launch passes a generated settings file, `~/.hive/lead-<project id>-hooks.json`, which sets `crossSessionInbound: "accept"` and adds a `SessionStart` hook that records the session's socket. A lead that was already running keeps the settings it started with, so hive keeps typing its wakes and worker messages until you restart it. Close the lead session (`/exit`), then run `hive lead` again.

Without `crossSessionInbound: "accept"`, a lead running in bypass-permissions mode holds each incoming message behind an approval dialog. Restarting is what avoids that.

**Check that it works.** The next wake to the lead, a worker's finish notice for example, appears as one `Message from @hive` row instead of a pasted block. Then read the wake back with `wake_get(<wake id>)` or `wake_list`:

- `delivery_method: "socket"` means hive posted it to the socket. A repeating wake shows `"socket-repeating"` for its current firing.
- `confirmation: "confirmed"` means the lead's prompt hook saw it, so the lead read it.
- `delivery_method: "pty"` means hive typed it. That is expected for a wake to a worker, a Codex lead, a lead started without the generated quiet-messaging hooks, and a body containing `</cross-session-message>`.

**If a message does not arrive.** A socket write succeeding does not prove the lead read the message, so hive waits for the prompt hook. When the lead was busy, the clock starts at the end of the lead's first turn after the post, because a busy session reads the message only then. If there is still no confirmation 60 seconds after that turn end, or 60 seconds after the post when no turn was running, hive types the same wake into the pane once. It starts `[hive wake #N, re-delivered] If you already handled wake #N, ignore this.` and `wake_get` shows `delivery_method: "pty-after-socket-timeout"`. A socket that refuses the connection, or a write that does not finish within one second, gets the same re-delivery straight away. A timed-out write may still have reached the lead, so that case can duplicate. The worst case is that the lead sees one wake twice, and the second copy says so.

**Repeating wakes.** Each firing of a repeating wake goes to the socket on its own and is marked with its firing number: `[hive wake #N firing #F] ...`. `wake_get` and `wake_list` describe the current firing only, so `fire_count` is F and `delivery_method`, `socket_attempt_at` and `confirmation` belong to that firing. Only the prompt for that exact firing confirms it, so a late reply to an earlier firing never confirms a newer one. While a firing is unconfirmed and not yet re-delivered, the next firing waits, even past its interval. Once the current firing is confirmed or typed, one overdue firing goes out and the next is scheduled from then; missed intervals are not caught up. A re-delivered firing starts `[hive wake #N firing #F, re-delivered] If you already handled wake #N firing #F, ignore this.`, and each firing is re-delivered at most once. If the lead restarts before a re-delivery reaches the pane, that firing is dropped: `held_reason` says which firing was not delivered, and the next firing goes out on schedule. If a re-delivery was pasted but the hive server stopped before it finished, `wake_get` keeps showing `delivery_method: "pty-after-socket-timeout"` with no `typed_at`, and the wake waits until that firing is confirmed or a week passes. If it does not recover, cancel the wake and set a new one.

**Worker messages.** The same setting moves a worker's `agent_send` to its Claude lead onto the socket. The row reads `Message from @hive: [hive:worker api] [message #7, 42 chars] ...`. Every such message is now stored and gets an id, including a short one, so `agent_message_get(7)` returns its text and its delivery state: `delivery_status` is `socket-pending` until the lead's prompt confirms it, then `complete`. A message over 300 characters still arrives as the one-line pointer, never as the full report. The worker's receipt says `pending: true` and "do not resend". When no confirmation comes, hive types the message into the pane once, on the same clock as a wake, marked `[message #7, 42 chars, re-delivered] If you already handled message #7, ignore this.` A refused or timed-out socket, or a lead with no registered socket, gets that typed copy straight away. The typed copy waits for copy mode, a dialog or your half-typed input to clear, exactly like a wake, and is pasted at most once: `delivery_status: "failed"` means hive will not paste it again, and its `delivery_note` says why: either the lead pane the message was accepted for is gone or was replaced, and nothing was typed, or a paste was attempted and did not finish. Messages from one worker are typed in id order, but a socket message and a later typed one can arrive out of order, so read the ids. Messages are kept for 7 days, like every stored message. Messages from the lead to a worker stay typed.

**Restart older hive sessions.** Every session with hive loaded runs its own scheduler, and a session still running a hive version without per-firing socket delivery keeps its old behaviour. It types repeating wakes into the pane, does not wait for an unsettled firing, and its claim of the next firing makes the newer servers drop the earlier firing's pending re-delivery. It can also mark a repeating firing confirmed when that wake's own body quotes `[hive wake #N]`. After upgrading, restart every session with hive loaded, or reconnect hive with `/mcp`.

Set `quiet_messaging: false` in the global or project file, then restart the lead the same way. Until the restart, the scheduler stops using the socket at once, but the running session still accepts messages from other sessions.

With it on (the default), that lead accepts cross-session messages from every sender, not only from hive. Workers are unaffected: their generated settings keep refusing inbound messages.

## Harness usage limits

Hive observes limits from the worker's or lead's locally owned transcript or Codex rollout and the current pane. While the limit is active, due wakes stay unclaimed and submitted text stays in its existing message row. `agent_send` returns a pending receipt; do not submit it again. `keys` and `submit: false` remain deliberate manual recovery paths. `agent_spawn`, `agent_fork` and `agent_resume` refuse synchronously when a running worker or lead in this project is limited on the same harness, and report the retry time. They do not create a deferred request. A known reset releases after 60 seconds; missing or unparseable reset data is capped at six hours from first observation. Other pane checks such as ownership, dialogs, copy mode and unsubmitted input still apply after release.

For Codex, hive types `continue` once after a known reset only when the worker is assigned and its pane still shows the limit. Hive does not add a setting for this behavior. A new signal from the worker's own session starts a new episode. The detected Codex snapshot fields are inferred from open-source evidence and synthetic fixtures, not confirmed by a live subscription limit.

## Automatic backups

The store backs itself up automatically: a snapshot before any pending schema migration runs, and one an hour while any hive session is open, rate-limited so five concurrent sessions still produce one backup, not five. Snapshots are consistent `VACUUM INTO` copies, not file copies, which matters because hive runs in WAL mode: a plain copy of `hive.db` can silently miss everything sitting in the WAL since the last checkpoint. Each snapshot is built in a private staging directory and only renamed into place once complete, so a crash mid-backup never leaves a truncated snapshot that looks valid.

`hive backups` lists them with size and age. `hive restore <name>` overwrites the live store from one, prints exactly what it is about to replace, takes one more snapshot of the current store first, and refuses without an explicit `[y/N]` confirmation or `--yes`. It also refuses while any agent is recorded as running or a hive tmux session is still up, since replacing the database out from under an open connection is undefined behavior in SQLite; pass `--force` if you are certain nothing is using the store. Retention keeps the last 10 snapshots plus one per day for a week by default (`HIVE_BACKUP_KEEP_LAST`, `HIVE_BACKUP_KEEP_DAILY_DAYS`, both floored so a backup can never prune itself away), and `hive doctor` reports the count, total size, and whether the last attempt failed or the last success is more than `HIVE_BACKUP_STALE_DAYS` (default 7) old.

## Removing a project

A project that owns rows cannot be emptied through the tools: nothing deletes a todo or an agent row. Two commands remove one with everything it owns, always from a different project than the one being removed.

```bash
hive project rm 14            # by id, with a [y/N] prompt
hive project rm /path/to/old --yes
```

The argument is a registered project id or the exact registered path. A subdirectory of a registered project is refused, not resolved to its parent. The command prints the name, path and per-table row counts, takes a snapshot of the store first, then deletes the project and every row it owns in one transaction. It refuses the project your working directory belongs to, a project with a running row that owns a live pane or whose pane ownership cannot be verified, and any session locked with `HIVE_PROJECT_LOCK=1`. A running row whose pane is gone, or whose pane id now belongs to a different process, does not block removal and is deleted with the project. A live worker or command is stopped with `agent_close` first, and a live lead from its own terminal. A row hive cannot verify, such as a lead row with no recorded pane pid or one recorded on another tmux socket, is retired explicitly by a human or peer lead with `agent_close({agent_id: <id>, row_only: true})`; the refusal names each id.

From a session, `project_prune` does the same for one project when you pass both `project_id` and `confirm_name` set to the project's exact name. A wrong name removes nothing. The no-argument `project_prune` still sweeps only projects that own no rows, and there is no forced sweep. The queen can run both forms, and each removal writes one `queen_audit` row that stays after the project is gone.

A path matches only after symlinks are resolved, so a symlink to a registered path selects that project, and a subdirectory of one still matches nothing.

Undo it with `hive restore <name>`, where the name is the last part of the snapshot path the command printed. A restore replaces the whole store, so every other project's writes since that snapshot are lost too, and it refuses while any agent is running, so it needs `--force` from a live session. Restore only when the removal itself was the mistake. A removal leaves these behind: the project's checkout and everything in it (`hive.yml`, `.hive`, worktrees), `postures/project-<id>.md`, `briefs/agent-<id>.md` and `worker-<id>-hooks.json` for its agents, any `codex-homes` and `codex-rollouts` directories its agents used, and the actors that worked in it. `actor_prune` clears the ones that own nothing else, but an actor with `agent_state_log` rows stays, because that log is append-only, so every lead and worker that ever ran remains. The janitor later deletes the archived rollouts once they pass their [retention period](configuration.md#global-defaults). Delete the other files by hand if you want them gone.

## Moving a project

`hive project mv` moves a registered project's checkout and repoints everything that recorded the old path. Run it from the checkout, or pass `--project-id <id>` after you moved the directory by hand, since the checkout is then no longer at its registered path.

```bash
hive project mv ~/Code/new-name             # preview only
hive project mv ~/Code/new-name --apply     # make the change
```

Without `--apply` (or with `--dry-run`, which means the same) it prints the plan and changes nothing, even while hive agents are running. The preview lists those agents and warns that `--apply` refuses until each one is closed. Close Claude Code and Codex before you apply; hive does not detect or stop them. A worker session cannot run it at all.

Two starting points work. If the checkout is still at its registered path, hive renames it to the new path. If you already moved it by hand, the old path is gone and the new one exists, and hive only repairs the records. A rename across filesystems is not attempted: move the directory yourself, then run the command again.

Apply updates, in this order: the checkout directory, Git worktree pointers for linked worktrees (through `git worktree repair`; a linked worktree stored outside the checkout stays where it is), Claude Code's project storage directory, only the matching project keys in `.claude.json` and in Codex's `config.toml` files (the global one and each worker's own home), and the project's stored path, worker working directories and transcript paths in the hive store. Each config file and Git pointer it changes gets a private `.hive-mv-<id>.bak` copy first, and the command prints each backup path.

It refuses, and changes nothing, when the old and new paths overlap each other or another registered project, when both or neither exist, when hive's own checkout would move, or when the hive command, an MCP registration or a hook still points under the old path. A failure after the rename prints a recovery command; run it after fixing the cause. Running it again picks up the steps that did not finish.

Codex sessions saved under the old path are not rewritten. Find them with `codex resume --all`.

## Pads and todos from the shell

Pads are reachable from the shell too, without spending a Claude turn: `hive pads` lists them, `hive pad <name>` prints one, and `hive pad <name> --export` writes a revision-stamped markdown file in the system temp dir and prints its path without opening an editor. `--edit` writes the same export and opens your system's default markdown editor (override with `HIVE_EDITOR=zed` or similar). Edit and save with `hive pad <name> --save`; the revision marker guards the save. If a session changed the pad while you edited, the save fails with merge instructions and leaves your edits in the file. For a file without a revision marker, pass `--revision <n>` with the revision you edited. Hive removes its own temp export after a successful save; a file you pass explicitly stays in place, even when it needs no changes. macOS purges abandoned temp files automatically.

Todos are reachable from the shell too: `hive todos` lists the current project's todos, open work by default (`--all` for everything, `--status <s>` for one status, `--tag <t>` for one lane; an unarchived todo with status `open` or `in_progress` tagged `needs-human` puts its project in the [portfolio](queen.md#the-portfolio)'s waiting-on-you lane), marking blocked items so you don't pick up something that can't start yet. `hive todo <id>` prints one todo in full, comments included and never truncated, since a worker's handoff is often the only record of what it did. Add a comment from a file with `hive todo <id> comment --file <path>`; pass `--file -` to read stdin. Hive refuses missing, empty, or non-file inputs and only finds todos in the current project. Listing, reading, and commenting do not register a directory; outside a registered project they exit 1 with a stderr line naming `hive init`, as do `hive pads`, `hive pad`, `hive runbook`, `hive posture` and `hive profile read`. Creating and completing todos stay MCP-only.
