# buildd runner

The standalone worker that claims and executes buildd tasks. Install with:

```bash
curl -fsSL https://buildd.dev/install.sh | bash
exec $SHELL
buildd login        # or: buildd login --device, on a machine with no browser
buildd              # or: buildd service install, to run it in the background
```

Windows, from any shell (PowerShell, cmd, Git Bash):

```powershell
powershell -ExecutionPolicy ByPass -c "irm https://buildd.dev/install.ps1 | iex"
```

Native Windows Claude has no built-in sandbox. For protected Claude work, run
both the runner and Claude inside WSL2: follow [WSL2 setup](WSL2.md). From a
current source checkout in PowerShell, `bun run wsl:setup [--distro Ubuntu]`
probes prerequisites without installing or changing host security settings.
Detecting WSL on Windows does not confine a native Windows Claude process.

This installs Bun, a sparse
clone of this repo under `~/.buildd`, headless Chromium, and the `buildd`
launcher at `~/.local/bin/buildd`.

**Only using buildd from your own Claude Code, Codex or Cursor?** You don't need
the runner. The client-only install checks out just `buildd login`, `buildd
install` and the agent plugin, with no `bun install`, no Chromium and no service:

```bash
curl -fsSL https://buildd.dev/install.sh | bash -s -- --client
exec $SHELL
buildd install --global   # the installer already ran buildd login if you weren't logged in
```

Nothing runs buildd tasks on that machine; `buildd` on its own says the runner
isn't installed. Run the installer again with `--client` to update it, or
without it to add the runner in place. `--client` over a full install changes
nothing (the full install already has everything).

