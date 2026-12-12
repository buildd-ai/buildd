#!/bin/bash
set -e

# Colors
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m'

# --service: register the background service non-interactively (for scripted/CI
# installs, e.g. `curl -fsSL buildd.dev/install.sh | bash -s -- --service`).
# Without it, an interactive terminal is asked at the end; a non-interactive one
# (no TTY — piped install with no flag) skips the service and says how to add it later.
#
# --client: buildd for your own Claude Code / Codex / Cursor sessions only
# (`curl -fsSL https://buildd.dev/install.sh | bash -s -- --client`). Checks out
# just what `buildd login` and `buildd install` load, runs no `bun install`,
# downloads no Chromium and offers no service. Running the installer again
# without --client upgrades it in place to the full runner.
#
# --install-bubblewrap: on Linux without bubblewrap, install it with the
# package manager without asking (it needs root; see "bubblewrap offer").
WANT_SERVICE=0
WANT_BWRAP=0
CLIENT_MODE=0
REPAIR_MODE=0
for arg in "$@"; do
  [ "$arg" = "--service" ] && WANT_SERVICE=1
  [ "$arg" = "--client" ] && CLIENT_MODE=1
  [ "$arg" = "--repair" ] && REPAIR_MODE=1
  [ "$arg" = "--install-bubblewrap" ] && WANT_BWRAP=1
done

# Install zstd: apps/runner/src/warm-repo.ts shells out to the real CLI to
# compress/restore the cloud runner's cache tarball, and its unit tests do the
# same to exercise that path for real (no mock) — a sandbox without the binary
# fails those tests even though nothing else here needs it. Best-effort and
# idempotent: a missing package manager or a failed install just leaves those
# tests failing, same as today, rather than aborting the rest of the install.
zstd_userspace_provision() {
  command -v dpkg-deb >/dev/null 2>&1 || return 1
  local work apt_opts
  work="$(mktemp -d)" || return 1
  mkdir -p "$work/lists/partial" "$work/cache/archives/partial" "$work/dl"
  apt_opts=(-o "Dir::State::Lists=$work/lists" -o "Dir::Cache=$work/cache" -o Debug::NoLocking=1)
  if (apt-get "${apt_opts[@]}" update -qq && cd "$work/dl" && apt-get "${apt_opts[@]}" download -qq zstd) >/dev/null 2>&1 \
     && dpkg-deb -x "$work"/dl/zstd_*.deb "$work/root" 2>/dev/null \
     && [ -x "$work/root/usr/bin/zstd" ]; then
    mkdir -p "$HOME/.local/bin"
    install -m 0755 "$work/root/usr/bin/zstd" "$HOME/.local/bin/zstd"
    rm -rf "$work"
    "$HOME/.local/bin/zstd" --version >/dev/null 2>&1
    return $?
  fi
  rm -rf "$work"
  return 1
}

zstd_provision() {
  if command -v zstd >/dev/null 2>&1; then
    return 0
  fi
  case "$(uname -s)" in
    Linux)
      if command -v apt-get >/dev/null 2>&1; then
        if [ "$(id -u)" -eq 0 ]; then
          apt-get update -qq && apt-get install -y -qq zstd
          return $?
        elif [ "${BUILDD_NO_SUDO:-}" != "1" ] && command -v sudo >/dev/null 2>&1 && sudo -n true 2>/dev/null; then
          echo -e "${YELLOW}Using sudo (passwordless) to apt-install zstd. Set BUILDD_NO_SUDO=1 to skip.${NC}"
          sudo -n true 2>/dev/null && sudo apt-get update -qq && sudo apt-get install -y -qq zstd
          return $?
        fi
        # Not root and no passwordless escalation (the usual worker sandbox):
        # fetch the .deb with a user-owned apt state dir, unpack into ~/.local.
        zstd_userspace_provision && return 0
      fi
      ;;
    Darwin)
      if command -v brew >/dev/null 2>&1; then
        brew install -q zstd
        return $?
      fi
      ;;
  esac
  return 1
}

zstd_warn() {
  echo -e "${YELLOW}Warning: zstd not installed — warm-repo compression tests will fail without it.${NC}"
  echo -e "${YELLOW}  Install manually: apt-get install zstd (Linux) or brew install zstd (macOS)${NC}"
}

# --repair: reconcile an EXISTING machine/sandbox without reinstalling the
# runner. Today that means provisioning zstd via the same idempotent path a fresh
# install uses (including the no-root user-space .deb unpack into ~/.local/bin),
# for sandboxes created before install.sh provisioned it:
#   bash apps/runner/install.sh --repair
# Exits 0 when zstd is present afterwards, 1 otherwise. Make sure ~/.local/bin is
# on PATH for the shell that runs the tests.
if [ "$REPAIR_MODE" = "1" ]; then
  export PATH="$HOME/.local/bin:$PATH"
  if zstd_provision; then
    echo -e "${GREEN}zstd available: $(command -v zstd)${NC}"
    exit 0
  fi
  zstd_warn
  exit 1
fi

if [ "$CLIENT_MODE" = "1" ]; then
  echo -e "${GREEN}Installing buildd (client only: login and Claude Code / Codex / Cursor setup, no runner)...${NC}"
else
  echo -e "${GREEN}Installing buildd runner...${NC}"
fi

# --- wsl setup: begin ---
# Inside WSL2 the installer is the Linux half of the guided Windows setup
# (spec a0b82b5d, part 2): packages, a Linux project root, the three logins and
# the WSL confinement check. Every install asks first and a no is honoured with
# the command printed. Outside WSL none of this runs.
# apps/runner/__tests__/unit/wsl-installer.test.ts runs these functions as-is.

# The same evidence isolation-probe.ts's detectHostPlatform takes for linux-wsl.
is_wsl() {
  [ "$(uname -s)" = "Linux" ] || return 1
  [ -n "${WSL_DISTRO_NAME:-}" ] && return 0
  [ -e "${WSL_INTEROP_FILE:-/proc/sys/fs/binfmt_misc/WSLInterop}" ] && return 0
  grep -qiE 'microsoft|wsl' "${WSL_PROC_VERSION:-/proc/version}" 2>/dev/null
}

# A yes/no question on the operator's terminal (BUILDD_TTY, default /dev/tty:
# `curl | bash` makes stdin the script itself). No terminal, an empty answer or
# anything but yes is a no.
wsl_ask() {
  local answer
  [ -t 1 ] && [ -r /dev/tty ] || return 1
  printf "%s [y/N] " "$1"
  read -r answer < "${BUILDD_TTY:-/dev/tty}" || answer=""
  case "$answer" in [yY]*) return 0 ;; esac
  return 1
}

