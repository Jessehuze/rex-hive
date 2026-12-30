# Changelog

## 1.15.7 - 2026-12-14

- Read-only workers can write to directories you name. `agent_spawn(read_only: true, writable_paths: ["/abs/dir"])` lets the worker's shell commands write under each listed directory and nowhere else that read-only mode forbids. Its sub-agents inherit this, and `agent_resume` and `agent_fork` keep it. `agent_spawn`'s receipt, `agent_status` and `agent_list` report the canonical paths. Each path must be an existing absolute directory, outside the worker's cwd and its Git common directory, and free of `"` and `\`. Claude workers get the paths as sandbox `allowWrite` entries, and their Edit, Write and NotebookEdit tools stay denied. Codex workers get a generated permission profile (`:root` read, each path write). Without `writable_paths`, read-only workers launch exactly as before. Resume and fork refuse a stored path that is gone or now resolves somewhere else.
- A read-only worker can no longer start agents. `agent_spawn`, `agent_fork` and `agent_resume` now refuse a caller that is itself a read-only worker. Before this, a read-only worker could ask hive for a new worker with no restrictions. A read-only worker can still message other agents, set wakes, ask questions and write pads and todos.
- A lead gets one changed-build notice per session, not one for every rebuild. The first notice already says to restart.
- The janitor cleans more of `~/.hive`. It removes closed workers' hooks files and the logs of completed lead handoffs. It deletes archived Codex rollouts once their newest entry is more than 30 days old and no worker still uses them.
- Every notice hive generates now records the hive build that created it, shown as `minted_by` in `wake_list`'s `recently_delivered`. Before, only standing-watch notices recorded it.
- The docs cover writable paths, the read-only refusals and the janitor's new cleanup.
- After upgrading, restart every hive session and the lead.

## 1.15.6 - 2026-12-10

- hive sees Claude Code dialogs again on Claude Code 2.1.341. That version lower-cased its key hints (`esc to cancel`), and hive matched `Esc to cancel` case-sensitively, so a wake or `agent_send` could type into a permission prompt, a question or the folder-trust dialog. Dialog detection is now case-insensitive and matches only hint-shaped footer lines, so a worker that quotes the hint in its own prose no longer reads as a dialog.
- A standing watch (`wake_when_idle scope=project`) no longer reports a worker you closed yourself, including when another hive server's cleanup closes the row first. A worker that ends on its own, or that someone else closes, is still reported.
- One lead turn per worker finish. When a worker messages the lead that owns the standing watch and then ends its turn, the message carries the worker's context (`, context N%`) and no separate idle notice follows. This now works for Codex workers too.
- Standing-watch notices record the hive build that created them, shown as `minted_by` in `wake_list`'s `recently_delivered`. This adds store migration 52.
- `pad_read` can read part of a large pad. `headings=true` returns a section index with offsets and no content; `section="<heading>"` returns one section. It recognises markdown headings, unindented ALL-CAPS headings and `>>>` block titles. The default full read is unchanged.
- `pad_append` and `pad_edit` accept either a pad `name` or a `pad_id`.
- `hive todo <id> comment --file <path>` posts a file's contents as a todo comment, and `--file -` reads stdin. It uses the same checks and author as the `todo_comment` tool.
- `hive pad <name> --save` with no exported file now suggests `--export`, not `--edit`.
- cross-spawn is updated to 7.1.2 for a security advisory.
- For contributors: CI tests against tmux 3.8a; screen classifiers work on captured text; only `src/tmux.ts` runs tmux, pinned by a test; the repo's tmux kill guard blocks more destructive forms.
- After upgrading, restart every hive session and the lead.

## 1.15.5 - 2026-11-29

- Workers start on their assignment. The last line of every worker brief used to say "Run whoami to confirm scope, then wait for your assignment." The lead's first message arrives in the same turn as the brief, so some Codex workers confirmed their scope, said they were waiting, and stopped with the assignment right above them. It happened on about 1 in 20 `gpt-6-luna` spawns. The line now tells the worker that its assignment is the lead's first message and to start on it. Every worker on either harness sees the new line.
- Read-only Claude workers no longer report every shell command as failed. The sandbox blocked Claude Code's own temp dir, so each command ended with `operation not permitted` and exit 1, and a real failure looked the same as a working read. A read-only worker now gets a private temp dir under `/tmp` (set as `CLAUDE_CODE_TMPDIR`, mode 0700, removed when the worker closes), and the sandbox denies writes to the worker's cwd and its Git common directory. This changes what an existing read-only setup does. Settings for other workers are unchanged.
- `question_ask` and `question_update` no longer refuse a choice question whose `default_answer` differs from the recommended option. hive stores the recommended option's label and reports what it changed as `default_answer_replaced: {given, stored}`.
- A tool that refuses an unknown argument key now suggests the key you probably meant, for example `Unrecognized key: "id"; did you mean "todo_id"?`. Every tool still refuses unknown keys.
- `agent_send` to a closed agent by `agent_id` now names the running agent that took over its actor id, so you can retry against it. hive never redirects the message.
- `hive project mv <path>` previews the move while agents in the project are running, and lists them with a warning. `--apply` still refuses until they are closed.
- The docs cover the new refusal hints, the question default replacement, the read-only temp dir and the editor chip shapes hive reads as unsent text.
- After upgrading, restart every hive session and the lead.

## 1.15.4 - 2026-11-23

