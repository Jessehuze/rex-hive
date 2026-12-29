# Install details

The npm and source install paths, the Node version and interpreter pin, the session-start plugin, one-time iTerm settings, the status line, registering hive in more than one MCP scope, updating, and uninstalling.

## Install from npm

Install the published package globally, then pin the command to the Node interpreter you used. `hive setup` prints registration commands when it finds a stale hive registration or a missing hive entry alongside existing MCP servers. On a fresh config without an `mcpServers` block, it prints no registration line, so use the command below for the first registration.

```bash
npm install -g @cmgmyr/hive
hive setup
brew install tmux
claude mcp add --scope user hive -- "$(command -v node)" "$(npm root -g)/@cmgmyr/hive/dist/index.js"
ln -s "$(npm root -g)/@cmgmyr/hive/claude-plugin" ~/.claude/skills/hive   # optional: session-start kickoff
hive doctor
```

Put `~/.local/bin` on your PATH below your version manager's block. See [Node version and the interpreter pin](#node-version-and-the-interpreter-pin) for why the order matters.

## From source

Clone the repository when you want to work from source:

```bash
git clone https://github.com/cmgmyr/hive.git hive && cd hive
npm install
npm run build
npm link             # puts the hive command on your PATH
hive setup           # pins that command to one interpreter
brew install tmux
claude mcp add --scope user hive -- "$(command -v node)" "$(pwd)/dist/index.js"
ln -s "$(pwd)/claude-plugin" ~/.claude/skills/hive   # optional: session-start kickoff
hive doctor          # verify: node, ABI, tmux, claude, database, hooks all green
```

## Node version and the interpreter pin

tmux is required for the lead and every worker, because hive runs each agent in a tmux pane. Without it, only the store tools (pads, todos, kv) work.

The required Node range, `^22.14.0 || >=23.6.0`, is `better-sqlite3`'s, not hive's own code's. It is two ranges rather than one floor because a Node-API level starts once per release line: the addon needs Node-API 10, which begins at 22.14.0 on the 22 line and 23.6.0 on the 23 line. Node 23.0.0 through 23.5.0 satisfy a plain "22.14 or newer" and only provide Node-API 9, so they cannot load the addon.