The runner is headless: it serves no local page unless started with
`buildd --debug` (http://localhost:8766), and without a login it idles, so
`buildd login` comes first. Running `buildd` on its own starts the runner in
the foreground: a
restart-on-update loop that re-execs itself whenever the self-updater applies
a new version (exit code 75), and otherwise keeps running until you close the
terminal. See `docs/testing.md` and `docs/specs/runner-liveness.md` for the
update/heartbeat contract.

## Pointing at another buildd server

The runner and `buildd login` talk to `https://buildd.dev` unless told
otherwise. For a self-hosted server or a local one, log in against it:

```bash
buildd login --server https://buildd.example.com
buildd login --server http://localhost:3000 --device   # no browser on this machine
```

The login saves the server next to the API key in `~/.buildd/config.json`
(`builddServer`), and the runner reads it from there, so `buildd` and
`buildd service install` need no flag afterwards. To check: `buildd status`.

`BUILDD_SERVER` overrides the saved server for the runner process only, which
is handy for a one-off run or a container:

```bash
BUILDD_SERVER=https://buildd.example.com buildd
```

`buildd login` does not read `BUILDD_SERVER`; pass `--server` to it. The API
key belongs to the server that issued it, so after switching servers run
`buildd login --server …` again.

## Running as a service

`buildd` on its own is foreground-only — closing the terminal (or logging
out, or rebooting) stops it. `buildd service` registers the same launcher
loop as a per-user background service that starts at login and survives
reboots, without ever running as root:

```bash
buildd service install     # register + start
buildd service status      # is it running?
buildd service logs         # tail stdout/stderr
buildd service uninstall   # remove it
```

The installer offers this at the end automatically — answer the prompt, or
install non-interactively with `--service`:

```bash
curl -fsSL https://buildd.dev/install.sh | bash -s -- --service
```

What `service install` does, per platform:

| Platform | Mechanism | Files |
|---|---|---|
| macOS | a `launchd` LaunchAgent (`RunAtLoad` + `KeepAlive`) | `~/Library/LaunchAgents/dev.buildd.runner.plist` |
| Linux | a `systemd --user` unit (`Restart=always`) | `~/.config/systemd/user/buildd-runner.service` |
| Windows | a Scheduled Task (at your logon, limited token, restart on failure, no console window) | task `buildd runner`, defined by `~/.buildd/service/buildd-runner.xml` |

Logs land in `~/.buildd/logs/stdout.log` and `~/.buildd/logs/stderr.log` (or
under `$BUILDD_HOME/logs` if you've overridden `BUILDD_HOME`).

**Linux only:** a `systemd --user` service normally stops when you log out.
To keep it running across reboots even before you log back in:

```bash
loginctl enable-linger $USER
```

`buildd service install` prints this reminder; `buildd service status` warns
if linger isn't enabled yet.

On Windows the installer asks the same question at the end. For a scripted
install that registers the service without asking, set `BUILDD_SERVICE=1` in
your shell before the one-liner (inside its quotes the outer shell would expand
`$env:` first):

```powershell
$env:BUILDD_SERVICE=1; powershell -ExecutionPolicy ByPass -c "irm https://buildd.dev/install.ps1 | iex"
```

From cmd: `set "BUILDD_SERVICE=1"` first, then the same one-liner.

**Windows only:** `buildd service uninstall` (or a stop from Task Scheduler)
ends the runner at once, so its agents get no window to pause first.

Either way, the service always runs **as the installing user** — never
root/Administrator/SYSTEM — and it keeps the exact same self-update behavior
as the foreground loop: an update still exits 75, and the service supervisor
(not the launcher's own `while` loop) brings it back up for anything else,
e.g. a real crash.

## Model login on the runner machine

The runner gives its agents its own machine's Claude login. Two ways to set
one up, both as the user the runner runs as:

- **`claude login`** (interactive). Run it once on the machine. The Claude CLI
  keeps the login under `$HOME` (`~/.claude/.credentials.json` on Linux, the
  login keychain on macOS) and refreshes it itself.
- **`claude setup-token`** (headless). Run it anywhere you can open a browser,
  and put the printed value in the runner's environment as
  `CLAUDE_CODE_OAUTH_TOKEN`. It is a long-lived token with no refresh, so it
  suits servers and containers.

The machine's own login is used whenever present, with no switch.
The `personal_only` team policy keeps it away from tasks that must use the
requester's own key (`runnerLocalAllowed: false`).

`BUILDD_MODEL_AUTH_SOURCE=runner` ("runner-managed", no automatic paid
fallback) makes your own `claude login` / `CLAUDE_CODE_OAUTH_TOKEN` the only
Claude Coding auth unless a paid route was deliberately selected: the team's
agent model endpoint, this runner's `LLM_PROVIDER`, or an `ANTHROPIC_BASE_URL`
you set. A stored team API key, an inherited `ANTHROPIC_API_KEY` /
`ANTHROPIC_AUTH_TOKEN` and any server-delivered seat are not used. With no login
and no selected route the run does not start ("No coding authentication
available") and claims back off; it never retries on a paid key. The default
(unset or `auto`) is unchanged. Not applicable to Codex, Chat/inference calls
or hosted runners. buildd checks that a login is present, never that it is
valid. Server-side claim deferral and the Codex backend failover are not
covered here.

A metered key or endpoint the team configured still applies: a delivered
`ANTHROPIC_API_KEY` fills that variable when the machine has not set it, and a
team agent model endpoint or a non-Anthropic `ANTHROPIC_BASE_URL` replaces the
login (a login is never sent to a third-party host).

Per setup:

| Where the runner runs | What to do |
|---|---|
| Your own Mac or Linux box, in a terminal | `claude login`, then start `buildd`. Or `export CLAUDE_CODE_OAUTH_TOKEN=...` in the shell that starts it. |
| macOS service (`buildd service install`) | `claude login` as the same user; the LaunchAgent runs as you and sees the keychain login. |
| Linux service (`systemd --user`) | `claude login` as the same user, or put the token in a file only you can read and point the unit at it: `install -m 600 /dev/null ~/.config/buildd/seat.env`, write `CLAUDE_CODE_OAUTH_TOKEN=...` into it, then `systemctl --user edit buildd-runner` and add `[Service]` / `EnvironmentFile=%h/.config/buildd/seat.env`, then `systemctl --user restart buildd-runner`. |
| Coder, Docker or a similar container | Set `CLAUDE_CODE_OAUTH_TOKEN` in the container or workspace environment the runner process inherits (a workspace parameter or secret, not a file baked into the image), and restart the runner. |

Check which login a worker used in its log: `Claude login: this machine's own
login (...)`. The token value is never logged, and it is redacted from
milestones, error traces and evidence like any other credential.

### Codex (ChatGPT) login

The same rule covers Codex tasks. Run `codex login` on the runner machine as
the runner's user. The runner finds it in `$CODEX_HOME` if that is set, and in
`~/.codex` otherwise, so no extra environment is needed. Each Codex worker
keeps its own Codex home (config, sessions). Its `auth.json` is a link to your
login, so the CLI's token refreshes land in your file and do not go stale in a
copy. A credential buildd delivers is never written through that link.

The machine's Codex login is used when present. Without one, a delivered
OpenAI API key is used. The `personal_only` policy keeps the machine login
away from the agent. The log line `Codex login: this machine's own` confirms
which login ran.

A ChatGPT login rotates its refresh token on every use. Several Codex workers
refreshing at once can sign each other out. Keep the runner at one concurrent
Codex task per login, or give Codex a team OpenAI API key.

## CLI reference

| Command | Purpose |
|---|---|
| `buildd` | Run the worker in the foreground |
| `buildd login` / `buildd logout` | Authenticate / clear the saved API key (`--server <url>` for a server other than buildd.dev, `--device` without a browser) |
| `buildd status` | Show login status |
| `buildd service install\|uninstall\|status\|logs` | Manage the background service (macOS/Linux) |
| `buildd init <workspace-id>` | Write a per-repo `.mcp.json` for Claude Code |
| `buildd workspace list\|status\|link\|index` | Add a repo to buildd and get it indexed without calling the API by hand: `list` workspaces with their repo and knowledge switches, `status <ws> [--wait]` for chunks, code index and the last ingest per repo, `link <ws> <owner/repo>`, `index <ws> [--code\|--docs\|--off]`. `<ws>` is an id, name or repo; `--json` on every subcommand |
| `buildd install --global` | Register the buildd MCP server for your workspace folders only, across every team you are in (per folder in `~/.claude.json`; a folder in a team your login key can't reach signs in with OAuth instead; a repo with its own buildd `.mcp.json` is left alone), and install the session presence hooks + skill for every detected client (Claude Code, Codex, Cursor) — see `plugin/README.md` |
| `buildd install --here` | Register the buildd MCP server for the current folder, workspace or not (e.g. to set up a new workspace) |
| `buildd install --global --everywhere` | Register it for every Claude Code session instead |
| `buildd install --global --oauth` (or `--here --oauth`) | Same folders, with no key on disk: Claude Code signs you in in the browser the first time and you pick the workspaces the connection reaches. The connection **acts as you**. On a server that does not offer one connection across workspaces yet, each folder signs in to its own workspace instead. Opt-in for now |
| `buildd install --global --as-agent` (or `--here --as-agent`) | The same sign-in, but the connection **acts as your agent**, not as you. Use it on a shared or remote machine |
| `buildd install --global --status` | List every buildd MCP entry in `~/.claude.json`: whether it uses the key or OAuth, and for OAuth whether it connects as you, as your agent, or is unknown until signed in (no network) |
| `buildd install [--global] --status` / `--uninstall` | Show or remove only buildd's own hook entries; every other hook is preserved |
| `buildd acp` | Serve the runner already running on this machine to an ACP client, such as T3 Code (see below) |

## Using the runner from T3 Code (ACP)

`buildd acp` makes this machine's runner an [Agent Client Protocol](https://agentclientprotocol.com) agent.
In [T3 Code](https://t3.codes), each buildd run on this machine is a thread. You can watch it, answer its
questions (they appear in T3's own question UI, phone included), steer it, pause or stop it, and start a new
task by typing in a new thread.

The runner still does the work. Sandbox, budgets, roles, MCP config, the PR flow and reporting to buildd are
all unchanged. The bridge only reads the runner's state over its local socket and relays your actions the
way `buildd top` does. Pressing stop in T3 **pauses** the run, so you can resume it.

Add it in T3 Code under **Settings → Providers → Add provider → Show more → Local ACP command**:

| Runner | Executable | Arguments |
|---|---|---|
| macOS / Linux | `buildd` | `acp` |
| In WSL, with T3 on Windows | `wsl.exe` | `-e`, `/home/<you>/.local/bin/buildd`, `acp` |
| Installed before `buildd acp` existed | `bun` | `run`, `~/.buildd/apps/runner/src/acp/main.ts` (in WSL: `wsl.exe -e /home/<you>/.bun/bin/bun run /home/<you>/.buildd/apps/runner/src/acp/main.ts`) |

The launcher is written when buildd is installed, and updates don't rewrite it. An older one cannot pass the
protocol through and says so; the last row works with any install whose runner has updated.

Then, on the provider's card, choose **List sessions**, pick a project and import a run. In a thread:

- **Replying** answers the run's question if it has one, steers it if it is working, or starts a follow-up if it has finished.
- `/watch` follows the run without sending anything. `/pause` and `/stop` do what they say.
- **A new thread's first message** becomes a buildd task in the workspace whose repo matches the project folder, claimed onto this runner.

## Agent identity on buildd

The runner authenticates its own calls (claim, worker updates, heartbeat) with
its API key. The agent session it starts calls buildd with its own credential:
at every session start (fresh, resume, follow-up) the runner mints a per-task
token (`bldt_…`, `POST /api/runner/task-token`, 12h) and the agent's buildd
MCP server (Claude `mcpServers.buildd`, Codex `BUILDD_MCP_BEARER_TOKEN`) uses
that, so each call the agent makes carries its own run's identity. Task tokens
are worker level: a runner on an admin key no longer gives its agents
admin-only buildd actions.

Orchestration sessions are the exception and keep the runner key: tasks with
the `organizer` role, `planning` mode, or a heartbeat check-in
(`context.heartbeat`). They need admin-level actions (`manage_missions`,
`approve_plan`, ...). The runner logs one `[agent-task-token] …
reason=orchestration-role` line for them.

If the mint fails (old server, key without the runner scopes, no signing
secret on the server, network) the session starts anyway on the runner key and
the runner logs one `[agent-task-token]` warning with the reason.

| Variable | Default | Effect |
|---|---|---|
| `BUILDD_AGENT_TASK_TOKEN` | on | `0` keeps the old behaviour: the agent's buildd MCP uses the runner key and no token is minted. |

## Tool calls are decided by policy, not by whoever is watching

Every local tool call (Bash, Read, Edit, Write …) is allowed or refused by the runner's fixed rules
(`src/local-tool-policy.ts`). Those rules refuse runner kills, destructive commands, reads of the
runner's credentials, owner-only GitHub commands and writes to sensitive paths, and allow everything
else.

Sometimes the agent SDK's own safety checks still want a person to approve a call: a path outside
the working directory, a repo's own `ask` rule, or a background subagent's call. The runner refuses
those as well and tells the agent why. Nobody is asked, nothing waits, and the session's settings
are never rewritten. A task that genuinely needs more asks through buildd: a question
(AskUserQuestion), or `request_capability` for a connected provider, which team policy decides and
records.

To get the old *Allow once / Always allow / Deny* prompt back while you move over, set
`BUILDD_PERMISSION_PROMPTS=ask` in the runner's environment.

## What the agent can and cannot reach on a self-hosted runner

The runner key is a runner credential. On a self-hosted runner the runner keeps
it out of everything it hands an agent session:

- **Environment.** The agent's env is built from an allowlist
  (`src/agent-env.ts`); the runner key is not on it. That holds for Codex too:
  the `codex` CLI gets exactly the task env, not the runner's process env. Role
  env that would resolve to the runner key's value is dropped, with a warning
  naming the variable.
- **buildd MCP.** The agent's own `buildd` server carries its per-task token
  (see above). It shadows any `buildd` entry in the operator's
  `~/.claude.json`, so the operator's own entry never reaches an agent session.
- **`${BUILDD_API_KEY}` in a `.mcp.json`.** It never expands to the runner key.
  For a server on this runner's buildd origin (`builddServer`) it expands to the
  agent's buildd credential, the same one its `buildd` entry carries. A server
  on any other host that asks for it is not mounted, and the runner logs one
  warning naming the server and host. It is never expanded inside a URL. The
  documented use, a role's `buildd` entry with `Bearer ${BUILDD_API_KEY}`, is
  unaffected: that name is reserved and the runner's own entry wins.
- **Connector auth.** Assertion-mode connectors are minted with the runner key
  inside the runner process; the agent's MCP entry carries only the exchanged
  access token.
- **Files.** The agent's file tools are refused under `~/.buildd/` and
  `~/.claude.json`. `buildd login` and `buildd install --global` write
  `~/.claude.json` with mode 0600, like `~/.buildd/config.json`.

What remains:

- Orchestration sessions (organizer, planning, heartbeat check-ins), and any
  session whose task-token mint failed, run their `buildd` MCP on the runner
  key. The MCP config, header included, is passed to the agent's CLI process on
  its command line, which the same OS user can read. For every other session
  that header is the per-task token.
- The agent runs as the same OS user as the runner. The runner's own files
  (`~/.buildd/config.json`, and `~/.claude.json` if you used `buildd login`)
  are readable by that user; the file-tool refusals above do not stop a shell
  command. Process-level isolation is the boundary for that: on Linux, the
  bwrap mount allowlist (`BUILDD_SANDBOX_MOUNT_ALLOWLIST=1`, Claude sessions)
  binds neither file into the agent's namespace; otherwise use a hosted or
  container runner, where the runner key never enters the agent's machine.

## For buildd contributors

### Trying the dev build of `buildd top`

The runner always runs the latest production release. To look at the newest
`dev` version of `buildd top` without moving the runner off it, turn the dev
channel on for this machine once:

```bash
buildd config set devChannel on     # saved in ~/.buildd/config.json
buildd top --dev                    # or: buildd top-dev
```

Or allow a single run without saving anything:

```bash
BUILDD_DEV_CHANNEL=1 buildd top --dev
```

It runs unreleased code that may break. Without either opt-in, `buildd top
--dev` downloads nothing and says how to turn it on.

Each run updates a separate copy in `~/.buildd-dev` (set `BUILDD_DEV_DIR` to
put it elsewhere) to the newest `dev` commit, runs `bun install` there only
when the lockfile changed, then opens top from it. The header reads
`buildd dev <commit>` so you can tell it apart. It uses the same login and
server as `buildd top` and watches the same runner.

`~/.buildd`, the runner, its background service and its auto-update are never
touched, and the dev copy only ever runs top: `--dev` on any other command is
refused. If the update fails (no network, say), top opens from the last dev
copy and says it is stale; the very first run needs the network. To go back,
run `buildd top`.

To turn it off, run `buildd config set devChannel off`. If `buildd top --dev`
made `~/.buildd-dev`, it asks once whether to delete it (`y` deletes; any other
answer, or no terminal, keeps it). It never deletes a folder it did not make.