- Claude workers no longer connect to your editor. A tmux server started from an editor's integrated terminal (for example VS Code) passed that terminal's `CLAUDE_CODE_SSE_PORT` and `VSCODE_*` variables to every worker, so each worker connected to the editor extension and showed the active file or selection as a chip in its prompt box. hive read that chip as unsent text and refused to type into the worker. hive now sets `CLAUDE_CODE_AUTO_CONNECT_IDE=false` in every Claude worker pane at spawn, fork and resume. A lead keeps its editor connection. This is on by default.
- A Claude lead that shows an editor chip (`[⧉ In <file>]` or `[⧉ N lines selected]`) in an otherwise empty prompt box no longer reads as holding unsent text, so messages and wakes that fall back to typing into the pane are no longer held. hive treats the chip as part of the prompt only when it carries the chip's own colour; text you type that looks like a chip still counts as unsent input.
- The docs cover `hive project mv`, the tool input changes from 1.15.1, lease release on close and park, the worker editor setting, and several smaller corrections. The pad export note in the security page now says the file always goes to the system temp folder.
- For contributors: a test that waited forever for a trust prompt under heavy machine load now fails by name after 30 seconds and shows the screen it saw.
- After upgrading, restart every hive session and the lead.

## 1.15.3 - 2026-11-19

- Workers no longer inherit npm's settings when hive runs through `npx`. When an npx-launched hive server started the tmux server, every worker pane received about 20 `npm_*` variables from npm exec, including `npm_config_force`, `npm_config_yes`, `npm_config_package` and any `npm_config_min_release_age` set for the server. A worker's own `npm` and `npx` then ran with the server's settings, ignored a repository's `.npmrc` release-age rule, and could fail to find the tool it asked for. hive now leaves `npm_*`, `INIT_CWD` and `NODE` out of the environment it hands tmux when it runs under npm exec. A tmux server started from your terminal or by `hive lead` was never affected.
- The install guide explains why the managed `npx` entry fails with `EBADDEVENGINES` in a repository whose `package.json` names pnpm (or another manager) under `devEngines.packageManager`, and how to fix it: set `npm_config_force=true` in the server's environment.
- For contributors: `npm test` now stops at once with an `npm install` instruction when the checkout's own `node_modules` is missing or incomplete, instead of half-running against a parent folder's packages.
- After upgrading, restart every hive session and the lead.

## 1.15.2 - 2026-11-17

- A lead handoff no longer stalls while the lead is watching an artifact it asked to watch. Before, only artifact watches started by publishing let the handoff through; a watch started on request counted as live background work, so every attempt was refused and the lead was asked again about every 13 minutes. Any artifact live-update watch now lets the handoff through, and the new session is asked to re-watch it. Other live background work still blocks the handoff.
- After upgrading, restart every hive session and the lead.

## 1.15.1 - 2026-11-17

- `agent_park` no longer ends a live worker closed instead of parked. Another hive session's cleanup could close the worker between the park killing its pane and recording the park, which left the worker with no parked branch. The park now holds the store's write lock across both steps.
- `question_ask` and `question_update` accept a header over 12 characters. They cut it at a word boundary and report the stored value as `header_truncated`.
- A choice question can leave `recommended` off the options that are not recommended; it counts as false. Exactly one option must still be recommended.
- A choice question can omit `default_answer`; it takes the recommended option's label. A given value that differs is still refused. A free-text question still needs one.
- `question_answer` and `hive answer` accept a repeat of the stored answer and return `already_answered: true` instead of an error. A different answer, different notes, or a withdrawn question still refuses.
- `todo_create` and `todo_update` accept a slug over 40 characters. They cut it at a word boundary and report the stored value as `slug_truncated`.
- When `pad_edit` cannot find `old_text`, the error names the pad's current revision. If the text matches once when whitespace is ignored, it also names the line where it starts. The edit is not applied.
- When no running agent matches a name, the error lists the running agents. A parked agent's refusal says to address it by `agent_id`.
- Updated `better-sqlite3` to 13.2.0.
- After upgrading, restart every hive session and the lead.

## 1.15.0 - 2026-11-17

- A worker's leases are now released when hive closes it, parks it, or finds its pane gone. Before, a lease held by a closed worker blocked everyone until its TTL ran out. `agent_close` and `agent_park` list the released keys in `released_leases`. `agent_close(row_only: true)` keeps the leases, because it does not stop the pane. A lead's leases and other actors' leases are untouched. This is on by default.
- `lease_acquire` has an opt-in wait mode. With `wait: true` on a held key, you join a first-come, first-served queue and get back `queued: true` and your `position`. When the lease is released or expires, hive gives it to the first waiter whose session is still running, with the TTL that waiter asked for, then sends that waiter one wake naming the key and the new expiry. The wake can arrive after that time if delivery is held, so check it, and call `lease_acquire` again before then to extend. `max_wait_seconds` (default 3600) ends a wait with one "gave up" wake, and `lease_release` on a key you are waiting for leaves the queue. A session hive cannot wake is refused `wait: true`. Without `wait`, `lease_acquire` behaves as before. This release adds a database migration for the waiter queue.
- New `hive project mv <new-path>` moves a registered project's checkout and repoints hive's records, Claude Code's project storage and `.claude.json` entry, Codex trust entries, and linked Git worktrees. It previews by default; `--apply` makes the changes, backing up each config file first. Run it again after an interrupted apply, or after moving the folder by hand, and it repairs what is left. It refuses while any hive agent in the project is running, on a collision at the destination, across file systems, and for hive's own checkout. Close Claude Code and Codex before applying. Codex sessions saved under the old path are listed by `codex resume --all`.
- A lead handoff now retries the pane restart up to three times when tmux reports `fork failed: Device not configured`. That error closes the old lead before the new one starts, so before this a handoff that hit it ended with no lead. Timeouts and other errors still fail at once.
- After upgrading, restart every hive session and the lead. Lease waiting needs every session that shares the store on this release.

## 1.14.0 - 2026-11-15

