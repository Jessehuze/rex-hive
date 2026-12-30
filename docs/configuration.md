# Configuration

Environment variables, mostly for advanced or automated setups. Everyday use needs none of these.

## Everyday

| Variable | Purpose |
|---|---|
| `HIVE_DATA_DIR` | Where the database lives. Default `~/.hive` |
| `HIVE_PROJECT_LOCK` | Set to `1` to reject all cross-project access in this session (set automatically for workers) |
| `HIVE_BIN_DIR` | Where `hive setup` writes and checks the dispatcher shim. Default `~/.local/bin` |
| `HIVE_SPAWN_PLACEMENT` | `split` (panes) or `window` (tabs) for new workers. Default `split` |
| `HIVE_SPAWN_READY_MS` | How long `agent_spawn` waits for a worker's prompt box. Default `45000` |
| `HIVE_EDITOR` | External editor for `hive pad <name> --edit` |
| `HIVE_NO_UPDATE_CHECK` | Set to `1` to disable npm update checks from `hive --version --check`, `hive doctor`, and `hive upgrade` (upgrade then refuses to install) |
| `HIVE_BACKUP_KEEP_LAST`, `HIVE_BACKUP_KEEP_DAILY_DAYS`, `HIVE_BACKUP_STALE_DAYS` | Snapshot retention and staleness tuning |
| `HIVE_CODEX_ROLLOUT_KEEP_DAYS` | Legacy fallback for archived Codex rollout retention when the global key is absent or `null`. Codex worker servers do not receive this variable. Default `30`; `0` keeps them forever |

## Global defaults

`<HIVE_DATA_DIR>/hive.yml` holds machine-wide defaults for project configuration. `HIVE_DATA_DIR` defaults to `~/.hive`, and hive resolves this path when it reads or writes the configuration. A project `hive.yml` still belongs at the checkout root. Effective values come from built-in defaults, then the global file, then the project file.

```yaml
# ~/.hive/hive.yml, or $HIVE_DATA_DIR/hive.yml
lead: claude --model sonnet
dashboard: true
agents: [claude, codex]
codex_rollout_keep_days: 90
vars:
  repo: acme/service
  check: npm run lint && npm run build
```

```yaml
# project hive.yml
lead: claude --model opus
dashboard: false
agents: [claude]
vars:
  repo: acme/checkout
  ticket: OPS
```

The project lead, dashboard setting, and agents list replace their global values. The `vars` map merges by key, so the project replaces `repo`, keeps the global `check`, and adds `ticket`. `hive doctor` shows each effective value and its source, for example `config lead: "claude --model opus" (source: project)`, `config dashboard: false (source: project)`, and `config vars.check: "npm run lint && npm run build" (source: global)`. It lists each `vars.<key>` separately; a removed inherited var appears as `null` with the source that removed it.

`codex_rollout_keep_days` is a global-only key because archived rollouts belong to the data store, not one project. Set it to a non-negative safe integer. `0` keeps every archive. If the key is absent or `null`, hive uses `HIVE_CODEX_ROLLOUT_KEEP_DAYS` when it is a valid non-negative integer, then falls back to `30`. An invalid key or an unreadable or invalid global `hive.yml` stops rollout deletion until you fix the file. Hive reads this setting at each hourly sweep, so a change reaches running servers built with this behavior on their next sweep. Restart older hive servers after upgrading; an older build still uses its own environment value or the 30-day default. `hive doctor` reports the effective period and source, and warns when an environment-only value will not reach Codex workers.

For scalar and list keys, an absent project key inherits the global value and an explicit project value replaces it. An explicit `null` clears nullable values such as `lead`, `placement`, `layout`, `profile`, `context_checkpoint_percent`, and `lead_branches` back to their built-in behavior. `hive doctor` prints the null sentinel and its source; it does not print the consumer's fallback value:

| Key | Doctor prints | Runtime meaning |
|---|---|---|
| `lead` | `null` | Run the default `claude` command. |
| `placement` | `null` | Use `window` when `HIVE_SPAWN_PLACEMENT=window`; otherwise use `split`. A project or global `placement` value takes precedence over this environment variable. |
| `layout` | `null` | Use `tiled`. |
| `retile` | `null` | On Rex, re-tile the lead's tab after each split change, the same as `true`. tmux ignores the key. |
| `profile` | `null` | No profile is active. |
| `context_checkpoint_percent` | `null` | Context checkpoint notices are disabled. |
| `lead_turn_budget` | `null` | No lead turn budget thresholds are active. |
| `agents` | `null` | Allow Claude only. An empty list has the same effect. |
| `lead_branches` | `null` | Use `main` and `master`. An empty list disables kickoff. |
| `first_message` | `null` | Send no first message. hive ships no default text. An empty string (`""`) also sends none, and so does a blank value (`first_message:`); a project value that is empty or blank silences a global message, unlike the other keys, where `null` clears back to the built-in. |
| `dashboard` | `false` | Dashboard generation is disabled; a YAML `null` also resets it to `false`. |
| `lead_sidebar` | `true` | A Claude lead loads the bundled crew mod; `false` disables it, and YAML `null` resets to `true`. Restart the lead to apply a change. See [Crew sidebar](crew.md). |
| `quiet_messaging` | `true` | Wakes and workers' messages use the Claude lead's message socket; `false` keeps them typed, and YAML `null` resets to `true`. See [Quiet messaging](projects.md#quiet-messaging). |

`first_message` is the text a lead receives as its first turn, and a lead gets one only when a project or global `hive.yml` sets it. `hive lead` passes it on the harness command line (after `--`, for claude and codex), only where the session-start kickoff would fire (a hive.yml, an installed profile, and a lead branch), keeps it out of the command hive records for the lead pane, sets `HIVE_LEAD_FIRST_MESSAGE_SHA` in the pane, and the SessionStart hook then leaves `initialUserMessage` out so the lead never gets it twice. A plain `claude` session in a lead checkout still gets it through the hook, using the same resolved text. The value must be a string; any other type warns and is ignored. It reaches the lead's prompt with no trust gate, for the same reason `vars` does. `hive kickoff --explain` prints which layer supplied it (`project`, `global`, `unset`, or `empty`).

An example for a profile whose runbook has a morning triage section:

```yaml
first_message: "Start with morning triage. Run `hive runbook` for this project's standing process, then reconcile the state hive just injected against what is really there and report it in a few lines. Confirm today's plan with me before dispatching anything."
```

In `vars`, a null leaf removes only that inherited key; `vars: null` resets the map to empty, while `vars: {}` adds nothing and keeps inherited values. A project `lead_turn_budget` pair replaces the whole global pair, and `null` clears both thresholds. The pair must use positive integer `warn` and `stop` values, with `stop` greater than `warn`.

With a valid `lead_turn_budget`, `auto_handoff` defaults to true. Set it to false to stop hive starting a handoff on its own (a lead can still run `hive lead-handoff` itself), for example `lead_turn_budget: {warn: 300, stop: 600, auto_handoff: false}`. A value other than `true` or `false` warns and leaves automatic handoff off. Hive ships no built-in turn budget. At `warn`, hive waits for a quiet moment, then sends the lead a request to write the `hive-lead-handoff` pad and run `hive lead-handoff`. At `stop`, hive also holds automated wakes and messages to the lead so a quiet moment can arrive; a hold that lasts 15 minutes is released and the status line shows `handoff blocked: <reason>`. After a short grace period with no human input, hive restarts the lead's pane with a fresh session that receives the pad in full. The hold during grace ends 15 minutes after grace began. Any human prompt, or unsubmitted text in the lead's input box, postpones it, and live background work in the session prevents it, except artifact live-update monitors, which the successor is asked to re-watch. While live background tasks hold a handoff, hive tells the lead which ones it waits on. The store holds a lead's wakes for every hive build, old ones included. Restart every hive MCP server for the project after upgrading, so every server honours the holds on messages to the lead.

The keys shared between the two YAML files are `lead`, `placement`, `layout`, `terminal`, `workers`, `retile`, `profile`, `agents`, `lead_branches`, `first_message`, `context_checkpoint_percent`, `lead_turn_budget`, `dashboard`, `lead_sidebar`, `quiet_messaging`, and `vars`. `processes` and `completion_gate` are project-only because each command needs the project's trust approval. If the global file contains either key, including a null value, doctor warns with the global file path and ignores it. See [project commands](projects.md#todo-completion-gate) for the completion gate's format and behavior. `attach`, `autoAttach` and `codex_rollout_keep_days` are global-only; project occurrences warn and are ignored. Set `attach` and `autoAttach` with `hive setup --attach <mode>` and `hive setup --auto-attach <mode>`, which preserve YAML comments and ordering. Doctor shows their source too. `HIVE_ATTACH_MODE` overrides global `attach`, and `HIVE_AUTO_ATTACH` overrides global `autoAttach`; `HIVE_SPAWN_PLACEMENT` remains below project and global `placement` values. `terminal` resolves `HIVE_TERMINAL`, then the project value, then the global value (set it with `hive setup --terminal tmux|rex`), then `tmux`; an unknown value warns and is ignored.

When a key is absent from global `hive.yml`, legacy `config.json` can still supply `attach` or `autoAttach` until migration runs. `hive lead`, `hive setup`, and `hive doctor` migrate those settings once into global `hive.yml`; MCP reads never migrate or write files. Existing YAML keys, including null, win. Hive renames the original bytes to `config.json.migrated`. To reverse the migrated attach settings, remove their keys from global `hive.yml` and rename the archive back to `config.json` in the same data directory. A changed global lead command still needs approval for each project that uses it.

## Harness usage limits

Usage-limit handling has no configuration key. Hive reads only the target's locally owned transcript or Codex rollout plus its pane, holds due wakes and submitted messages, and refuses a new spawn, fork or resume on the same project's same harness with a retry time. A known reset releases after a 60-second grace period. An unknown reset releases after six hours from its first observation. Codex workers with a known reset get one `continue` after the reset when their pane still shows the limit and the worker has received an assignment. Hive makes no usage-service request. Restart hive MCP sessions after upgrading so older schedulers cannot type into a limited pane.

See [project configuration](projects.md#project-commands-hiveyml), [profiles](profiles.md#profiles-standing-instructions-across-projects), and [dashboard settings](dashboard.md#enable-it) for the project-specific examples.

## Set by hive or for tests

| Variable | Purpose |
|---|---|
| `HIVE_PROJECT_PATH` | Set automatically by `agent_spawn`; guards a worker's project pin |
| `HIVE_CONTEXT_CHECKPOINT_PERCENT` | Hive sets this on worker processes from `hive.yml`'s `context_checkpoint_percent`. You do not set it by hand. |
| `HIVE_LEAD` | Set automatically by `hive lead`, so its session-start hook still fires |
| `CLAUDE_CODE_AUTO_CONNECT_IDE` | Claude Code's own variable. Hive sets it to `false` in every Claude worker's pane at spawn, fork and resume, overriding any value the tmux server inherited, so a worker started from an editor's terminal does not connect to the editor and show its active file as a chip in the prompt box (which can make `agent_send` refuse to type; see [troubleshooting](troubleshooting.md)). The lead's launch is unchanged, and Codex workers get nothing |
| `HIVE_ALLOW_DEFAULT_STORE` | Set to `1` to let a non-hive process open the real store |
| `HIVE_AUTO_ATTACH`, `HIVE_ATTACH_MODE` | Testing overrides; use `hive setup --auto-attach` / `--attach` instead |
| `HIVE_TMUX_TIMEOUT_MS` | Raise (never lower) the bound on a tmux call before hive treats it as unknown. `hive doctor` reports it when set, since a knob that shortens a safety bound must not sit in an environment silently |
| `HIVE_REX_TIMEOUT` | Testing override for the `--timeout` hive passes to every `rex` call, as a duration such as `1s`. Default `10s`; a longer value is clamped to `60s`, and one that is not a positive duration falls back to the default. hive kills a `rex` process that runs 2 seconds past it |
| `HIVE_WAIT_FOR_PORT_TIMEOUT_MS` | Testing override for how long `hive start` waits for a Rex process's `wait_for_port`, in milliseconds. Default and ceiling `60000` |
| `HIVE_SCHEDULER_INTERVAL_MS` | Testing override for how often the MCP server's scheduler ticks. Default `3000`. A value that is not a whole number from `100` to `2147483647` is ignored and the default is used |
| `HIVE_TEARDOWN_SIGHTING_MAX_AGE_MS` | Testing override for how recent a tmux sighting must be before a crew-teardown record may call its window `observed`. A 15-second bound cannot expire inside a test. CLAMPED to the default, so it can only ever shorten the bound: unlike `HIVE_TMUX_TIMEOUT_MS` no value of it can weaken a claim, because lengthening it would buy an `observed` the process did not earn |
| `HIVE_PTY_HEADROOM_JSON`, `HIVE_PTY_PS_ROWS_JSON`, `HIVE_ORPHAN_SCRATCH_JSON` | Testing overrides for `hive doctor`'s pty escalation: inject a full headroom reading, `ps` rows, or an orphaned-scratch-server struct instead of shelling out, to test the safety-margin crossing deterministically |