# The packages the WSL runner needs that are not installed, by package name.
wsl_missing_packages() {
  local pair missing=""
  for pair in bubblewrap:bwrap socat:socat git:git curl:curl unzip:unzip; do
    command -v "${pair#*:}" >/dev/null 2>&1 || missing="$missing ${pair%%:*}"
  done
  echo "${missing# }"
}

wsl_packages_offer() {
  local missing elevate=""
  missing="$(wsl_missing_packages)"
  if [ -z "$missing" ]; then
    echo "WSL packages: bubblewrap, socat, git, curl and unzip are installed."
    return 0
  fi
  echo -e "${YELLOW}Missing for a confined runner in WSL: ${missing}${NC}"
  if ! command -v apt-get >/dev/null 2>&1; then
    echo "Install them with your distribution's package manager, then run this installer again."
    return 0
  fi
  if [ "$(id -u)" != "0" ]; then
    if ! command -v sudo >/dev/null 2>&1; then
      echo "As root, run: apt-get update && apt-get install -y ${missing}"
      return 0
    fi
    elevate="sudo "  # used only after the operator's yes below
  fi
  local cmd="${elevate}apt-get install -y ${missing}"
  if wsl_ask "Install them now with '${elevate}apt-get update && ${cmd}' (asks for your Linux password)?"; then
    # shellcheck disable=SC2086 # fixed package names from wsl_missing_packages
    if ${elevate}apt-get update && ${elevate}apt-get install -y $missing; then
      echo -e "${GREEN}Installed: ${missing}${NC}"
      return 0
    fi
    echo -e "${YELLOW}The package install failed. Run it yourself: ${elevate}apt-get update && ${cmd}${NC}"
    return 1
  fi
  echo "Nothing installed. To install them yourself: ${elevate}apt-get update && ${cmd}"
}