- Wakes can be scheduled at a local clock time. `wake_set(at: "19:00", body)` fires at the next 19:00, and `repeat: "daily"` fires every day at that time, including across daylight-saving changes, where a fixed `repeat_every_seconds: 86400` drifts by an hour. The wake keeps the time zone of the server that created it. On a day when the time does not exist (spring forward) the wake skips that day; when it happens twice (fall back) it fires at the first. A daily wake fires at most once per local date. `wake_update` changes `at` and `repeat`, and `wake_get` and `wake_list` show `at`, `repeat` and `time_zone`. `delay_seconds` and `repeat_every_seconds` are unchanged. This release adds a database migration for the new schedule columns.
- New `hive pad <name> --export` writes the pad to a revision-stamped temp file and prints its path without opening an editor.
- `hive pad <name> --save <file>` now always checks a revision. A file without the `.r<N>.md` marker needs `--revision <n>`, the revision you edited; before, such a file was saved over whatever was current. A successful save removes only hive's own temp export and keeps any other file.
- Documentation updates across the handoff, doctor, profile and tools pages.
- Updated `hono` and `@hono/node-server`.
- After upgrading, restart every hive session and the lead. A session started before the upgrade refuses `at` and `repeat`.

## 1.13.0 - 2026-11-12

- A lead can start its own handoff. Run `hive lead-handoff --pad <id> --revision <n>` without `--request` after writing the `hive-lead-handoff` pad, and hive restarts the lead's pane with a fresh session that receives the pad. It works without a turn budget and with `auto_handoff: false`. An existing active handoff is refused. Claude Code leads only; a Codex lead is refused before any request is recorded. This release adds a database migration that allows the new manual handoff reason.
- Automatic lead handoff no longer stalls when the lead has an artifact live-update monitor running. The successor session is told which artifact watches to restore. Other live background tasks still block the restart.
- When a handoff waits on live background tasks for five minutes, hive tells the lead which tasks are blocking it, and lets it choose to stop them or keep waiting. The notice repeats only when the set of blocking tasks changes. This notice is on by default.
- `hive doctor` explains how to install tmux or Claude Code when either is missing.
- New quick start guide (`docs/quickstart.md`) takes you from install to a lead with one worker. The README and install guide now state that tmux is required for the lead and every worker.
- After upgrading, restart every hive session and the lead.

## 1.12.1 - 2026-11-03

- Workers spawned by an MCP server launched with `npx` no longer inherit npm exec's PATH prefix. Before, a worker's PATH started with the `_npx` bin dir, a `node_modules/.bin` for every directory from the lead's working directory up to `/`, and npm's `node-gyp-bin`, so tools such as `biome` resolved from the main checkout instead of the worker's worktree. Hive now drops that prefix when it creates a pane, and the pane's shell still adds its own startup entries. Servers not launched through npm exec are unchanged. PATH entries that a version manager adds before npm runs, such as asdf's Node install directory, are kept.
- `hive doctor` warns when `NO_COLOR` is set in the tmux server's environment, and names the fix. With it set, Claude Code drops the dim styling on its input-box suggestions, so hive reads a suggestion as unsubmitted input.
- After upgrading, restart every hive session.

## 1.12.0 - 2026-11-02

- New `hive crew-restore [--dry-run] [--json]` brings back workers whose panes were lost to a crash or a reboot. It resumes each one on its existing row, with its session, working directory, model and launch arguments, and never replays the previous assignment. Output lists only workers that could be recovered and counts the rest as `not considered`; `--json` adds a numeric `not_considered`. Use `agent_resume` for one closed worker.
- Hive now records why a worker's row closed. A worker whose pane was confirmed gone is marked for crash recovery, while `agent_close` and `agent_park` are excluded. A crashed Codex worker's home is kept for seven days from the detected loss so it can be resumed, then reaped; a deliberate close releases it right away. Older rows are never treated as crashes.
- New `agent_fork` tool starts a new worker from an existing Claude Code or Codex worker's session, with its own row, pane and session. The source worker is unchanged. The child inherits cwd, model, effort and read-only mode, gets no assignment and no todo link by default, and does not get a copy of the worktree.
- Hive holds due wakes and submitted messages while a worker's or lead's harness is at its usage limit, and refuses a new spawn, resume or fork on that harness in the same project with a retry time. A known reset releases after a 60-second grace period; an unknown one after six hours. A Codex worker with a known reset gets one `continue` after the reset if its pane still shows the limit. Hive reads only local transcripts and panes and makes no usage-service request. There is no configuration key.
- New `hive layout` gathers this project's live worker panes into the lead window and restores the configured layout. `agent_spawn` explains `placement: "window"` and points at `hive layout`.
- New project-only `completion_gate` key in `hive.yml`: an argv list hive runs before an unfinished todo is completed. A nonzero exit, timeout (30 seconds), untrusted command or invalid field refuses the completion, and the error carries the reason and the tail of each output stream. `hive lead` approves the command like other project commands. The key is absent by default, so completions behave as before.
- Updated the `@hono/node-server` lockfile entry out of a vulnerable range.
- After upgrading, restart every hive session and the lead.

## 1.11.9 - 2026-10-30

- `quiet_messaging` now defaults to on, including when no `hive.yml` exists. Existing installs with a running lead need to restart it after upgrading to use the socket; leads started without the generated hooks keep typed delivery until then. Set `quiet_messaging: false` to keep typed delivery. Restart your lead after upgrading.
- `lead_sidebar` now defaults to on for Claude leads, including when no `hive.yml` exists. Existing leads need a restart to load it. On terminals narrower than 144 columns, the sidebar does not dock automatically; run `/hive-crew` to open it. Set `lead_sidebar: false` to disable it. Restart your lead after upgrading.
- With a valid `lead_turn_budget`, `auto_handoff` now defaults to on. Existing setups with a budget and no `auto_handoff` key will start handing off after upgrading; set `lead_turn_budget.auto_handoff: false` to keep the current session. Restart every hive session and the lead after upgrading so all servers honor message holds.

## 1.11.8 - 2026-10-20

- The MCP server reports its real version in the `initialize` handshake (`serverInfo.version`). Before, it always said `0.1.0`. This helps when a managed MCP config pins a version, such as `npx -y --package=@cmgmyr/hive@1.11.8 hive-mcp`, because the handshake now names the build that is running.
- Updated dependencies: `zod` and `hono`. The `hono` update includes a fix for GHSA-5r4p-p66f-jhc7 in `serveStatic`, which hive does not use.
- After upgrading, restart every hive session.