`hive setup` and its printed MCP registration lines use an absolute interpreter for the same reason: hive must not let the working directory pick its own. The addon is N-API, so it loads under any Node in the range above, but a Node version manager (asdf, nvm, volta, fnm, mise, Herd) resolves `node` per directory, and a directory can pin one below that range. Under such a Node hive prints `this Node is too old for better-sqlite3's native addon`, names the Node-API level the addon needs and the level your Node provides, and exits. Pinning is what stops a `cd` from doing that. On Homebrew, setup uses `/opt/homebrew/bin/node` or `/usr/local/bin/node` when that link resolves to the same file as the running Cellar Node; a keg-only formula uses its matching `opt` link. If no link matches, setup keeps the running interpreter path. If you cannot pin an absolute path, see [Managed MCP configurations](#managed-mcp-configurations).

Register the interpreter, not its name. `$(command -v node)` expands once, at registration, to the absolute path of the Node that the MCP server will use. Under Homebrew, it expands to the stable link, such as `/opt/homebrew/bin/node`, which resolves to the same file as the running Cellar Node. A bare `node` is resolved by Claude Code at launch instead, through whatever shim the launch directory pins, so a session started in a repo on a different Node major starts hive's server under that Node, and the server exits with the too-old message above. If you later use a different Node, run setup under it, then run the remove and add lines setup prints.

`hive setup` writes a dispatcher to `~/.local/bin/hive`, and refuses to point it at a build inside a linked git worktree, since worktrees are disposable and the shim breaks the moment its target is torn down (`--force` overrides). When the pinned Node goes away but `cli.js` remains, the shim probes the first `node` on PATH, then `/opt/homebrew/bin/node`, `/usr/local/bin/node` and `/usr/bin/node` with hive's addon probe. It uses the first Node that loads the addon, prints one repair line to stderr and runs the CLI with your original arguments. If none loads the addon, it prints a repair command and exits 127. If `cli.js` is gone, it stops and prints install or checkout repair instructions. Put `~/.local/bin` ahead of any version manager's shims in your shell profile:

```bash
export PATH="$HOME/.local/bin:$PATH"     # below the version manager's block in the file
```

Both lines prepend to PATH, so whichever runs LAST ends up first. Put hive's line below the version manager's, not above it, or the version manager's shim wins and you are back to the failure `hive setup` exists to prevent.

## Codex workers

A worker can run `codex` instead of Claude Code. Two things beyond a plain `claude` worker's requirements:

- The `codex` CLI installed and logged in (`codex login`). A codex worker's per-worker home symlinks its credentials from `~/.codex/auth.json`, so hive needs that file to already exist.
- The project's `hive.yml` opting in: `agents: [claude, codex]` (see [docs/projects.md](projects.md#project-commands-hiveyml)). With no `agents:` key, a project allows `claude` only, and spawning codex, whether through `agent_spawn`'s `harness` parameter or a `command` that resolves to it, refuses with `[agent_spawn:harness-not-allowed]`. Add `codex` to `agents:` and spawn again.

`agents` can also be set as a machine-wide default in `$HIVE_DATA_DIR/hive.yml`. A project list replaces that value. See [global defaults](configuration.md#global-defaults).

A codex worker supports most of the same lifecycle and reporting features, with a few limits:

- `agent_fork` can copy a running or parked Codex session into a new worker. It creates a separate home and copies only the source's completed rollout prefix into it; it never shares the writable home. The fork must run in the source worker's directory. For another directory, spawn a new Codex worker there with a handoff pad. A closed Codex worker cannot be forked after `agent_close` reaps its home. Keep the source parked if you may want to fork it later (`seedCodexFork`, `src/codexHome.ts:125`; `agent_fork`, `src/tools/agents.ts:972`).
- You can park and resume a codex worker when it has a recorded session id and its working directory and Codex home remain available (`supportsResume`, `src/harnesses.ts:234`; `agent_park`, `src/tools/agents.ts:1297`; `agent_resume`, `src/tools/agents.ts:1258`). After a confirmed unexpected pane loss, `hive crew-restore [--dry-run] [--json]` can resume pending workers on their existing rows. A crashed Codex home is retained for seven days from the detected loss, then the janitor reaps it; a deliberate `agent_close` still releases it immediately, and park keeps it (`reapCodexHomeForClosedAgent`, `src/spawn.ts:683`; `reapCodexHome`, `src/codexHome.ts:261`; `resumeWorker`, `src/agentResume.ts:169`). Restart all hive servers after upgrading to get this retention.
- Reaping a Codex home keeps its session rollouts under `<data dir>/codex-rollouts/`. The janitor deletes an archived tree once its newest entry (file or folder) is older than 30 days by default, so retention runs from about when the home was reaped. Set the global `codex_rollout_keep_days` key in [`$HIVE_DATA_DIR/hive.yml`](configuration.md#global-defaults) to change the period, or to `0` to keep them forever. Invalid values or unreadable global config stop deletion. The older `HIVE_CODEX_ROLLOUT_KEEP_DAYS` environment variable is only a fallback, and Codex worker servers do not receive it. Running hive servers on an older build need a restart after upgrade to use the key.
- When a Codex worker hits its usage limit, hive waits for the locally recorded reset. After the reset, it types one `continue` only if the worker has received an assignment and its owned pane still shows the limit (`continueLimitedCodexWorkers`, `src/usageLimit.ts:338`). Codex limit fields are version-sensitive local protocol data. No usage endpoint is queried, and no live limit has been used to confirm the snapshot values.
- `hive doctor` and standing-watch stall notices can report a codex worker stalled when its recorded rollout file is available and stale. They skip it when no readable transcript signal exists (`reportStalledWorkers`, `src/cli.ts:3002`; `noteStalledCrew`, `src/scheduler.ts:2192`; `transcriptStaleness`, `src/scheduler.ts:2103`).
- Context percentages can be read from Codex rollout token-count events when that data is present; unavailable or unreadable rollout data produces no percentage (`readContextFill`, `src/transcript.ts:112-137`; `contextFillField`, `src/tools/agents.ts:557-563`).
- Hive does not inject `.claude/rules/*.md` into Codex workers. Hive passes the worker brief and selected local instruction files to Codex; include a rule in the brief when the worker needs it (`ensureCodexHome`, `src/codexHome.ts:462`).

`agents:` is accident prevention, not a security boundary: the gate matches on the command's basename, so it stops an ordinary spawn, not someone deliberately working around it. See [docs/projects.md](projects.md#project-commands-hiveyml).

## Session-start plugin

Symlink the plugin once per machine, not per project:

```bash
ln -s "$(npm root -g)/@cmgmyr/hive/claude-plugin" ~/.claude/skills/hive
```

A session opened afterward in a project root, on a lead branch, with a profile that resolves, starts with hive's live state already loaded: the board pad, in-flight and dispatchable todos, running workers, and pending wake-ups. See [docs/profiles.md](profiles.md) for what it loads, when it stays silent, and `hive kickoff --explain`.

## One-time iTerm settings

The first time a worker spawns with nobody attached, macOS asks permission for hive to control iTerm; approve it once. This applies under either attach mode: `raw` still opens iTerm, just without control mode.

With the default `auto` attach mode (or `control`), turn all of these on once per machine under Settings > General > tmux:

![iTerm Settings > General > tmux with every box checked: open tmux windows as tabs in the attaching window, automatically bury the tmux client session, use the tmux profile, status bar shows tmux status bar content, warn before pausing, unpause automatically, and mirror the tmux paste buffer to the local clipboard](assets/iterm-tmux-settings.png)

- "Automatically bury the tmux client session after connecting". Without this, every attach leaves an idle gateway window in the background. Don't close that window by hand; closing it detaches the whole session. Bury applies on the next attach.
- "Open tmux windows as tabs in the attaching window". Running `hive` then opens the session as tabs in the window you ran it from instead of spawning a new macOS window.
- "Unpause automatically" under Pausing. Claude sessions stream heavy output, and this keeps a lagging pane from freezing its display. Delivery is unaffected either way; wake-ups and `agent_send` go through the tmux server (or, with quiet messaging on, the default, the lead's own socket), not the display.

None of these apply under `hive setup --attach raw`: iTerm's tmux integration (and its "bury"/"open as tabs" settings) only activates for a `tmux -CC` client, and a raw attach never runs one.

## Status line

`hive statusline` prints a one-line summary (`⬡ hive: 2 agents · 4 todos (2 ready) · 3 pads`) and prints nothing when a project has no live state (no agents, todos, pads, or wake-ups) or is not registered at all, so it is safe to run everywhere. A lead can pipe Claude Code's statusline JSON to it, for example `printf '%s' "$input" | hive statusline`; when that JSON includes `transcript_path`, the lead summary adds its API-response count as `turns N`. Workers and plain shells never print that field. When a wake-up is held, it adds a segment naming the count of every held wake, plus the age and reason for the one it's telling you about - a `typing` hold when there is one, since that's the one you can clear yourself, otherwise the oldest: `2 wakes · 2 held (4m, typing)` means an input box (most likely your own) has unsubmitted text sitting in it, even if an older hold for another reason is also waiting. The other three reasons are `talking` (a message was SENT to this lead in the last five minutes - usually by you - so hive is holding the wake rather than splitting the conversation; unlike `typing`, which is text still sitting unsent, this needs a submitted turn. See [Wake-ups, not polling](daily-driver.md#wake-ups-not-polling)), `needs you` (nothing clears it without running `hive lead` or `wake_cancel`), and `blocked` (waiting on something else to resolve, such as a dialog). If you use a custom status line script, append the block below. Claude Code sends its statusline JSON on stdin, and stdin can be read only once, so the block reuses `$input` when your script already holds the JSON there (the usual `input=$(cat)` at the top). If your script reads stdin some other way, such as `jq` straight off stdin, read it into `$input` first and point `jq` at that instead, or the lead loses `turns N`:

```bash
# Reads stdin only if the script has not already put the JSON in $input.
: "${input=$(cat)}"

# Hive store summary (second line, only inside hive-enabled projects).
if command -v hive >/dev/null 2>&1; then
  hive_line=$(printf '%s' "$input" | hive statusline 2>/dev/null)
  if [ -n "$hive_line" ]; then
    printf '\n%s' "$hive_line"
  fi
fi
```

Use a plain `if`, not `[ ... ] && printf`: as the last command in the script, that pattern exits 1 when the line is empty, and a failing status line command renders nothing at all.

Hive-spawned Claude workers keep your existing statusline command. Their generated settings wrap the effective local project, shared project, or user command, forward its input unchanged, and relay its output. The wrapper records only the model's context window size so hive can report worker context fill. It preserves your refresh interval and display options. Lead sessions keep their existing settings. The optional [worker context checkpoint](projects.md#worker-context-checkpoint) adds a per-tool hook only when your project enables it.

The status line only re-renders on session activity by default. Add `"refreshInterval": 10` to the `statusLine` block in `~/.claude/settings.json` so the counts stay current while the session sits idle:

```json
"statusLine": {
  "type": "command",
  "command": "~/.claude/statusline.sh",
  "refreshInterval": 10
}
```

## Registering hive in more than one scope

`--scope user` makes hive available in every project, which is right for most machines. If you also run another MCP server with similar tool names (`todo_create`, `kv_set`, `lease_acquire`), register per project instead: run `claude mcp add hive -- "$(command -v node)" "$(npm root -g)/@cmgmyr/hive/dist/index.js"` from that project's directory, or use the checkout's `dist/index.js` when you installed from source. Loading two overlapping catalogs in one session invites Claude to write to the wrong store.

Register hive in one scope only. A project-scoped registration shadows the user-scoped one, and `claude mcp list` is the way to catch it: two entries named hive means the project one is what your session is actually running.

## Managed MCP configurations

A managed or shared MCP configuration (for example one pushed by MDM) needs one launch command that is identical on every machine and holds no absolute path. Use this entry:

```json
["npx", "-y", "--package=node@<node-version>", "--package=@cmgmyr/hive@<hive-version>", "hive-mcp"]
```

For example, `["npx", "-y", "--package=node@24.22.1", "--package=@cmgmyr/hive@1.12.1", "hive-mcp"]`. Pick a Node inside the supported range, `^22.14.0 || >=23.6.0`, and pin both versions exactly. Within the Node major you pick, pin its newest patch release, and re-check it when you bump hive. The npm `node` package can lag Node's own releases by a few days, so a fresh security release may not be installable through npx yet.

The `hive-mcp` bin starts with `#!/usr/bin/env node`, so the server runs on the first `node` on PATH, not on the Node that ran `npx`. A bare `npx -y --package=@cmgmyr/hive@<hive-version> hive-mcp` therefore fails in any folder whose version manager pins a Node below the range. The extra `node` package fixes that: `npx` puts its `node` binary first on the PATH of the child process, so the server runs on that Node whatever the folder pins.

Under `npx`, npm exec prepends its own directories to `PATH` for the server process. Worker panes the server spawns start without that prefix, so a worker's shell sees the `PATH` your terminal gave tmux plus whatever its own startup files add (`paneEnvPath`, `src/tmux.ts`). npm exec also exports its settings to the server as `npm_*` variables, plus `INIT_CWD` and `NODE`. When the server is the process that starts the tmux server, hive leaves those out of the environment it hands tmux, so a worker's own `npm` and `npx` read your config instead of the server's (`tmuxWithClientPath`, `src/tmux.ts`). Nothing changes for a server launched any other way.

An absolute path to `npx`, such as `/opt/homebrew/bin/npx`, does not help. The shebang still picks `node` from PATH, and the path differs between Apple Silicon and Intel Homebrew and does not exist without Homebrew Node.

Limits to know about:

- `npx` must be on the PATH your client passes to the server. If a folder pins a Node that is not installed, an asdf or mise shim fails before `npx` runs.
- With npm `ignore-scripts=true`, the `node` package installs no binary. The server then falls back to the PATH `node` and the failure above returns. The `node` package is an extra package that downloads Node through an install script.
- npm 11 refuses to run `npx` in a folder whose `package.json` names another package manager under `devEngines.packageManager`, for example pnpm. It fails with `EBADDEVENGINES` before hive starts. Add `npm_config_force=true` to the server's environment, for example `claude mcp add --env npm_config_force=true ...`; npm then prints a warning and continues. An environment variable leaves the command and its arguments unchanged, so an allowlist that matches only those still accepts the entry. Adding `--prefix=/` to the arguments also works, but it changes the entry and stops npx from reading that folder's `.npmrc`.
- The first launch downloads Node and hive into the npx cache. Later launches reuse the cache, and the addon is a Node-API build, so a cache entry installed under one Node runs under another Node in range.

To bump, change both strings together, because both pins are exact.

`hive upgrade` refuses an npx cache install. If you also want the `hive` CLI, install it separately at the same version with `npm install -g @cmgmyr/hive@<hive-version>`.

## Updating

### Global npm install

Run `hive upgrade` to check the latest published version, install it, and re-pin the command through the new install's own setup. It keeps the interpreter running your current CLI, using Homebrew's stable link when it resolves to that same file. `hive upgrade --check` prints the commands and makes no changes to your install: no install, setup, dispatcher write, MCP config write, or update-cache write. Like other CLI commands, it still opens hive's database.

```bash
hive upgrade --check
hive upgrade
hive doctor --strict
```

An already-current install exits successfully without installing or re-pinning. If npm cannot report a version, upgrade exits with an unknown result and installs nothing. `HIVE_NO_UPDATE_CHECK=1` also prevents the registry query and upgrade. The npm on your PATH must own the running package's global root. If a version manager switched that root, put the npm for this install first on PATH before retrying. Copied installs and npx caches are refused.

Restart every hive MCP server after upgrading before using `lease_acquire` with `wait: true`. Older servers do not read the waiter queue, so mixed builds cannot preserve FIFO ordering.

### From source

`hive upgrade` detects the checkout containing its running `dist/cli.js`, including linked worktrees. By default it prints the recipe. `hive upgrade --check` does the same. Run it only when you want to pull, install, build, and re-pin:

```bash
hive upgrade --run
hive doctor --strict
```

The steps run in the checkout, in this order, and stop on the first failure. The printed recipe names your current absolute interpreter and the new CLI explicitly:

```bash
cd <this checkout>
git pull --ff-only
npm install
npm run build
"<absolute path to the current Node interpreter>" "<this checkout>/dist/cli.js" setup
```

Do not re-pin through bare `hive setup` or ambient `node`: either can select the interpreter you meant to replace. Upgrade runs the explicit interpreter and CLI command above. Setup still refuses to pin a linked worktree without `--force`; use a durable checkout for your installed command. `--run` is only for checkouts and cannot be combined with `--check`.

### Registration drift and recovery

Setup and doctor report interpreter and server-path drift for registrations hive recognises as hive; a renamed registration whose path no longer points at the current hive dist is not detected. They print the exact repair commands for the current install and never edit those tools' configuration files. Each repair is a `mcp remove` command followed by `mcp add`, under `claude` or `codex`. Run the commands shown, then `hive doctor --strict`. Registration drift warns but does not turn a completed upgrade into a failure.

Setup and doctor also warn when a Claude or Codex registration pins a versioned Homebrew Cellar path that a stable Homebrew link resolves to, because the next Node upgrade removes that path. They print the commands that re-register it with the link. Doctor gives the same warning for the pinned `hive` command. This warning alone does not fail `hive doctor --strict`.

If npm fails, the package may be partially changed. Follow the printed install retry and explicit setup command. If setup fails after npm succeeds, the package is new but the dispatcher has not been confirmed re-pinned. Run the printed command naming the absolute interpreter and new `dist/cli.js`, then `hive doctor --strict`. Checkout failures name the failed step and list the remaining steps as not run. Repair that step before continuing.

**Restart every Claude Code or Codex session that has hive loaded after upgrading or completing a repair.** Existing sessions keep running old in-memory code even after the files change, and each one keeps running its own scheduler; [Quiet messaging](projects.md#quiet-messaging) says what an old scheduler does to a repeating wake.

`npm install` deciding a package is up to date is not proof the addon file is still there, and this is measured rather than assumed: delete `node_modules/better-sqlite3/prebuilds/<platform>-<arch>.node`, run a plain `npm install`, and it prints `up to date` without restoring it. The repair is to make npm reinstall the package rather than re-examine it:

```bash
rm -rf node_modules/better-sqlite3 && npm install    # ~1s, no compiler; npm ci does the same for the whole tree
```

`npm rebuild better-sqlite3` also repairs it, and is the wrong tool: with the prebuild gone it does a full source build into `build/Release/`, which works and which hive will load, but it needs node-gyp, Python and a C++ toolchain to reproduce a file the tarball already contains. It is not worth reaching for, because on a healthy tree it accomplishes nothing: the package's own `binding.gyp` makes npm's node-gyp step a no-op whenever a prebuild for the host is present.

Run `hive doctor` last, every time: it is the step that actually verifies the addon, the pin, and the registration agree, rather than assuming the steps above got there.

The plugin symlink is a live pointer too, so the session-start hook and the shipped profile defaults update with the same pull. Files you forked into `~/.hive/profiles/` are yours and are never touched; `hive doctor` tells you when hive's version of one moved.

The new code reaches each entry point at a different time:

- The `hive` CLI picks it up immediately; every invocation is a fresh process.
- New Claude Code sessions pick it up immediately; each session starts its own server from `dist/`.
- Sessions already running keep the old server in memory. Run `/mcp` in that session and reconnect hive, or let it catch up when the session ends. Pulling before you open sessions for the day avoids this entirely.

When developing hive itself, copy `hive.example.yml` to `hive.yml` (gitignored, so your lead command and vars stay yours) and uncomment its `watch: npm run watch` process. That auto-starts the compiler with the session and replaces the manual build step. The restart rules for running sessions still apply.

For project-specific command trust and the optional todo completion gate, see [project commands](projects.md#project-commands-hiveyml).

## Uninstall

Hive touches seven things on a machine; remove them in any order:

```bash
hive status                     # confirm the session name, then end it:
tmux kill-session -t '=hive-main' # every project's windows live in this one session
tmux ls | grep view- || true    # a second terminal's attach opens its own VIEW
                                 # session grouped with hive-main; kill those
                                 # too (or just close their terminals - a view
                                 # destroys itself once its own client detaches)
claude mcp remove hive          # the MCP registration (add --scope user if registered there)
npm uninstall -g @cmgmyr/hive  # the npm install, if you used it
npm rm -g hive                  # the linked hive command, if you used it
rm ~/.local/bin/hive            # the dispatcher hive setup wrote, if you ran it
rm ~/.claude/skills/hive        # the session-start plugin symlink, if you made it
rm -rf ~/.hive                  # database, hooks file, forked profiles, ALL shared state
```

One session holds every project, so this is one `kill-session`, not one per project, but only when nothing else is attached. A window belongs to every session it is grouped with, not only to `hive-main`, so `kill-session -t '=hive-main'` does not tear the windows down while a VIEW session (opened by any other terminal's `hive attach`, `hive lead`, or `hive <project>`) is still holding them; the windows simply keep living under that view until it too is killed or its last client detaches. `tmux kill-server` would take down every tmux session on the machine, including ones that have nothing to do with hive. Sessions also end on their own once their panes exit, so you can skip the first two lines entirely if nothing is running.

Then revoke the automation permission under System Settings > Privacy & Security > Automation (the entry allowing your terminal to control iTerm), and delete the checkout.