# PROJECTS_ROOT entries on a Windows drive (/mnt/<drive>/...). The launcher's own
# detection only looks under $HOME, so an explicit PROJECTS_ROOT is the one way
# a root lands there.
wsl_mnt_roots() {
  local root out=""
  local IFS=','
  for root in ${PROJECTS_ROOT:-}; do
    root="${root#"${root%%[![:space:]]*}"}"
    case "$root" in /mnt/*) out="$out,$root" ;; esac
  done
  echo "${out#,}"
}

# Warns about a project root on a Windows drive and offers ~/code. It never moves
# or copies a repository. $1 is the shell rc file the installer writes PATH to.
wsl_projects_root_check() {
  local rc="$1" mnt
  mnt="$(wsl_mnt_roots)"
  [ -n "$mnt" ] || return 0
  echo -e "${YELLOW}PROJECTS_ROOT is on a Windows drive (${mnt}). Repositories under /mnt are slow from WSL and outside the confinement this runner verifies.${NC}"
  if wsl_ask "Use ~/code (inside Linux) as the project root instead? Your repositories are not moved."; then
    mkdir -p "$HOME/code"
    export PROJECTS_ROOT="$HOME/code"
    if [ -n "$rc" ]; then
      printf '\n# buildd: project root inside Linux (WSL)\nexport PROJECTS_ROOT="$HOME/code"\n' >> "$rc"
      echo -e "${GREEN}Project root is now ~/code (set in ${rc}). Clone your repositories there.${NC}"
    else
      echo -e "${GREEN}Created ~/code. Set PROJECTS_ROOT=\$HOME/code in your shell profile.${NC}"
    fi
  else
    echo "Keeping PROJECTS_ROOT as it is. To change it later: export PROJECTS_ROOT=\$HOME/code"
  fi
}

wsl_claude_logged_in() {
  [ -n "${ANTHROPIC_API_KEY:-}" ] || [ -n "${CLAUDE_CODE_OAUTH_TOKEN:-}" ] || [ -s "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/.credentials.json" ]
}

wsl_codex_logged_in() {
  [ -n "${OPENAI_API_KEY:-}" ] || [ -s "${CODEX_HOME:-$HOME/.codex}/auth.json" ]
}

# Claude, then Codex, then buildd: each skipped when already logged in, each
# the operator's to skip. Nothing is read from or copied out of a Windows
# profile. $1 is the buildd launcher.
wsl_logins() {
  local buildd="$1"
  echo ""
  echo -e "${GREEN}Logins (each stays on this Linux user; buildd stores none of them):${NC}"
  if wsl_claude_logged_in; then
    echo "  Claude: already logged in, skipped."
  elif ! command -v claude >/dev/null 2>&1; then
    echo "  Claude Code is not installed in WSL. Install it with: curl -fsSL https://claude.ai/install.sh | bash, then run: claude login"
  elif wsl_ask "  Log in to Claude now (claude login)?"; then
    claude login < "${BUILDD_TTY:-/dev/tty}" || echo -e "${YELLOW}  claude login did not finish. Run it again later.${NC}"
  else
    echo "  Skipped. Later: claude login"
  fi
  if wsl_codex_logged_in; then
    echo "  Codex: already logged in, skipped."
  elif wsl_ask "  Log in to Codex now (buildd codex login, optional: only Codex tasks need it)?"; then
    "$buildd" codex login < "${BUILDD_TTY:-/dev/tty}" || echo -e "${YELLOW}  buildd codex login did not finish. Run it again later.${NC}"
  else
    echo "  Skipped. Later: buildd codex login"
  fi
  if [ -n "$(buildd_login_source)" ]; then
    echo "  buildd: already logged in, skipped."
  else
    local device=""
    [ -n "${BROWSER:-}" ] || command -v wslview >/dev/null 2>&1 || command -v xdg-open >/dev/null 2>&1 || device=" --device"
    if wsl_ask "  Connect this runner to your buildd account now (buildd login${device})?"; then
      # shellcheck disable=SC2086 # device is empty or the one fixed flag
      "$buildd" login $device < "${BUILDD_TTY:-/dev/tty}" || echo -e "${YELLOW}  buildd login did not finish. Run it again later.${NC}"
    else
      echo "  Skipped. Later: buildd login${device}"
    fi
  fi
  # R-23: the name this runner shows in the dashboard; empty keeps the default.
  local default_name name=""
  default_name="$(uname -n 2>/dev/null || echo wsl)-wsl"
  if wsl_ask "  Give this runner a name (buildd name <name>; default ${default_name})?"; then
    printf "  Name (empty keeps %s): " "$default_name"
    read -r name < "${BUILDD_TTY:-/dev/tty}" || name=""
    if [ -z "$name" ]; then
      echo "  Kept ${default_name}."
    else
      "$buildd" name "$name" || echo -e "${YELLOW}  buildd name did not finish. Run: buildd name <name>${NC}"
    fi
  else
    echo "  Skipped, name stays ${default_name}. Later: buildd name <name>"
  fi
}

# The WSL confinement check with the installed runner, in words. Returns its
# result: the installer installs no service and exits non-zero when it fails.
wsl_verify() {
  local install_dir="$1"
  echo ""
  echo -e "${GREEN}Checking Claude confinement in WSL (isolation-check --verify-wsl)...${NC}"
  if bun --no-env-file run "$install_dir/apps/runner/src/isolation-check.ts" --verify-wsl >/dev/null 2>&1; then
    echo -e "${GREEN}Verified: this runner is on linux-wsl and Claude runs confined by bwrap.${NC}"
    return 0
  fi
  echo -e "${RED}Not verified: Claude would not run confined in this WSL distribution.${NC}"
  bun --no-env-file run "$install_dir/apps/runner/src/isolation-check.ts" 2>/dev/null \
    || echo "Run 'bun --no-env-file run $install_dir/apps/runner/src/isolation-check.ts --verify-wsl' to see the full result."
  echo "Fix the above, then run this installer again. No background service was installed."
  return 1
}
# --- wsl setup: end ---

IN_WSL=0
if [ "$CLIENT_MODE" != "1" ] && is_wsl; then
  IN_WSL=1
  echo -e "${GREEN}Inside WSL2: this installer sets up a runner with Claude confined by bubblewrap.${NC}"
  wsl_packages_offer || true
fi

# Check for bun
if ! command -v bun &> /dev/null; then
  echo -e "${YELLOW}Bun not found. Installing...${NC}"
  # bun.sh is a single host; retry a transient connect failure, and never carry
  # on without bun (the `buildd` launcher execs it, so a bunless install is broken).
  for attempt in 1 2 3 4; do
    curl -fsSL --connect-timeout 15 https://bun.sh/install | bash && break
    [ "$attempt" -lt 4 ] && sleep $((attempt * 5))
  done
  # bun's installer honours BUN_INSTALL; look where it actually put the binary.
  export PATH="${BUN_INSTALL:-$HOME/.bun}/bin:$PATH"
  if ! command -v bun &> /dev/null; then
    echo -e "${RED}Could not install Bun from https://bun.sh/install. Check your network and re-run this installer.${NC}" >&2
    exit 1
  fi
fi

# Install directory
INSTALL_DIR="$HOME/.buildd"
BIN_DIR="$HOME/.local/bin"

# What to install. Defaults to main of the public repo; BUILDD_REF takes a branch
# or a commit SHA (CI's installer smoke test installs the exact commit under
# test). A non-main install still self-updates to BUILDD_BRANCH (default main)
# once the runner is up — set that too to stay on a branch.
BUILDD_REF="${BUILDD_REF:-main}"
BUILDD_REPO="${BUILDD_REPO:-buildd-ai/buildd}"

# Everything the runner loads at runtime: the runner, every workspace package it
# resolves (directly or through @buildd/core), and the root bunfig + preload that
# stub `server-only` for the plain Bun runtime. A workspace dep missing here makes
# `bun install` fail with "@buildd/<pkg>@workspace:* failed to resolve", and
# `set -e` then exits before the launcher is written.
# The root package.json and bun.lock are the repo's own, anchored to the root:
# the install is frozen against that lockfile, so it gets exactly the versions
# the repo pins (with no lockfile, a frozen install resolves fresh from npm).
# Unanchored, `package.json` would also check out every other app's manifest
# and pull their dependencies in. apps/runner/__tests__/unit/install-pinned-deps.test.ts.
write_sparse_checkout() {
  cat > .git/info/sparse-checkout << 'SPARSE'
apps/runner/
packages/shared/
packages/core/
packages/ai-kit/
packages/dispatch-contract/
packages/spec-contract/
scripts/stub-server-only.ts
bunfig.toml
/package.json
/bun.lock
SPARSE
}

# --- client mode: begin ---
# What `install.sh --client` checks out: exactly the files `buildd login` and
# `buildd install` load (they import only runtime built-ins, so no `bun install`),
# the agent plugin they install, and the launcher's server-only preload.
# apps/runner/__tests__/unit/install-client-mode.test.ts derives this list from
# the real import graph and fails when it drifts.
write_client_sparse_checkout() {
  cat > .git/info/sparse-checkout << 'CLIENT_SPARSE'
apps/runner/src/login.ts
apps/runner/src/login-workspaces.ts
apps/runner/src/open-url.ts
apps/runner/src/server-url.ts
apps/runner/src/agent-plugin-install.ts
apps/runner/src/buildd-home.ts
apps/runner/src/claude-json-mcp.ts
apps/runner/src/secure-file.ts
apps/runner/src/launcher-commands.ts
apps/runner/src/workspace-cli.ts
apps/runner/plugin/
scripts/stub-server-only.ts
CLIENT_SPARSE
}

# A full runner install already has everything --client provides. Turning it
# into a client one would delete the runner, so --client leaves it alone.
client_mode_guard() {
  local dir="$1"
  if [ -d "$dir/.git" ] && [ ! -f "$dir/.client-only" ] && [ -f "$dir/apps/runner/src/index.ts" ]; then
    echo -e "${YELLOW}$dir already has the full buildd runner, which includes everything --client installs.${NC}"
    echo "Nothing changed. Use it as is: buildd login, then buildd install --global."
    echo "To update it, run the installer without --client."
    return 1
  fi
  return 0
}

# print_client_next_steps <login source, or "">
print_client_next_steps() {
  local login_source="$1"
  echo ""
  echo "Next:"
  echo '  exec $SHELL              reload your shell so buildd is on your PATH'
  if [ -z "$login_source" ]; then
    echo "  buildd login             connect this machine to your buildd account"
    echo "                           (no browser on this machine? buildd login --device)"
  fi
  echo "  buildd install --global  turn buildd on in Claude Code for your workspace folders"
  echo ""
  echo "This is the client-only install: there is no runner, so nothing runs buildd tasks on this machine."
  echo "Update it by running the installer again with --client. To add the runner: curl -fsSL https://buildd.dev/install.sh | bash"
}

# Log in when there is a terminal to do it on, then say the one thing left.
finish_client_install() {
  echo ""
  echo -e "${GREEN}Installed buildd (client only).${NC}"
  local login_source
  login_source="$(buildd_login_source)"
  if [ -z "$login_source" ] && [ -t 1 ] && [ -r /dev/tty ]; then
    echo ""
    "$BIN_DIR/buildd" login < /dev/tty && login_source="$(buildd_login_source)"
  fi
  print_client_next_steps "$login_source"
}
# --- client mode: end ---

if [ "$CLIENT_MODE" = "1" ] && ! client_mode_guard "$INSTALL_DIR"; then
  exit 0
fi

# The plain Bun runtime has no `react-server` condition, so `server-only` throws
# at module load for anything that transitively imports the DB layer. Bun reads
# bunfig.toml from the cwd only, so the launcher passes the preload explicitly
# rather than depending on where `buildd` is run from.

# Clone or update using sparse checkout (only apps/runner)
if [ -d "$INSTALL_DIR/.git" ]; then
  echo "Updating existing installation..."
  cd "$INSTALL_DIR"

  # Update sparse checkout config (in case it changed, or the mode did)
  if [ "$CLIENT_MODE" = "1" ]; then write_client_sparse_checkout; else write_sparse_checkout; fi

  # Fetch and apply updates (nuke and re-clone if fetch fails — handles corrupted sparse checkouts)
  if git fetch origin "$BUILDD_REF"; then
    git checkout -- bun.lock 2>/dev/null || true  # Discard local lockfile changes
    git read-tree -mu HEAD  # Re-apply sparse checkout to get new paths
    git reset --hard FETCH_HEAD
  else
    echo -e "${YELLOW}Fetch failed — re-cloning from scratch...${NC}"
    cd "$HOME"
    rm -rf "$INSTALL_DIR"
    # Fall through to fresh clone below
  fi
fi

if [ ! -d "$INSTALL_DIR/.git" ]; then
  echo "Cloning buildd (runner only)..."

  # Clean install dir if it exists but isn't a git repo
  [ -d "$INSTALL_DIR" ] && rm -rf "$INSTALL_DIR"

  # Initialize sparse checkout
  mkdir -p "$INSTALL_DIR"
  cd "$INSTALL_DIR"
  git init
  git remote add origin "https://github.com/${BUILDD_REPO}.git"
  git config core.sparseCheckout true

  if [ "$CLIENT_MODE" = "1" ]; then write_client_sparse_checkout; else write_sparse_checkout; fi

  # Fetch and checkout: a branch gets a local branch tracking it, a SHA is detached.
  git fetch --depth 1 origin "$BUILDD_REF"
  if git rev-parse -q --verify "refs/remotes/origin/$BUILDD_REF" >/dev/null; then
    git checkout -B "$BUILDD_REF" "origin/$BUILDD_REF"
  else
    git checkout --detach FETCH_HEAD
  fi
fi

# Client mode is marked so the launcher knows there is no runner; a full
# install over it removes the mark.
if [ "$CLIENT_MODE" = "1" ]; then
  touch "$INSTALL_DIR/.client-only"
else
  rm -f "$INSTALL_DIR/.client-only"
fi

# Register runtime-only files in the local git exclude list so they never appear
# as untracked files in `git status` (and never block the self-update preflight).
# .git/info/exclude is like .gitignore but per-clone and never tracked — it
# survives `git fetch` / `git reset --hard` untouched.
EXCLUDE_FILE="$INSTALL_DIR/.git/info/exclude"
mkdir -p "$(dirname "$EXCLUDE_FILE")"
for pattern in \
  'config.json' 'config.json.bak-*' \
  'history.db' 'history.db-shm' 'history.db-wal' \
  'repos-cache.json' \
  'roles/' 'workers/' 'archive/' \
  'start-runner.sh' '.client-only'
do
  grep -qxF "$pattern" "$EXCLUDE_FILE" 2>/dev/null || echo "$pattern" >> "$EXCLUDE_FILE"
done

# Client mode stops short of the runner: no dependencies, no Chromium.
if [ "$CLIENT_MODE" != "1" ]; then

# Install dependencies, exactly as bun.lock pins them. The root package.json
# stays the repo's own: its "apps/*" and "packages/*" globs match only the
# checked-out directories, and a rewritten one would drop the repo's
# "overrides", which makes bun refuse the lockfile as changed.
cd "$INSTALL_DIR/apps/runner"
bun install --frozen-lockfile

# Bake headless Chromium into the runner at install time.
# This lets agents do visual self-verification without per-task downloads.
# The runner advertises a 'browser' capability once the binary is confirmed present.
# Always through the repo's pinned Playwright (`bun run browser:install`), never a
# bare `bunx playwright`: that resolves whatever version is cached globally, and
# `playwright install` from another version deletes the pinned version's Chromium.
#
# `--with-deps` installs system libraries with apt, which means sudo for anyone but
# root. It is only attempted when that cannot prompt: as root, or with
# passwordless sudo (announced first). Everyone else gets the browser without
# system libs plus the one apt line to run themselves. BUILDD_NO_SUDO=1 opts out.
# --- chromium deps hint: begin ---
# The system libraries a Chromium installed without --with-deps may still need.
# Linux only: macOS needs none, and has no apt.
chromium_deps_hint() {
  if [ "$1" = "Linux" ]; then
    echo -e "${YELLOW}  Ubuntu/Debian: sudo apt-get install -y libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libgbm1 libasound2${NC}"
  fi
}
# --- chromium deps hint: end ---
echo -e "${GREEN}Installing headless Chromium (pinned Playwright)...${NC}"
CHROMIUM_WITH_DEPS=0
if [ "$(uname -s)" = "Linux" ]; then
  if [ "$(id -u)" -eq 0 ]; then
    CHROMIUM_WITH_DEPS=1
  elif [ "${BUILDD_NO_SUDO:-}" != "1" ] && command -v sudo >/dev/null 2>&1 && sudo -n true 2>/dev/null; then
    echo -e "${YELLOW}Using sudo (passwordless) to apt-install Chromium's system libraries. Set BUILDD_NO_SUDO=1 to skip.${NC}"
    CHROMIUM_WITH_DEPS=1
  fi
fi
if [ "$CHROMIUM_WITH_DEPS" = "1" ] && bun run browser:install --with-deps 2>&1; then
  echo -e "${GREEN}Headless Chromium installed successfully${NC}"
else
  [ "$CHROMIUM_WITH_DEPS" = "1" ] && echo -e "${YELLOW}--with-deps failed. Trying without...${NC}"
  if bun run browser:install 2>&1; then
    if [ "$(uname -s)" = "Linux" ]; then
      echo -e "${GREEN}Headless Chromium installed (install system deps manually if launch fails)${NC}"
    else
      echo -e "${GREEN}Headless Chromium installed${NC}"
    fi
    chromium_deps_hint "$(uname -s)"
  else
    echo -e "${YELLOW}Warning: Headless Chromium could not be installed.${NC}"
    echo -e "${YELLOW}  Browser capability will not be advertised. To fix:${NC}"
    echo -e "${YELLOW}  cd $INSTALL_DIR/apps/runner && bun run browser:install --with-deps${NC}"
  fi
fi

fi # end runner-only: dependencies + Chromium

# Create bin directory
mkdir -p "$BIN_DIR"

# Create launcher script
cat > "$BIN_DIR/buildd" << 'LAUNCHER'
#!/bin/bash

# =============================================================================
# buildd launcher
# =============================================================================
# Config is stored in ~/.buildd/config.json (managed by the web UI)
# Env vars override config for CI/Docker use:
#   BUILDD_API_KEY  - API key (overrides config.json)
#   PROJECTS_ROOT   - Project directories to scan
#   BUILDD_SERVER   - Server URL (default: https://buildd.dev)
#   PORT            - Local server port (default: 8766)
#   BUILDD_DEV_DIR  - Where `buildd top --dev` keeps its dev checkout
#                     (default: ~/.buildd-dev). Only top has a dev build.
#
# Every bun call passes --no-env-file: `buildd` runs from whatever folder you
# are in, and Bun would otherwise auto-load that folder's .env — a project's
# API key and server URL would point this runner at someone else's server.
# =============================================================================

# Ensure bun is on PATH (non-interactive shells like Docker CMD, nohup, systemd
# don't source .bashrc, so bun may not be found after auto-update restart)
export PATH="$HOME/.bun/bin:$HOME/.local/bin:$PATH"

# Stubs `server-only` for the plain Bun runtime. Passed explicitly because Bun
# reads bunfig.toml from the cwd only, and `buildd` runs from anywhere.
BUILDD_PRELOAD="$HOME/.buildd/scripts/stub-server-only.ts"

# Client-only install (`install.sh --client`): login and install work, the
# runner is not there.
CLIENT_ONLY=0
[ -f "$HOME/.buildd/.client-only" ] && CLIENT_ONLY=1
client_only_runner() {
  echo "The buildd runner isn't installed: this is the client-only install (buildd login and buildd install for Claude Code, Codex and Cursor)." >&2
  echo "To add the runner, so this machine can run buildd tasks: curl -fsSL https://buildd.dev/install.sh | bash" >&2
  exit 3
}

# Packages: apps/runner/node_modules/* are symlinks into the root node_modules, so
# one missing folder leaves every package dangling and bun dies with a raw ENOENT
# before the runner starts. Repair once (bounded), else say the one command.
RUNNER_PKG_DIR="$HOME/.buildd/apps/runner"
packages_missing() {
  [ -f "$RUNNER_PKG_DIR/package.json" ] || return 1
  for dep in pusher-js zod marked; do
    [ -e "$RUNNER_PKG_DIR/node_modules/$dep/package.json" ] || [ -e "$HOME/.buildd/node_modules/$dep/package.json" ] || return 0
  done
  return 1
}
ensure_packages() {
  packages_missing || return 0
  local marker="$HOME/.buildd/.buildd-package-repair" limit

  # If a bun install is currently running (indicated by .buildd-install.lock with
  # a fresh, live pid), do not start a second install. The lock is written atomically
  # by the TypeScript preflight (apps/runner/src/package-tree.ts) and lives only
  # during the install, so it is never stale by design.
  if [ -f "$HOME/.buildd/.buildd-install.lock" ]; then
    local lock_pid lock_started lock_age_ms now_ms install_timeout_ms
    lock_pid=$(jq -r '.pid // empty' "$HOME/.buildd/.buildd-install.lock" 2>/dev/null)
    lock_started=$(jq -r '.startedAt // empty' "$HOME/.buildd/.buildd-install.lock" 2>/dev/null)
    if [ -n "$lock_pid" ] && [ -n "$lock_started" ]; then
      now_ms=$(date +%s000)
      lock_age_ms=$((now_ms - lock_started))
      install_timeout_ms=$((10 * 60 * 1000))  # 10 minutes (PREFLIGHT_INSTALL_TIMEOUT_MS)
      # If the process is alive and the lock is fresh (guard against backward clock), it's a live install in progress
      if [ "$lock_age_ms" -ge 0 ] && [ "$lock_age_ms" -lt "$install_timeout_ms" ] && kill -0 "$lock_pid" 2>/dev/null; then
        echo "buildd: an update is installing packages in ~/.buildd. Try again in a few minutes." >&2
        return 1
      fi
    fi
  fi

  if [ -z "$(find "$marker" -mmin -10 2>/dev/null)" ]; then
    date +%s000 > "$marker" 2>/dev/null
    echo "buildd: packages are missing from ~/.buildd; running bun install..." >&2
    limit="$(command -v timeout || command -v gtimeout)"
    ( cd "$HOME/.buildd" && ${limit:+$limit 600} bun install --frozen-lockfile >&2 )
    packages_missing || { rm -f "$marker"; return 0; }
  fi
  echo "buildd: packages are missing from ~/.buildd. Fix: cd ~/.buildd && bun install --frozen-lockfile" >&2
  exit 78
}

# Auto-detect project roots if not set
if [ -z "$PROJECTS_ROOT" ]; then
  ROOTS=""
  for dir in "$HOME/projects" "$HOME/dev" "$HOME/code" "$HOME/src" "$HOME/repos" "$HOME/work" "/home/coder/project"; do
    [ -d "$dir" ] && ROOTS="$ROOTS,$dir"
  done
  ROOTS="${ROOTS#,}"  # Remove leading comma

  # Fall back to home directory if no standard dirs found
  if [ -z "$ROOTS" ]; then
    ROOTS="$HOME"
  fi

  export PROJECTS_ROOT="$ROOTS"
fi

# `--dev` belongs to top only (`buildd top --dev`, `buildd top-dev`, both
# answered by the runner's own CLI). The runner, its service, login and
# updates always stay on the production release.
case "${1:-}" in
  top|top-dev) ;;
  *)
    for arg in "$@"; do
      if [ "$arg" = "--dev" ]; then
        echo "buildd: --dev: only buildd top has a dev build (buildd top --dev, or buildd top-dev). The runner, its service and its updates stay on the production release." >&2
        exit 64
      fi
    done
    ;;
esac

# Subcommands
case "${1:-}" in
  help|-h|--help)
    if [ "$CLIENT_ONLY" = "1" ]; then
      cat << 'CLIENTUSAGE'
Usage: buildd <command>   (client-only install: no runner)

  buildd login [--device]    Sign in and save your key to ~/.buildd/config.json
  buildd login --workspaces  Choose which workspaces this machine's key serves (same key)
  buildd logout              Remove the saved key
  buildd status              Show whether you are signed in
  buildd install --global    Turn buildd on in Claude Code for your workspace folders,
                             plus session presence hooks for Claude Code / Codex / Cursor
  buildd install --here      Turn it on for this folder too
  buildd install [--global] --status|--uninstall   Inspect or remove those hooks
  buildd init <workspace-id> Write .mcp.json for this repo
  buildd workspace <cmd>     Add and index repos: list | status | link | index (--help for more)

To add the runner (run buildd tasks on this machine): curl -fsSL https://buildd.dev/install.sh | bash
CLIENTUSAGE
      exit 0
    fi
    # Answered by the runner's own usage text (cli-args.ts) without starting it.
    ensure_packages
    exec bun --no-env-file run --preload "$BUILDD_PRELOAD" "$HOME/.buildd/apps/runner/src/index.ts" --help
    ;;

  acp)
    # `buildd acp`: this machine's runner as an ACP agent on stdio, for T3 Code
    # and other ACP clients (src/acp/main.ts). exec'd here because the restart
    # loop below backgrounds the runner when stdin is not a terminal, and a
    # background job's stdin is /dev/null: the protocol would never arrive.
    shift
    exec bun --no-env-file run --preload "$BUILDD_PRELOAD" "$HOME/.buildd/apps/runner/src/acp/main.ts" "$@"
    ;;

  init)
    # Per-workspace MCP registration: writes .mcp.json in the current repo.
    # status, logout and init live in launcher-commands.ts, shared with the
    # Windows launcher (install.ps1).
    shift
    exec bun --no-env-file run --preload "$BUILDD_PRELOAD" "$HOME/.buildd/apps/runner/src/launcher-commands.ts" init "$@"
    ;;

  install)
    # Lifecycle hooks + session skill for Claude Code / Codex / Cursor (the
    # buildd agent plugin, apps/runner/plugin). See agent-plugin-install.ts.
    AGENT_PLUGIN_INSTALL="$HOME/.buildd/apps/runner/src/agent-plugin-install.ts"
    case " $* " in
      *" --uninstall "*|*" --status "*)
        shift
        exec bun --no-env-file run --preload "$BUILDD_PRELOAD" "$AGENT_PLUGIN_INSTALL" "$@"
        ;;
    esac
    # Everything else (--global, --here, --everywhere, project scope) is the
    # installer's: it registers the MCP server for your workspace folders and
    # installs the presence hooks, and prints exactly what it did.
    shift
    exec bun --no-env-file run --preload "$BUILDD_PRELOAD" "$AGENT_PLUGIN_INSTALL" "$@"
    ;;

  login)
    shift
    exec bun --no-env-file run --preload "$BUILDD_PRELOAD" "$HOME/.buildd/apps/runner/src/login.ts" "$@"
    ;;

  codex)
    # `buildd codex login`: Codex's own login through the native binary the
    # runner's Codex SDK installed, so it needs no Node (codex-login.ts).
    [ "$CLIENT_ONLY" = "1" ] && client_only_runner
    ensure_packages
    shift
    exec bun --no-env-file run --preload "$BUILDD_PRELOAD" "$HOME/.buildd/apps/runner/src/codex-login.ts" "$@"
    ;;

  logout)
    # Revokes the session presence token (best effort), then drops both
    # credentials from ~/.buildd/config.json.
    shift
    exec bun --no-env-file run --preload "$BUILDD_PRELOAD" "$HOME/.buildd/apps/runner/src/launcher-commands.ts" logout "$@"
    ;;

  status)
    shift
    exec bun --no-env-file run --preload "$BUILDD_PRELOAD" "$HOME/.buildd/apps/runner/src/launcher-commands.ts" status "$@"
    ;;

  workspace|workspaces)
    # `buildd workspace list|status|link|index`: add repos and get them indexed
    # (workspace-cli.ts). Built-ins only, so it works on a --client install too.
    shift
    exec bun --no-env-file run --preload "$BUILDD_PRELOAD" "$HOME/.buildd/apps/runner/src/workspace-cli.ts" "$@"
    ;;

  service)
    [ "$CLIENT_ONLY" = "1" ] && client_only_runner
    ensure_packages
    shift
    exec bun --no-env-file run --preload "$BUILDD_PRELOAD" "$HOME/.buildd/apps/runner/src/service.ts" "$@"
    ;;
esac

[ "$CLIENT_ONLY" = "1" ] && client_only_runner

# Run with restart loop (exit code 75 = update applied, restart).
#
# Under a service manager (no terminal on stdin) its stop signal reaches this
# launcher, not the runner. The runner is started in the background and the
# signal is handed to it, so it can pause its running agents before it exits
# (it exits on its own within its grace); the launcher waits for that. In a
# terminal the runner stays in the foreground: Ctrl-C reaches it directly.
RUNNER_PID=""
# Tells the runner a launcher restarts it after an update (exit 75); a runner
# started by hand with no launcher has none and says so before an update restart.
export BUILDD_LAUNCHER=buildd
forward_signal() {
  [ -n "$RUNNER_PID" ] && kill -s "$1" "$RUNNER_PID" 2>/dev/null
}
while true; do
  ensure_packages
  if [ -t 0 ]; then
    bun --no-env-file run --preload "$BUILDD_PRELOAD" "$HOME/.buildd/apps/runner/src/index.ts" "$@"
    EXIT_CODE=$?
  else
    trap 'forward_signal TERM' TERM
    trap 'forward_signal INT' INT
    trap 'forward_signal HUP' HUP
    bun --no-env-file run --preload "$BUILDD_PRELOAD" "$HOME/.buildd/apps/runner/src/index.ts" "$@" &
    RUNNER_PID=$!
    # `wait` returns early when a trapped signal arrives; wait again until the
    # runner itself has exited, and take its exit code.
    wait "$RUNNER_PID"
    EXIT_CODE=$?
    while kill -0 "$RUNNER_PID" 2>/dev/null; do
      wait "$RUNNER_PID"
      EXIT_CODE=$?
    done
    # Once more, after it is gone: bash keeps an exited child's status, so this
    # returns the runner's own code (75 = restart) even when the runner exited
    # between an interrupted wait (128+signal) and the kill -0 above.
    wait "$RUNNER_PID" 2>/dev/null
    EXIT_CODE=$?
    RUNNER_PID=""
    trap - TERM INT HUP
  fi
  if [ "$EXIT_CODE" -ne 75 ]; then exit $EXIT_CODE; fi
  echo "Restarting after update..."
  # The runner opens its debug page in a browser on the first start only.
  export BUILDD_RESTART=update
  sleep 1
done
LAUNCHER

chmod +x "$BIN_DIR/buildd"

# Add to PATH if needed
SHELL_RC=""
case "$SHELL" in
  */zsh) SHELL_RC="$HOME/.zshrc" ;;
  */bash) SHELL_RC="$HOME/.bashrc" ;;