## 1.11.7 - 2026-10-19

- Every `hive` command that parses arguments now refuses a flag it does not know, with exit 1 and a message naming the flags it takes. Before, `hive todos`, `hive todo`, `hive status`, `hive pads`, `hive backups`, `hive runbook`, `hive posture`, `hive profile`, `hive kickoff`, `hive statusline` and `hive --version` ignored a misspelled flag and ran anyway. To pass text that starts with `-` as a positional argument, put it after `--`.
- `hive todos --status=open` and `--tag=<t>` are refused. Write `--status open` and `--tag <t>`.
- `hive lead` and `hive attach` say `unknown argument` instead of `unknown flag` when they refuse a flag.
- The queen's portfolio counts a resumed worker that is idle and has no todo as `other`, not `idle`.
- Internal: the wake-pane lease, the socket delivery hop, wake lifecycle checks and a few small parsers each have a single implementation now. Wake delivery behaviour is unchanged.
- After upgrading, restart every hive session.

## 1.11.6 - 2026-10-16

- No behaviour change. Shared agent, wake, pad and todo logic moved out of the MCP tool modules into modules that the CLI and the MCP server both use, which removes every import cycle in `src/`. Tool names, schemas, descriptions and outputs are unchanged, and so is every CLI command's output and exit code.
- For contributors: a new test fails the suite on any import cycle under `src/`, or on any module other than the MCP entry that imports a tool module. `docs/architecture.md` section 2 describes the new layering.
- After upgrading, restart every hive session.

## 1.11.5 - 2026-10-15

- A lead handoff's grace period now holds the lead's wakes for at most 15 minutes from when grace began, like the other handoff holds. Before, a grace hold whose driver had died could hold wakes indefinitely. The store migrates to schema 45 on first open to apply the same limit to wake claims; hive takes a backup before the migration runs.
- Backlog todos no longer count as open or as waiting on you. `hive status`, the statusline, the project dashboard, the crew sidebar, `hive portfolio`, the queen dashboard and `hive next` now agree: only an unarchived todo that is `open` or `in_progress` counts, and only such a todo tagged `needs-human` puts a project in the waiting-on-you lane. The dashboard says so when a project has only backlog todos.
- `hive start <name>` now exits 1 when the process failed to launch, when hive refused to start it (a reserved name, an unapproved command, a directory outside the project, or a tmux server it could not probe), and exits 0 only when the process started or was already running. `hive lead`'s automatic starts are unchanged.
- Every git read hive makes ignores `GIT_DIR`, `GIT_COMMON_DIR` and `GIT_WORK_TREE` from the environment and gives up after 2 seconds, so a hook that sets them can no longer make hive read another repository's branch, and a stuck git call can no longer hang a command.
- Updated dependencies: `@modelcontextprotocol/sdk`, `smol-toml`, `zod` and `@types/node`.
- After upgrading, restart every hive session.

## 1.11.4 - 2026-10-14

- `kv_get` and `kv_list` no longer fail on a stored value that is not valid JSON. They return it as a raw string. `kv_list`'s `prefix` now matches literally, so `_`, `%` and `\` in a prefix are plain characters and matching is case-sensitive.
- `help()` no longer says a session falls back to the only registered project. Its tool descriptions now match the tools for lead wake cancellation, answer wake rerouting, worker options, list limits and `queen_audit_list`.
- `agent_rename` no longer retitles a pane that is in tmux copy mode. The row is still renamed. `agent_send` checks again that it owns the pane before it captures the `wait_ms` tail.
- Advice to re-pin or rebuild hive is now a command you can run as printed. Native-addon errors, the dispatcher warning, the generated shim and `hive doctor` name the Node interpreter and CLI path directly, instead of telling you to run `hive setup` through a `hive` command that may be stale. `hive doctor` mentions `scripts/sweep-scratch.mjs` only in a checkout that has it.
- The scheduler runs each maintenance step and each due wake on its own, so one failure no longer stops the rest of that tick. A wake that fails after its text was pasted now leaves a record.
- A stall notice about a waiting worker is filed again if the earlier one was never typed. A dead-process notice is sent only when hive can read the lead's screen.
- After upgrading, restart every hive session.

## 1.11.3 - 2026-10-13

- A recipient given as a string agent id (`"41"`) or as an actor id (`"lead:41"`) now reaches that agent in `wake_set`, `wake_when_idle`, `agent_send` and the other agent tools when no running agent's name matches it. Names still come first, exactly as before: an exact name, then a unique partial name, so a ticket number still finds its worker. A number always resolves by id. The queen's wakes and messages to another project's lead use the same lookup, so a lead addressed by a string id is no longer refused.
- The crew sidebar recovers when the directory it runs `hive crew` from is deleted. Each refresh checks that directory and falls back to the session's current directory, then the one it started in. A failed read now names the command and the directory instead of reporting only `ENOENT` on `hive`.
- After upgrading, restart every hive session.

## 1.11.2 - 2026-10-13

- A wake that comes due while a freshly started Claude Code lead is still booting is no longer lost. hive holds it until the lead's input box appears, for up to 60 seconds after `hive lead` creates the pane, then delivers it. Past that window, delivery works as before. Codex leads and workers are unchanged.
- The store migrates to schema 44 on first open. hive takes a backup before the migration runs.
- After upgrading, restart every hive session.

## 1.11.1 - 2026-10-12

- Pending questions now count as waiting on you. In `hive portfolio` and on the queen dashboard, a project with a pending question moves to the waiting-on-you lane when nothing more urgent applies, and `hive next` ranks pending questions alongside todos that need you.
- The queen dashboard shows each project's pending-question count in its card and in a new Questions column. The project dashboard lists its pending questions and the ones the lead acted on by default. Neither shows answers.
- When the session that asked a question has closed, `question_answer` and `hive answer` send the answer to the project's running lead instead, and say so. With no running lead, the answer is kept and no wake is queued.
- The queen's wakes and messages to another project's lead now go to the same lead delivery would reach, so a stale lead row no longer causes a refusal. Every refusal is recorded with its reason, readable with `queen_audit_list` and `hive queen-audit`.
- `hive doctor` no longer stops checking for old hive servers when one of them exits while it looks.
- The store migrates to schema 43 on first open. hive takes a backup before the migration runs.
- After upgrading, restart every hive session.

