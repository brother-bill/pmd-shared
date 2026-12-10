<!--
    GENERATED FILE — DO NOT EDIT.

    Source of truth: guidelines/PROJECT.md in the singularity superproject
    Regenerate:      pnpm run agents:generate   (from the superproject)
    Staleness gate:  pnpm run agents:check

    This is a SEPARATE REPOSITORY, and AGENTS.md discovery stops at its .git —
    so the superproject's copy never reaches an agent working here. That is why
    the shared rules are duplicated into this file rather than linked.

    This repository is public, so the source's internal-only sections (the
    superproject's operations: hosts, secrets, CI and the fleet) are omitted.
-->

# Singularity Monorepo

## This file is the agent instructions, for every agent

**`guidelines/PROJECT.md` is the single source of truth.** `CLAUDE.md` (read
by Claude Code) is one line, `@guidelines/PROJECT.md`. `AGENTS.md` (read by
Codex) is a **generated** full copy: `pnpm run agents:generate`.

- **Never edit `AGENTS.md`.** Edit this file, then regenerate.
  `pnpm run agents:check` fails on a stale copy, in `.githooks/pre-push` and
  `verify.yml`.
- **A full copy, never a pointer or symlink**: Codex does not read
  `CLAUDE.md` or resolve pointers, and Windows turns a symlink into one.
  ([why](../../guidelines/history/project-incidents.md#codex-measurements))
- **Each submodule needs its own `AGENTS.md` carrying the shared rules**, not
  just its app's: Codex discovery stops at the enclosing `.git` (why the runner
  mounts the repository root, not the job's subdirectory), so a job in
  `apps/api-time`, `apps/pmd-online` or a brobot repo otherwise sees none of
  this file, mounted superproject or not. Those are separate repositories, so
  it is done there.
- **Submodule copies regenerate themselves** (`sync-submodule-agents-md.yml`):
  on a push to `main` changing this file or the generator, it regenerates and
  merges each submodule's copy on its `main`, and the next pointer bump records
  it.
  Stale submodule copies in between are expected: `agents:check` only
  *warns*, unless the push itself changes this file, `AGENTS.md` or the
  generator. Then it fails; run `pnpm run agents:generate` (it rewrites the
  submodules' working trees; no need to commit them there by hand). "The push
  itself" means its commits not already on `origin/main`
  (`scripts/agents-md-push-gate.mjs`), so a change merged or rebased in from
  `main` only warns.
  ([why](../../guidelines/history/project-incidents.md#2026-09-28-stale-agentsmd-copies))
- **Codex silently truncates a project doc past 32 KiB**
  (`project_doc_max_bytes`). **Every Codex invocation against this repo must
  pass `-c project_doc_max_bytes=131072`** (or set it in
  `~/.codex/config.toml`; Codex has no per-repo config). That is
  `CODEX_DOC_BUDGET_BYTES` in `scripts/generate-agents-md.mjs`; `agents:check`
  fails past it. The fleet runner passes it on every Codex job
  (`PROJECT_DOC_MAX_BYTES` in `apps/fleet-runner/src/drivers/codex.ts`), since
  an operator's `config.toml` reaches no fleet job.

**Mark driver-specific or internal blocks — do not fork the document.**
Three markers are honoured:

```markdown
<!-- claude-only -->
Dropped from AGENTS.md: things a Codex agent cannot act on.
<!-- /claude-only -->

<!-- codex-only -->
Kept in AGENTS.md; Claude, reading it here, skips it.
<!-- /codex-only -->

<!-- internal-only -->
Ops (hosts, secrets, runners, fleet), never code/DoD/test/commit/migration
rules. Dropped from public submodules' copies (pmd-online: `public: true`).
<!-- /internal-only -->
```

Markers stand alone on a line, are text in a fence, and must balance.

## Architecture
- **Type**: Monorepo (Turborepo)
- **Primary Requirement**: WCAG 2.2 AA compliance

## Applications

### apps/tt-budget
The primary application, budget management: Angular zoneless, WCAG AA,
accessibility-first.

### apps/pmd-online
Video game application. Angular zoneless, game-specific patterns.

### apps/pmd-world
Zosma, pmd-online's world relay (`@singularity/pmd-world`; pmd-online
`docs/design/50-zosma-world-server.md`). pmd-online's rule is "no backend in
the live session loop" (parties, dungeons, tables, spars and the café are P2P
via Trystero; api-time answers requests but relays nothing between players),
and **pmd-world is the one exception**: it holds public worlds of up to 50
players, so a change reaches everyone in town at once; if it is down, the game
falls back to P2P parties. Plain Node 22 + `ws` + zod: no
NestJS, no database, nothing at rest. It relays presence, Quick Chat and
emotes within a room and simulates nothing. The wire is
`libs/pmd-contracts/src/world.ts`, shared with the client. In-tree (a protocol
change is one PR, no pointer bump); one process owns its worlds (one replica,
`Recreate`, region `eu`), so it is not an api-time module. Deploy:
`Dockerfile.pmd-world.prod`, `pmd-world` in `deploy/registry.yaml`
(`world.pmd-online.com`), image `.github/workflows/build-pmd-world.yml`
(staged copy in `deploy/github/`), built only when the relay, its Dockerfile or
its wire changes: every image is a proposed deploy restarting every player. Read
`apps/pmd-world/README.md` before changing it.

### apps/mediabot
Local-first video production desk (Electron + Angular + Python GPU sidecar):
transcript-driven editing and beat-synced assembly.
**Not a web app**: it owns ffmpeg, the GPU and the filesystem, and the
sandboxed renderer reaches them through one typed IPC contract
(`apps/mediabot/shared/bridge.ts`). Read `apps/mediabot/CLAUDE.md` before
changing anything under it.

### apps/brobot, apps/brobot-admin-ui, apps/brobot-client
The Twitch bot (`bro_____bot`), its admin site and its streamer-side client:
three submodules, all workspace members.
Charter, architecture, Pokémon-transfer rules and tickets:
[`brobot/migration-plan.md`](../../guidelines/brobot/migration-plan.md).
- `apps/brobot`: NestJS 11 API + Twitch chat/EventSub bot, MikroORM +
  Postgres (no Prisma).
- `apps/brobot-admin-ui`: public site and admin controls (Angular 21 zoneless,
  `libs/ngx-ui`): commands, leaderboard, team search, battles, OBS overlay.
  Server-side features only.
- `apps/brobot-client`: Windows 11 tray app (Electron + Angular 21) that runs
  `!chatban` / `!voiceban` by blocking Enter and muting the microphone through
  a PowerShell shim.

Read `apps/brobot-admin-ui/CLAUDE.md` and `apps/brobot-client/CLAUDE.md`
before changing those.

### apps/discord-bot
The one Discord bot for every server the owner runs (`@singularity/discord-bot`,
in-tree, not a submodule): a discord.js v14 gateway client in NestJS 11, no
database. Each server is a `servers/<slug>.yaml` naming its `guild_id` and
`modules`; a module receives events and registers slash commands only in the
guilds that enable it, and a guild with no file is ignored. The same file can
carry the server's whole structure (roles, channels, overwrites, AutoMod,
onboarding): `pnpm discord export|plan|apply <slug>` copies, diffs and applies
it over REST, matching by id through `servers/<slug>.lock.json`. **Another
service posts to Discord only through its `POST /api/internal/announce`**
(an internal bearer token, server + project + kind, the channel from the
server file; `postDiscordAnnouncement` in `@singularity/contracts`), never with
a bot token or a webhook URL of its own. It is in-cluster only: CI reports to
api-time's fleet module, which posts for it. **Announcements never ping by
default** (owner, 2026-10-19): `ping: role` is a per-message opt-in, for an
emergency only (an outage, a security notice). Read
[`discord/README.md`](../../guidelines/discord/README.md) (config, adding a server or module,
server as code, the announce endpoint, the owner's setup runbook) before
changing it.

## Git Submodules

After cloning, and whenever the repo gains a submodule (nothing else
initializes a new one):

```bash
git submodule update --init --recursive
```

`postinstall` sets the following on every `pnpm install`, plus
`core.hooksPath .githooks` (on GitHub Actions only the last line: a
self-hosted runner's checkout outlives the job); without pnpm, run them once
per clone. They act only on initialized submodules, so a
partial-access checkout is safe, and you normally run nothing after a pull or
branch switch.

```bash
git config push.recurseSubmodules on-demand   # push submodule commits before the parent
git config submodule.recurse true             # checkout/switch/pull/reset update submodules
git config fetch.recurseSubmodules on-demand  # fetch submodule commits a pulled commit references
git config fleet.integrationBranch main       # fleet worktrees are cut from, and PRs target, this
```

Work merges into `main`
([`workflow/branching-model.md`](../../guidelines/workflow/branching-model.md)).
`fleet.integrationBranch` is set anyway: unset, the runner falls back to the old
integration branch (`develop`) while it exists on origin. The
runner resolves the branch once per repository for the worktree, commit count
and PR target; a configured branch missing from origin fails the job.
Submodules stay unconfigured: theirs is origin's default, their own `main`.


### Two valid submodule states, and why `git checkout main` surprises you

- **Pinned** (`pnpm run submodules:pinned`): detached HEAD at the recorded
  SHA, which is normal. For repos you only consume; CI and fresh clones get it.
- **Tracking** (`pnpm run submodules:sync`): fetch + `checkout main` +
  `merge --ff-only`. For repos you work on (`api-time`, `pmd-online`).

`git checkout main` in a submodule moves to your stale local `main` and
fetches nothing; use `submodules:sync`. Tracking is not stable: a `checkout`,
`switch`, `pull` or `reset` in the parent snaps submodules back to the
pointer. ` M apps/<submodule>` after `submodules:sync` is expected and usually
not worth committing.

### Reading `git status` drift on a submodule

` M apps/<submodule>` after a pull is almost always a stale checkout. Check
`git diff <submodule>`: if the recorded pointer is **newer**, run
`git submodule update --init --recursive` and **do not commit**. If your
checkout is newer (after `submodules:sync`, say), the recorded pointer is
behind the submodule's `main`, which is normal between deploys: **do not
commit that either**: the deploy records what it ships
([policy](#submodule-pointer-policy)). Commit a pointer move
(`git add <submodule>`, then commit) only when you **deliberately** moved the
submodule.

## Development Standards

1. **Accessibility First**: All UI must be WCAG 2.2 AA compliant
2. **Component Patterns**: Use Angular Aria directives from `guidelines/frontend/a11y/angular-aria/`
3. **Code Standards**: Follow `guidelines/frontend/angular-guides/`
4. **Testing**: Keyboard navigation and screen reader support required
5. **Architecture**: Use zoneless Angular patterns

## Definition of Done (all apps and libs)

Work is not done, and must not be reported as done, until every applicable
check passes. Run them from the app or lib you changed.

**Scope the checks to the change; the pointer-bump gate runs everything**
(owner, 2026-12-06, epic #82). Every pmd-online, api-time and library change
gets the full lint, every typecheck and the full unit suite in the
pointer-bump gate before `main` records it, and the deploy runs integration
and e2e. Re-running those suites from a branch repeats work the gate does
anyway: in the 3 days before this rule, pmd-online agent jobs spent ~54% of
their active time on it (whole suite 3–10 min and ~7.8 GiB each run). So a
branch runs the checks below **scoped to what it changed**, and widens one
only where the list says. The bump gate is the safety net; it holds a red
pointer off `main`, so a miss costs a held bump, never a broken deploy.
**Amended 2026-12-08, once #5968 and #5966 land**: a library-only bump runs
the library's own checks plus its consumers' typecheck; each app runs its own
lint and unit tests when it ships. Libraries stay unversioned. Why, and the
conditions: [`workflow/test-once-decisions.md`](../../guidelines/workflow/test-once-decisions.md).

1. **Lint**: `pnpm exec eslint <changed files>` in their package, plus the
   app's own text checks when it has them (pmd-online: `pnpm run
   lint:spelling`). The whole-app `pnpm run lint` only when the change touches
   lint config, `eslint-rules/`, or renames/removes an export other files
   import. The gate lints the whole app.
2. **Typecheck**: `pnpm exec tsc --noEmit -p <tsconfig>` for **every** project
   the app declares, not just the one holding `src/`: a `tsconfig.app.json`
   typically excludes `**/*.spec.ts`, so it checks no test code and no vitest
   config. For api-time (both gated in `verify.yml`):
   ```bash
   pnpm exec tsc --noEmit -p apps/api-time/tsconfig.app.json
   pnpm exec tsc --noEmit -p apps/api-time/tsconfig.spec.json
   ```
   If a check is red on code you did not touch, fix it or say so; do not shim
   around it.
   **One rule for in-repo libraries: typechecking and application
   compilation resolve them from source** (`paths` to `libs/*/src`, never a
   `dist/`), so neither needs a lib build first: in `turbo.json`, `lint` and
   `typecheck` depend on the no-op `transit` task (`^transit`), which puts
   every upstream library's files in their hash without building any;
   `^build` stays only on a task that loads compiled output (audit LIB-42).
   **Generated source must
   match its inputs** (`check-library-freshness.mjs --generated-only` checks
   contracts' provenance; regenerate, never hand-edit). **Anything that loads
   compiled output** (a Node runtime, a Nest or `tsc` emit config, ng-packagr
   packaging) **is an exception and needs all three**: the workspace
   dependency declared (so Turbo's `^build` orders it), the dependency built,
   and the freshness guard run before consuming it. **The guard trusts
   content, never timestamps**: each library's `build` script seals its
   output with a build receipt (`scripts/library-build-receipt.mjs`: hashes
   of its compiler inputs, output files, upstream receipts and toolchain
   pins), and output that no longer matches its receipt, or has none, fails.
   A fresh clone or a Turbo cache replay passes. A failing guard prints the
   recovery: a plain `turbo run build`, never `--force`. Audit with
   `scripts/clean-checkout-resolution.mjs` in a scratch clone.
   ([why](../../guidelines/history/project-incidents.md#2026-09-27-libs-typechecked-from-dist),
   [receipts](../../guidelines/history/project-incidents.md#2026-10-16-restored-dist-rejected-by-mtime))
3. **Unit tests**: the specs the change can affect, not the app's full suite.
   `pnpm exec vitest related --run <changed files>` (api-time, the libs and
   the other vitest packages); pmd-online: `pnpm run test:dir <each folder you
   changed>` (see `apps/pmd-online/CLAUDE.md`). Add the specs you wrote.
   **Widen to the full suite (`pnpm run test`) only when the change touches**
   test infrastructure (`src/testing`, vitest/angular configs, setup files),
   the lockfile or a library's public API used across the app; say in the
   handoff which you ran. The pointer-bump gate runs the full suite before
   `main` (2,245 pmd-online spec files on 2026-12-06; 866 when the old
   "full suite at the end" rule was written on 2026-10-12).
4. **Integration tests**, when the change touches DI wiring (a constructor
   dependency, a module's `imports`/`providers`), an entity or a migration:
   the integration specs for the modules you touched,
   `pnpm --filter @singularity/api-time exec vitest run --config
   vitest.config.integration.ts <spec files>` (testcontainers). The whole
   integration suite runs at deploy; typecheck and unit tests cannot see a DI
   break, so skipping this surfaces as a blocked deploy.
   ([why](../../guidelines/history/project-incidents.md#2026-09-03-di-break))
5. **E2E**: if the app has an e2e suite, run it, minding the app `CLAUDE.md`'s
   working-directory rules. **Fleet agent jobs are exempt and must skip this
   step**: CI runs e2e at deploy time, where it gates the deploy. The runner
   appends this exemption as a system prompt; this line makes the two agree.
   ([why](../../guidelines/history/project-incidents.md#job-39-ran-e2e))
6. **Accessibility (UI changes)**: WCAG 2.2 AA — keyboard operability, focus
   visibility, roles/names, contrast. New interactive patterns use Angular
   Aria; verify keyboard + screen-reader paths, not just pointer.
7. **Honest reporting**: if any check fails or was skipped, say so
   explicitly — never describe partially-verified work as done.
8. **Verify what you are pushing, not what is on disk.** See below.

App-specific checklists live in each app's own `CLAUDE.md`.

### A green build proves nothing about an untracked file

Checks read the working tree; CI reads the commit, and `git commit -a` skips
untracked files. Before pushing, run `git status --porcelain`: empty means
the tree is the commit; `??` under `apps/` or `libs/` means your checks do not
cover the push.
([why](../../guidelines/history/project-incidents.md#2026-08-14-untracked-files))
`.githooks/pre-push` (installed by `postinstall`; on an old clone,
`git config core.hooksPath .githooks`) refuses untracked `.ts`/`.html`/
`.scss`/`.json` under `apps/` or `libs/` and typechecks the frontends the push
touches. Bypass: `git push --no-verify`; skip only the typecheck:
`SKIP_TYPECHECK=1 git push`. `verify.yml` typechecks every frontend on push to
`main`. **Agents**: `git add -A` (not `-a`) before committing, and report
`git status --porcelain` in the handoff.

### CI is metered — verify locally, and mean it when you push

Actions spend is **capped at $15/month over the free allowance, about 125
billed minutes a day, deploys included**; past it, every workflow is refused.
([why](../../guidelines/history/project-incidents.md#2026-09-14-minutes-exhausted))
**Verify locally; do not label a PR `ci` or merge to `main` until the work is
final.** Jobs bill rounded up to the minute; every push to `main` starts Verify
and path-filtered checks, and every deploy from `main` a gated pointer bump. The
`ci` label is how a work PR asks for its full check. Costs:
[`workflow/actions-minutes.md`](../../guidelines/workflow/actions-minutes.md); the plan:
[`workflow/actions-budget-2026-09.md`](../../guidelines/workflow/actions-budget-2026-09.md).

## Flaky tests

A test that fails intermittently gets **fixed, not managed around**, in this
order:

1. **Assume your change caused it**, however unrelated it looks.
2. **Up to three attempts at a real fix**: remove the nondeterminism (an
   un-awaited promise, wall-clock or test-order dependence, host CPU or network
   sensitivity). NOT fixes: widening tolerances or timeouts, mocking away the
   behavior under test, `skip`, `retry` annotations, deleting the
   assertion.
3. **Only then re-run to confirm flake.** If it passes, say in the report/PR
   that it is suspected flaky, what was tried, and why the cause was not found.
   A green re-run is a data point, not an exoneration.
4. **Two inconsistent re-runs in a row: stop and ask** (`FLEET_ASK` for an
   agent, a ticket for a person). Nobody merges over a coin-flipping test.

Making a test *deterministic* while asserting the same behavior is a real fix;
making it *forgiving* is the counterfeit. Review "it was flaky" commits for it.

## Commit messages

No `Co-Authored-By` trailer, no AI attribution, no "generated with" line — in
commit messages or pull request bodies. The history is the repo owner's work
under their name, and the trailer is noise in `log` and `blame`. This applies
to commits made by fleet agents too; the runner appends it as a system prompt.

## Secret scanning: gitleaks

**gitleaks is the standard secret check** (owner, 2026-11-19) in singularity,
every submodule we own and the infrastructure repository, with its **default rules**: none
disabled or loosened, generic-api-key included. Everything calls one wrapper,
`bash scripts/gitleaks/scan.sh <staged|range <rev-range>|history|baseline>`,
pinned to one version (`scripts/gitleaks/pin.env`;
`bash scripts/gitleaks/install.sh` installs it); `.githooks/pre-commit` runs
`scan.sh staged`.

- **A one-off false positive gets a `gitleaks:allow` comment on that line**,
  where review sees it. Never a `.gitleaksignore` (the wrapper refuses one).
- **Nothing else is excluded.** `.gitleaks.toml` carries the one
  owner-approved path allowlist (singularity's generated contracts provenance
  files). A baseline addition needs a stated reason in the PR.
- The baseline (`.gitleaks-baseline.json`, redacted, generated by
  `scan.sh baseline`, never by hand) hides only already-committed history: a
  new commit never matches it, so re-touching a known line needs
  `gitleaks:allow`.

[What runs where, baselines, bumping the version](../../guidelines/workflow/secret-scanning.md).

## Migrations — never hand-write one

`mikro-orm migration:create` diffs entities against the generated
`apps/api-time/src/migrations/.snapshot-<db>.json`, **not the database**, and
the snapshot advances only when migration commands run. A hand-written
migration leaves it behind, so the next one re-emits the `ALTER` and
`migration:up` fails, blocking the batch.
([why](../../guidelines/history/project-incidents.md#2026-08-14-hand-written-migration))

- **Change the entity, then ask an operator session to run
  `mikro-orm migration:create`** (the `migration.create` capability; no owner
  step). Nobody else generates migrations; nothing does in CI. Order:
  **create → read the `up()` → up → commit → push**
  ([steps](../../guidelines/workflow/running-a-migration.md)).
- **Commit the migration and the updated `.snapshot-*.json` together.**
- **Agents must never create a migration file.** Change the entity, run the
  checks, and say in the handoff that a migration is required. Enforced:
  containers hold no push credential, and the runner refuses to publish a diff
  touching `src/migrations/**` or a `.snapshot-*` file
  (`BLOCKED — OPERATOR FLOW REQUIRED` at the top of the job summary, commits
  left on the local branch; `THE REFUSAL CAME TOO LATE` if the branch already
  reached `origin`).

### Read every generated `up()` before applying it

`migration:create` sweeps in other drift, including phantom statements already
applied ([why](../../guidelines/history/project-incidents.md#phantom-migration-statements)).
Grep each `up()` for tables your feature does not touch; delete what does not
belong.

### Run `migration:up` BEFORE you commit, not after

`create` writes the snapshot from entity metadata, `up` rewrites it from the
database, and they serialise differently: committing after `create` lands a
huge snapshot rewrite that conflicts with every branch
([why](../../guidelines/history/project-incidents.md#2026-09-03-snapshot-churn)). Never
`create → commit`; never hand-edit the migration or snapshot to tidy the diff.
The generator's output is the contract.

### One pending migration at a time

The snapshot is one file, so two branches' migrations share a baseline and git
merges the JSON into one matching neither. **A migration cannot be developed
concurrently with another.** Enforced:

- **At merge**: `apps/api-time/.github/workflows/migration-guard.yml`
  (path-filtered, so it runs despite PRs not running CI) fails any PR touching
  `src/migrations/**` whose snapshot is from a baseline `main` has moved past,
  and any PR adding more than one migration. A rebase does not fix it: delete
  and regenerate.
- **At run time**: `migration.create` and `migration.up` are `danger`
  capabilities on one lease, `svc:<machine>:migration`, so a second one
  queues rather than racing; `awaiting_approval` holds it, so an unapproved
  migration keeps blocking.
- **By hand**: read-only `migration.status` (`migration:list`,
  `migration:pending`, `schema:update --dump`) shows applied and pending.

These run **inside the `dev-api-time` container**, not on the host:
`.env.development` is not shell-sourceable, and the container's `DB_*` point
at the dev stack's own Postgres (`dev-postgres`); `/workspace` there is a bind mount of the
checkout the dev stack runs from, the operator's clone on the dev machine, and the migration capabilities refuse any other. They call `node_modules/.bin/mikro-orm`, not `pnpm exec` (which
triggers an install).

## Fleet system

**Plan first, for every app and lib.** A request of unknown scope, spanning
systems, or touching a shared lib goes to `fleet plan <ticket>` (**Plan first**
on the board): an architect files its pieces as `todo` children with the
narrowest real `touches`. Dispatch directly only a known, one-place fix.
[Details](../../guidelines/fleet/README.md#plan-first--scope-a-ticket-before-anyone-builds-it).

**Owner gates are for four things only**: executing a change against
production/live infrastructure or data, credentials, money, or a product
decision the brief explicitly reserves for the owner. Preparing such a change
(code, Terraform, Helm, capabilities, runbooks) is ordinary work, and a step
behind an approval-gated capability, a PR merge or a deploy dispatch is gated
by that;
never restate it as a ticket gate. A gate's first line is the whole ask (≤120
characters), then `Why you:` and `Recommend:`. This binds operator sessions too.
[Details](../../guidelines/fleet/README.md#owner-gates).

**Merging is not an owner step; deploying is** (owner rule, 2026-09-27).
Sessions and agents merge PRs themselves (`gh pr merge --squash`) once the
Definition of Done checks pass on the PR's head; a submodule merge's pointer
moves at that submodule's next deploy, not with the merge. A merge waits for
the owner only when the PR ships **audio or copy the owner asked to review**
and has not seen, carries
unanswered **Questions for the owner**, or the brief says to check in first.
Deploys, and approval-gated capabilities touching production, are the owner's.

**Art ships without waiting for the owner** (owner rule, 2026-09-28): it merges
once checks pass; the owner reviews it in the game. The PR lists the art it
adds or changes.

## Guidelines Structure

`guidelines/` holds this file, `update-guidelines.sh`, `frontend/` (with
`a11y/`, `angular-guides/`), `backend/`, `fleet/`, `platform/`, `workflow/`,
`onboarding/`, `brobot/`, `discord/`, `marketing/`, `history/` (incidents
behind these rules) and `archive/` (superseded docs, indexed by its README).

## Maintenance

Run `guidelines/update-guidelines.sh` to refresh the vendored Angular docs
under `guidelines/frontend/a11y/` and `guidelines/frontend/angular-guides/`.