esac

if [ -n "$SHELL_RC" ] && ! grep -q '.local/bin' "$SHELL_RC" 2>/dev/null; then
  echo 'export PATH="$HOME/.local/bin:$PATH"' >> "$SHELL_RC"
  echo -e "${YELLOW}Added ~/.local/bin to PATH in $SHELL_RC${NC}"
fi

[ "$IN_WSL" = "1" ] && wsl_projects_root_check "$SHELL_RC"

# --- next steps: begin ---
# What to do after the installer. Kept in two functions between these markers so
# apps/runner/__tests__/unit/install-next-steps.test.ts can run them as-is.
#
# The runner is headless unless started with --debug (or PORT set): nothing
# listens on localhost:8766, and with no API key it idles. So the next step is
# always `buildd login`, unless a login already exists.

# Where the saved login came from, or nothing when there is none.
buildd_login_source() {
  if [ -n "${BUILDD_API_KEY:-}" ]; then
    echo "BUILDD_API_KEY"
  elif [ -f "$HOME/.buildd/config.json" ] && grep -Eq '"apiKey"[[:space:]]*:[[:space:]]*"[^"]+"' "$HOME/.buildd/config.json"; then
    echo "~/.buildd/config.json"
  fi
}

# print_next_steps <login source, or ""> <1 if the background service is installed>
print_next_steps() {
  local login_source="$1" service="$2"
  echo ""
  if [ -n "$login_source" ]; then
    echo -e "${GREEN}Already logged in (${login_source}), so skip 'buildd login'.${NC}"
    echo ""
  elif [ "$service" = "1" ]; then
    echo -e "${YELLOW}The background service is installed, but it has no account yet, so it will not pick up work.${NC}"
    echo ""
  fi
  echo "Next:"
  echo '  exec $SHELL              reload your shell so buildd is on your PATH'
  if [ -z "$login_source" ]; then
    echo "  buildd login             connect this machine to your buildd account"
    echo "                           (no browser on this machine? buildd login --device)"
  fi
  if [ "$service" = "1" ] && [ -n "$login_source" ]; then
    echo "  buildd service status    the runner is already running in the background"
  elif [ "$service" = "1" ]; then
    echo "  buildd service install   restart the background service with your account"
  fi
  if [ "$service" = "1" ]; then
    echo "  buildd top               watch the runner and act on its work"
    echo "  buildd web               open it in your browser"
  else
    echo "  buildd                   start the runner in this terminal"
    echo "                           (or buildd service install to keep it running in the background)"
  fi
  echo ""
  echo "Config is stored in ~/.buildd/config.json"
}
# --- next steps: end ---