## 1.11.0 - 2026-10-11

- New question record. A lead records a decision only you can make with `question_ask`, as a choice of two to four options with one recommended, or as free text. Every question carries the default the lead acts on if you never answer. `question_list`, `question_get`, `question_update` and `question_answer` read, edit, close and answer them. Asking again with the same todo or PR `ref` updates the pending question instead of adding one, and the receipt lists similar pending questions. See [Tools](docs/tools.md).
- New `hive questions` lists a project's pending questions, then the ones the lead already acted on by default, with their options. New `hive answer <id> <answer> [--notes <text>]` answers one from any terminal. The asking session receives your answer as a wake. If the asker is not running, the answer is kept and the command says no wake was queued.
- The crew sidebar footer shows `questions pending: N` while any are pending, and `hive crew --json` and `hive portfolio` report the count. Neither shows the question text, options or answers.
- New opt-in setting `lead_turn_budget.auto_handoff`. With `auto_handoff: true`, hive replaces a Claude Code lead that has passed its `warn` turn count with a fresh session in the same pane, on the same lead row, so its wakes, workers and standing watches carry over. At a quiet moment hive asks the lead to write a handoff pad and run the new `hive lead-handoff` command; after a short grace period with no input from you, the pane restarts and the new session receives the pad. Typing in the lead pane postpones it, and background work in the session prevents it. It is off unless you set it. See [Configuration](docs/configuration.md).
- While a handoff is in progress, the store holds wakes to that lead for every hive build, including servers started from an older version, until the new session finishes its first turn. Restart every hive session before turning `auto_handoff` on, so messages to the lead are held too.
- hive's own first message to a new lead session no longer counts as you talking to it, so it no longer holds that lead's wakes for 5 minutes.
- `hive doctor` names hive MCP servers using the same store that started before its latest migration, so you know which sessions still run old code and need a restart. It reports them and stops nothing.
- The crew sidebar labels a worker's command by the command itself when the shell line starts with a control keyword such as `if`, `for` or `while`.
- The store migrates to schema 42 on first open. hive takes a backup before the migration runs.
- After upgrading, restart every hive session.

## 1.10.1 - 2026-10-09

- hive works correctly with tmux 3.8. tmux 3.8 stopped reporting a pane's process id once the process exits, so a worker whose command failed at startup produced a "did not report a process id" error and lost its crash output. hive now reads the process id when it creates the pane, and works the same on tmux 3.7c and 3.8. A Claude Code or Codex worker that exits during startup is reported as exited, with its last output.
- A spawn that fails after hive set the window to keep exited panes now always clears that setting. Before, later exits in the lead's window could stay on screen as dead panes.
- A worker spawned with a plain command that exits immediately is now refused with "the command exited immediately". It is no longer recorded as running.
- In the crew sidebar, an idle or waiting worker's row now shows its last activity, for example `your turn 12s · editing`.
- After upgrading, restart every hive session.

## 1.10.0 - 2026-10-09

- New opt-in setting `lead_sidebar`. With `lead_sidebar: true` in `~/.hive/hive.yml` or a project's `hive.yml`, `hive lead` adds a crew pane to a Claude Code lead. The pane lists each running worker with its todo, state, current activity, run time and context use. It also lists todos tagged `needs-human` under "todos waiting on you", shows the next wake once in its footer, and warns in amber when workers are running with no standing watch. It is off unless you set it. Restart the lead after changing it. See [Crew sidebar](docs/crew.md).
- New `hive crew --json` prints the same crew snapshot as read-only JSON. It writes nothing to the store.
- `agent_spawn` records the worker's todo when you pass `todo_id`. If you omit it while a todo is in progress, the receipt says so, and the crew view links the worker to the todo it comments on. A worker that only writes a pad shows that pad instead.
- The crew view labels what a worker is doing: testing, editing, reading, building, committing, reviewing or `running <command>`. For Codex workers it reads the tool calls inside `codex exec`, and a command that starts with `printf` or `echo` is labelled by the real command after it.
- A lead that ended its session cleanly now shows as dormant, not dead, in `hive status`, `hive portfolio` and the queen dashboard. This also covers a lead that never received a typed prompt.
- The queen dashboard shows the queen's own board, todos and pads below the portfolio. "Every project" and "Recent queen actions" now collapse, and the page remembers the choice across reloads. "Recent queen actions" moves to the end of the page.
- The store migrates to schema 37 on first open. hive takes a backup before the migration runs.
- After upgrading, restart every hive session.

## 1.9.1 - 2026-10-08

- With `quiet_messaging` on, a worker's `agent_send` to a running Claude Code lead now arrives as one dim `Message from @hive` row instead of typed text, the same way one-shot wakes do since 1.9.0. A message over 300 characters still arrives as a one-line pointer you read with `agent_message_get`. The send receipt says `pending` until the lead confirms it, and `agent_message_get` reports the delivery state. A message the lead does not confirm in time is typed into the pane once. With the setting off, nothing changes. See [Quiet messaging](docs/projects.md#quiet-messaging).
- With `quiet_messaging` on, repeating wakes to a Claude Code lead also arrive as a `Message from @hive` row, on every firing, marked `[hive wake #N firing #F]`. `delivery_method` reads `socket-repeating`.
- `wake_get` and `wake_list` report `delivered_by`: the process id, version and build of the hive server that delivered each wake. An older hive server that delivered a wake leaves it empty.
- A submitting `agent_send` with `wait_ms` returns `input_box_before`, the target's input box as hive read it just before the paste, next to the existing `input_box` read after it.
- A prompt row drawn in a 256-color or truecolor style is now read as typed text, not as Claude's dim suggestion. Before, text in such a row did not hold a wake and did not stop `agent_send`.
- When hive cannot connect to the tmux socket at all (for example, permission denied from a sandboxed shell), it now treats the state as unknown instead of as an empty server. `hive portfolio` no longer reports every lead as a dead pane from such a shell.
- A Claude Code task notification no longer counts as you talking to the lead, so it no longer holds the lead's wakes.
- The CLI exits quietly when the reader of its output closes the connection with `ENOTCONN`, as it already did for `EPIPE`.
- The store migrates to schema 36 on first open. hive takes a backup before the migration runs.
- After upgrading, restart every hive session.