# Client mode ends here: the rest (zstd, mergiraf, the service) is the runner's.
if [ "$CLIENT_MODE" = "1" ]; then
  finish_client_install
  exit 0
fi

if ! zstd_provision; then
  zstd_warn
fi

# Install mergiraf: structural merge driver for language-aware conflict resolution.
# Pinned release with SHA256 verification. Best-effort: missing binary just means
# the merge-drivers.test.ts mergiraf tests will skip, same as today.
mergiraf_provision() {
  if command -v mergiraf >/dev/null 2>&1; then
    return 0
  fi
  MERGIRAF_VERSION="0.20.0"
  case "$(uname -s)" in
    Linux)
      case "$(uname -m)" in
        x86_64)
          MERGIRAF_TARGET="x86_64-unknown-linux-gnu"
          MERGIRAF_SHA256="4341127da8d1da29eced669fbacc1e5d6e530115098de0b82cc9dc551a1acf37"
          ;;
        aarch64|arm64)
          MERGIRAF_TARGET="aarch64-unknown-linux-gnu"
          MERGIRAF_SHA256="1bb78ef3612f3eb92bdfb803131259a3d6761b93d00d4bdba905edebf913e96b"
          ;;
        *)
          return 1
          ;;
      esac
      TMPDIR_MERGIRAF="$(mktemp -d)"
      if curl -fsSL "https://codeberg.org/mergiraf/mergiraf/releases/download/v${MERGIRAF_VERSION}/mergiraf_${MERGIRAF_TARGET}.tar.gz" -o "${TMPDIR_MERGIRAF}/mergiraf.tar.gz" 2>/dev/null; then
        if echo "${MERGIRAF_SHA256}  ${TMPDIR_MERGIRAF}/mergiraf.tar.gz" | sha256sum -c 2>/dev/null >/dev/null; then
          if tar -xzf "${TMPDIR_MERGIRAF}/mergiraf.tar.gz" -C "${TMPDIR_MERGIRAF}" 2>/dev/null; then
            if [ -f "${TMPDIR_MERGIRAF}/mergiraf" ]; then
              mkdir -p "$HOME/.local/bin"
              install -m 0755 "${TMPDIR_MERGIRAF}/mergiraf" "$HOME/.local/bin/mergiraf"
              rm -rf "$TMPDIR_MERGIRAF"
              return 0
            fi
          fi
        fi
      fi
      rm -rf "$TMPDIR_MERGIRAF"
      ;;
    Darwin)
      if command -v brew >/dev/null 2>&1; then
        brew install -q mergiraf
        return $?
      fi
      ;;
  esac
  return 1
}

if ! mergiraf_provision; then
  echo -e "${YELLOW}Warning: mergiraf not installed — merge-drivers.test.ts mergiraf tests will skip without it.${NC}"
  echo -e "${YELLOW}  Install manually: https://mergiraf.org/installation.html${NC}"
fi

# --- isolation check: begin ---
# Whether tasks on this host will run sandboxed, and if not why and what the
# operator can do. Runs the installed runner's own probe (src/isolation-check.ts),
# the one `buildd doctor` and the heartbeat use, so the installer cannot say
# something Health contradicts. It only reads the host: it never installs
# bubblewrap or changes a sysctl, AppArmor or container setting. Reduced
# isolation is not an install failure.
isolation_check() {
  echo -e "${GREEN}Checking task isolation...${NC}"
  if ! bun --no-env-file run "$1/apps/runner/src/isolation-check.ts" 2>/dev/null; then
    echo -e "${YELLOW}Could not check task isolation; run 'buildd --doctor' to see it.${NC}"
  fi
}
# --- isolation check: end ---
isolation_check "$INSTALL_DIR"

# --- bubblewrap offer: begin ---
# On Linux, tasks are sandboxed with bubblewrap. When the isolation check says
# it is not installed, offer to install it with the host's package manager.
# That needs root, so it is asked, never assumed: on a terminal only, default
# No, or with --install-bubblewrap for scripted installs. It installs that one
# package and changes no sysctl, AppArmor or container setting.
bwrap_install_cmd() {
  local pm
  for pm in apt-get dnf yum zypper pacman apk; do
    command -v "$pm" >/dev/null 2>&1 || continue
    case "$pm" in
      apt-get) echo "apt-get install -y bubblewrap" ;;
      dnf|yum) echo "$pm install -y bubblewrap" ;;
      zypper) echo "zypper --non-interactive install bubblewrap" ;;
      pacman) echo "pacman -S --noconfirm bubblewrap" ;;
      apk) echo "apk add bubblewrap" ;;
    esac
    return 0
  done
  return 1
}
bwrap_offer() {
  local install_dir="$1" wanted="$2" reason cmd elevate="" answer
  [ "$(uname -s)" = "Linux" ] || return 0
  reason="$(bun --no-env-file run "$install_dir/apps/runner/src/isolation-check.ts" --claude-reason 2>/dev/null | tail -n 1)"
  [ "$reason" = "bwrap_missing" ] || return 0
  cmd="$(bwrap_install_cmd)" || return 0
  if [ "$(id -u)" != "0" ]; then
    if command -v sudo >/dev/null 2>&1; then
      elevate="sudo"  # printf: shown in interactive prompts below
    else
      echo -e "${YELLOW}bubblewrap is not installed. As root, run: ${cmd}${NC}"
      return 0
    fi
  fi
  if [ "$wanted" != "1" ]; then
    [ -t 1 ] && [ -r /dev/tty ] || return 0
    echo ""
    printf "%s" "Without bubblewrap this runner takes no tasks that need a sandbox. Install it now with '${elevate:+$elevate }${cmd}'? [y/N] "
    read -r answer < /dev/tty || answer=""
    case "$answer" in
      [yY]*) ;;
      *) return 0 ;;
    esac
  fi
  # shellcheck disable=SC2086 # cmd is one of the fixed commands above
  if $elevate $cmd; then
    isolation_check "$install_dir"
  else
    echo -e "${YELLOW}Could not install bubblewrap; run '${elevate:+$elevate }${cmd}' yourself, then restart the runner.${NC}"
  fi
}
# --- bubblewrap offer: end ---
# Inside WSL the package step at the start already offered bubblewrap.
[ "$IN_WSL" = "1" ] || bwrap_offer "$INSTALL_DIR" "$WANT_BWRAP"