## 1.9.0 - 2026-10-07

- New opt-in setting `quiet_messaging`. With `quiet_messaging: true` in your global `~/.hive/hive.yml` or a project's `hive.yml`, a one-shot wake to a running Claude Code lead arrives as one dim `Message from @hive` row instead of a block of pasted text. Press ctrl+o to expand it. It is off unless you set it, and a project's `false` overrides a global `true`. Restart the lead with `/exit` and `hive lead` after changing it. See [Quiet messaging](docs/projects.md#quiet-messaging).
  - `wake_get` and `wake_list` report how each wake was delivered in `delivery_method`: `socket`, `pty`, or `pty-after-socket-timeout`. A socket message the lead does not confirm within 60 seconds is typed into the pane once, marked `re-delivered`.
  - Repeating wakes, wakes to workers and wakes to a Codex lead are still typed into the pane.
  - Turning it on lets any local session send messages to that lead, not only hive. Workers still refuse inbound messages.
- A lead started while a worker is still running in the project window now becomes the window's first pane, and the window re-applies your `layout`. Before, a `main-vertical` window came back with the worker on top and the lead underneath.
- The dashboard wraps long lines in pads instead of scrolling the page sideways. With Live on, it no longer reloads while you have a pad or todo open, and a reload keeps your place on the page and inside each open pad. Scrolling restarts the reload timer the way typing does.
- The dashboard's Live checkbox now stops the reload when you switch it off. Before, typing in the filter still re-armed it.
- The store migrates to schema 34 on first open. hive takes a backup before the migration runs.
- After upgrading, restart every hive session.

## 1.8.0 - 2026-10-06

- The shipped `orchestration` profile has been rewritten. The old one was a skeleton; this one is a full starting point. The lead assigns todo ids, supervises the work, and accepts or rejects what comes back. Workers no longer take work off the shared queue or complete their own todos. The runbook spells out lanes, briefs, scope, worktrees, shared resources, checks, review, permissions, waiting, the context checkpoint, handback and closing a lane. The posture tells the lead to run on your strongest model tier and to spawn workers on a cheaper one with `agent_spawn`'s `model` argument.
- The shipped orchestration profile renders new optional `hive.yml` vars: `test_command`, `suite_command`, `verify_command`, `review_command` and `worker_model`. Each var adds its section only when it is set. The `hive.yml` template that `hive init` writes lists them.
- In a worker's done list, the gate step from your `check` var is now a line under the scoped-checks step. The numbering no longer skips a step when `check` is unset.
- The `/hive:profile` skill matches the new profile. It starts an orchestration profile from the shipped files and offers each optional var only when your answers call for it. It reads worker text with `hive profile read worker.md`. A new section explains how to use the skill without the Claude plugin, for example from Codex.
- The `/hive:profile` skill includes worked examples in `references/examples/`. One shipped profile renders differently for a personal repo and a work repo through `hive.yml` `vars`. There is also an annotated skeleton of the three profile files, and a prompt you can paste to your own agent to adapt the example.
- If you forked the orchestration profile, your copy is unchanged. `hive profile list` and `hive doctor` report how far it has drifted from the new shipped files.
- After upgrading, restart every hive session.

## 1.7.0 - 2026-10-04

- hive now kills, types into, or reads the screen of a pane only when the row owns it. 1.6.0 changed what hive reports about a row's pane; this release changes what it does. Closing, parking, sending, renaming, `hive stop`, wake delivery, `hive lead`'s adopt and `scripts/restart-lead.sh` act only on a pane whose process matches the one hive recorded. After a tmux restart a pane id can name another process, and hive no longer touches it. When ownership cannot be checked, hive refuses or holds and says why.
- `pad_read` takes optional `offset` and `limit` arguments, so you can read a large pad in chunks. A ranged read returns `total_length`, the effective `offset` and `next_offset`. A read without them returns the whole pad as before.
- A held idle wake (`wake_when_idle` with `agents`) now follows the same 15 minute ceiling as other wakes. Before, it waited as long as you kept typing in the target pane.
- Arming a one-shot idle wake for the same watched workers, mode and target cancels your older pending one, so only one delivers. The receipt lists the cancelled ids in `superseded`.
- A rebuild that produces identical output no longer sends every session a "the build on disk changed" restart notice. `build_id` is now a hash of the version and the built files.
- `hive lead`'s cleanup of commands left running by a previous lead no longer stops a `hive start` you run while the lead is starting.
- Opening the dashboard waits up to 10 seconds for `open`, up from 5, so a slow machine no longer reports a failed open.
- The `hive:cleanup` skill reports drift in your active profile when you wrap up, without changing anything. The `/hive:profile` skill asks once, after a profile edit, before telling running leads about it.
- New page: [What hive can do on your machine](docs/security.md), a code-cited list of what hive sends over the network, runs and writes, for security reviewers. SECURITY.md now also says that `hive upgrade` downloads and installs the new version, and that `HIVE_NO_UPDATE_CHECK=1` stops only the version query.
- After upgrading, restart every hive session. A session on an older build keeps the old behaviour, and any running hive server can deliver any project's wakes.

## 1.6.0 - 2026-10-01

- hive now tells a row that owns a live tmux pane apart from a pane id that merely exists. After a tmux restart a pane id can come back attached to a different process. A row counts as live only when the pane's process matches the one hive recorded for it.
  - `hive status` prints `running` for a lead only when its pane is live. It prints `no live pane` when the pane is gone or its id now belongs to another process. It prints `pane identity unknown` when hive cannot check, for example a row with no recorded pane pid. Before this release `hive status` printed `running` for every lead row.
  - `hive portfolio`, `hive doctor`, `agent_list`, `agent_status` and `agent_output` report the same way. `alive` is `null` when ownership cannot be verified, and none of them reads the screen of a pane the row does not own. Doctor's warnings name a remedy that works for each case.
- `agent_close` takes `row_only: true`. It marks a row closed whose pane is gone, reused or unverifiable, with no kill, stop or typing. Only a human or a peer lead can pass it. It refuses a row that owns a live pane, and it refuses with a retry message when tmux does not answer.
- `hive project rm` and `project_prune` no longer refuse because of a running row whose pane is provably gone or reused. A row whose ownership is unknown still blocks removal, and the message names `agent_close` with `row_only: true` for it.
- A Codex worker's hook events are accepted only from the worker's own generated Codex home. A Codex run that a worker starts inside its session no longer writes its state or session id into the worker's row, so it can no longer make a busy worker look idle. A closed Codex worker's row ignores hook events.
- `hive profile list` and `hive doctor` show each profile file's rendered size, the bytes `hive profile read` prints for the project. Above 25600 bytes they add an advisory: a harness may save long tool output to a file and show only a short preview, so split the file or read it in sections. The advisory never changes doctor's exit status, including under `--strict`.
- The `/hive:profile` skill reads a large profile file in sections from a saved copy, so it never edits text it has only seen a preview of.
- The custom status line example in the install guide now pipes Claude Code's statusline JSON into `hive statusline`, so a lead's status line shows `turns N`. It reads stdin only when your script has not already.
- After upgrading, a lead row created before hive recorded pane pids, and never restarted since, shows `pane identity unknown` instead of `running`, even while that lead is live. Restart it with `hive lead` and hive records its pid. Until then the queen may not count it as a running lead.
- Closing, typing into and delivering wakes to a row still use the earlier liveness check. A later release moves them to the new one.
- After upgrading, restart every hive session. A session still on an older build keeps the old behaviour, and any running hive server can deliver any project's wakes.

## 1.5.0 - 2026-10-01

- `hive project rm <id|path> [--yes]` removes a project and everything it owns: its agents, todos, pads, wakes and the rest. It prints what it will remove, asks `[y/N]` unless you pass `--yes`, and takes a snapshot of the store first. It refuses your own project, a project with a running agent, and any run under `HIVE_PROJECT_LOCK=1`. A path must match a registered project's path exactly.
- `project_prune` takes `confirm_name`. With `project_id` and that project's exact name, it removes a project that still owns rows, under the same guards, and reports per-table counts and the snapshot path. Without it, `project_prune` behaves as before.
- The queen can run `project_prune` and `hive project rm`, so it can clean up stray projects across your machine. Each project it removes is recorded in `hive queen-audit`.
- The idle-wake trailer and the unsubmitted-text hold now work for Codex workers. Codex 0.159 draws a two-row footer, and hive could not find the input box above it, so a wake could be typed over a Codex worker's half-written prompt. That includes the footer Codex shows while you type, which drops its shortcuts row.
- After upgrading, restart every hive session. Any running hive server can deliver any project's wakes, so a session still on an older build can still type a wake over a Codex draft.

## 1.4.0 - 2026-09-30

- `hive queen` starts the queen: one lead per data dir that reads every registered project and tells you which one needs you. It writes into another project only by handing things to that project's lead: todos, comments, and text or wakes addressed to the running lead. Anything else there is refused with `QUEEN_CROSS_PROJECT_WRITE_REFUSED`. The first run creates `<data dir>/queen` with a `hive.yml` that selects a new shipped `queen` profile, a skeleton you fork and fill in. The new queen guide, `docs/queen.md`, covers all of it.
- `hive portfolio [--json]` prints one block per registered project, sorted into four lanes: waiting on you, stuck, moving and quiet. Tag a todo `needs-human` to put its project in front of you. A project with live work stays moving, and a held wake is never overdue.
- `hive next` attaches you to the lead of the project that needs you most, starting or adopting that lead first. `hive next --print` names the choice and starts nothing.
- `hive lead <path> --detach` starts or adopts a project's lead without attaching your terminal, and prints its pane and an attach command. From a script it stops at a `hive.yml` command you have not approved yet.
- The queen has its own dashboard at `<data dir>/queen/dashboard.html`: the queen's picks, one section per lane, a grid of every project, each lead's turn state, and the queen's recent actions.
- `wake_when_idle` takes `lead_project_id`, for the queen only, and wakes it when another project's lead ends a turn. The watch ends with a named reason if that lead goes away, restarts, or its pane is reissued.
- Every queen write into another project is recorded. `hive queen-audit` and the `queen_audit_list` tool list them, newest first, for 30 days.
- A lead's first message is now set with `first_message` in the global or a project `hive.yml`, and hive ships no default text. Before this release a lead opened with a built-in morning-triage message. After upgrading it waits for you until you set `first_message`. `hive lead` passes the message on the command line, because Claude Code 2.1.285 drops the message the session-start hook used to send.
- The trailer under an idle wake now shows the worker's last output rows and one line about its input box (empty, a model suggestion, or unsubmitted text), in place of box borders, the status line and the mode line. A screen hive cannot classify, such as a dialog, still arrives as the raw tail.
- Two wakes delivered to the same pane by two hive servers at the same moment no longer arrive as one merged message.
- The read-only CLI commands (`hive pads`, `hive pad`, `hive todos`, `hive todo`, `hive runbook`, `hive posture`, `hive profile read`) no longer register the current directory as a project. Outside a registered project they exit 1 and name `hive init`. `project_prune` takes a `project_id` to remove one empty project.
- hive's read commands no longer fail at startup when the process cannot write to the store, which is the case for a `read_only` worker. One case remains: when no other hive process has the store open, the read still fails.
- Piping a hive command into `head` no longer prints an EPIPE stack trace.
- Help and tool text now say a lease guards shared state, not any file edit.
- Dependencies: MCP SDK 1.30.1 and smol-toml 1.9.0, with patched `ip-address` and `fast-uri`.
- After upgrading, restart every hive session. A session still running the old build keeps rewriting the dashboards with its old text.

## 1.3.0 - 2026-09-27

- Set hive defaults once in `~/.hive/hive.yml`. Any key you put there applies to every project, and a project's own `hive.yml` overrides it key by key. `hive doctor` shows where each setting came from (global or project). `hive lead`, `hive setup` and `hive doctor` fold an existing `~/.hive/config.json` into the new file and keep a copy of the original.
- A new `/hive:profile` skill in the Claude Code plugin interviews you about how you work with agents, then creates a hive profile or edits one you already have. It recommends the simple or orchestration profile from your answers, can draw your flows as a Mermaid diagram, and offers recipes for common problems such as two test runs sharing one database.
- `agent_spawn` takes `read_only: true`. The worker cannot write files or run mutating shell commands, but it can still use hive's tools, so it can write a plan to a pad. It suits planning or review workers. Only an effort flag may be passed alongside it, and `agent_resume` keeps the mode.
- `agent_resume` restores the model and extra arguments a worker was spawned with, instead of starting it on the defaults.
- A codex worker's hive MCP server now receives the worker's hive identity and data directory. Before this, a codex worker in a directory outside its project could register a new project, or write to the default store when you ran hive with a different one.
- Nested codex runs inside a hive codex worker, such as `codex exec`, can call hive's tools. Every codex home hive generates now pre-approves hive's own MCP tools, so the call no longer fails with "approval policy is never".
- Every hive tool declares MCP tool annotations (read-only, destructive, idempotent, open-world), so clients can see what a tool does before calling it.
- A migration that fails for a reason other than a busy store now names the failing migration and the SQL error. It no longer tells you to look for a stuck hive process.
- An idle wake that was ready when its worker went idle, but was held past its max wait (for example while your pane showed a dialog), is no longer labelled "max wait reached".
- `review_tags` is retired. A `hive.yml` that still sets it gets a warning asking you to remove it, and nothing else changes.

## 1.2.2 - 2026-09-24

- The build-changed notice now reaches Claude Code. Claude Code shows the model only the structured part of a tool result for tools that declare an output schema, so the notice that 1.2.0 added as extra text was hidden, and the lead wake was the only place it appeared. The notice now also rides in the result as an optional `hive_notice` string. The same fix applies to the notice hive gives when it registers a new project for your working directory.
- hive describes itself the same way everywhere: the README, the npm package, `hive --help` and the MCP help now say "Run a crew of Claude Code and Codex workers from one lead session". CONTRIBUTING.md now says which harnesses hive supports and why.

## 1.2.1 - 2026-09-24

- A running hive session now picks up a repaired build stamp. If the stamp file on disk was unreadable and you fixed its permissions, the build-changed notice used to keep reporting it as unreadable until you restarted the session. It now reads the stamp again.

## 1.2.0 - 2026-09-23

- `hive upgrade` updates hive in one command. On a global npm install it installs the latest `@cmgmyr/hive`, re-pins the `hive` command using the new install's own setup, and prints the exact fix for any Claude Code or Codex MCP registration that still points at the old install. It never edits those tools' config files. In a git checkout it prints the pull, install, build and setup steps, and runs them only with `hive upgrade --run`. `hive upgrade --check` previews without changing your install.
- `hive --version --check` asks npm for the latest published version and tells you whether you are current. `hive --version` and `hive doctor` then show an update line when a newer version exists. `hive doctor` refreshes that answer itself at most once a day, and only in an interactive terminal. This is the one network request hive makes, always through your own `npm`, never from the MCP server, hooks or scheduler. Set `HIVE_NO_UPDATE_CHECK=1` to turn it off.
- A running hive session now notices when the hive build on disk has changed since it started, after a rebuild or an upgrade. The next hive tool result says which build it loaded and which is on disk, and a lead also gets one wake with the same sentence. Restart that session, or reconnect hive in `/mcp`, to pick up the new build. Sessions started before 1.2.0 cannot notice anything, so restart every hive session once after upgrading to 1.2.0.
- `hive init` writes commented `agents:` and `dashboard:` examples, and `hive.example.yml` and the docs now list every top-level `hive.yml` key.

## 1.1.0 - 2026-09-23

- `hive doctor` warns when your shared store's schema is ahead of this build, which means a newer hive has already migrated it. `hive statusline` shows `store ahead (update hive)` in the same case. Upgrade that install before you rely on it. The warning does not change `hive doctor --strict`'s exit code.
- `hive statusline` can show a lead how many turns its session has taken. Pipe Claude Code's statusline JSON to it, for example `printf '%s' "$input" | hive statusline`, and a lead's line gains `turns N`. Set `lead_turn_budget: {warn: 300, stop: 600}` in `hive.yml` to colour it amber and red at your own thresholds. Workers never show it.
- `agent_list` pages its closed-agent listing: newest first, 20 by default and at most 100, with a `before_id` cursor for the next page. A long-lived project no longer returns hundreds of closed workers in one call.
- The README demo shows the whole loop: finished workers stay on screen as idle, and the lead asks what to work on next.
- Every Mermaid diagram in the docs renders, and CI now checks that they do.

## 1.0.0 - 2026-09-22

The first public release of hive, a local MCP server and CLI for shared memory and visible worker sessions.

- Run Claude Code and Codex workers together on one project.
- Nothing leaves your machine: no daemon, no network, one SQLite file.

Install it globally with `npm install -g @cmgmyr/hive`.