echo ""
echo -e "${GREEN}Installation complete!${NC}"

# Inside WSL: the three logins, then the confinement check. A failed check
# installs no service and the installer exits non-zero.
WSL_VERIFIED=1
if [ "$IN_WSL" = "1" ]; then
  wsl_logins "$BIN_DIR/buildd"
  wsl_verify "$INSTALL_DIR" || WSL_VERIFIED=0
fi

LOGIN_SOURCE="$(buildd_login_source)"

# Offer to register the launcher loop as a background service (launchd on
# macOS, systemd --user on Linux) so it survives closing the terminal and
# reboots — see apps/runner/README.md "Running as a service". --service
# registers non-interactively (for scripted installs); otherwise, ask when
# there's a real terminal to ask on and a login to run it with: a service
# started with no account idles until it is reinstalled after `buildd login`.
# `curl | bash` makes fd 0 the script itself, so the prompt reads from
# /dev/tty directly rather than stdin.
INSTALL_SERVICE=0
if [ "$IN_WSL" = "1" ] && [ "$WSL_VERIFIED" = "1" ]; then
  echo ""
  echo "A Windows runner on this machine too? Run 'buildd wsl migrate' from PowerShell instead: it hands its work over and keeps this runner running across reboots."
fi
if [ "$WSL_VERIFIED" != "1" ]; then
  INSTALL_SERVICE=0
elif [ "$WANT_SERVICE" = "1" ]; then
  INSTALL_SERVICE=1
elif [ -n "$LOGIN_SOURCE" ] && [ -t 1 ] && [ -r /dev/tty ]; then
  echo ""
  printf "%s" "Run buildd in the background so it survives closing this terminal and reboots? [Y/n] "
  read -r SERVICE_ANSWER < /dev/tty || SERVICE_ANSWER=""
  case "$SERVICE_ANSWER" in
    [nN]*) INSTALL_SERVICE=0 ;;
    *) INSTALL_SERVICE=1 ;;
  esac
fi

SERVICE_INSTALLED=0
if [ "$INSTALL_SERVICE" = "1" ]; then
  if BUILDD_INSTALLER=1 "$BIN_DIR/buildd" service install; then
    SERVICE_INSTALLED=1
  else
    echo -e "${YELLOW}Could not install the background service — run 'buildd service install' to retry, or 'buildd' to run it in the foreground.${NC}"
  fi
fi

[ "$WSL_VERIFIED" = "1" ] || exit 1
print_next_steps "$LOGIN_SOURCE" "$SERVICE_INSTALLED"
