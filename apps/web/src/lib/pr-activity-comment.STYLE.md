# PR activity comment — copy style guide

The sticky `<!-- buildd-activity -->` comment that `pr-activity-comment.ts`
renders on every PR buildd works. It gets read on phones, often by someone
deciding whether to step in, so every rule below comes down to two things:
**say only what is true right now, and keep it short.**

## Shape

```
**buildd** · <glyph> **<Headline>** · <status tail> · [Open in Buildd](…)

- `0m` Review queued
- `+1m` Reviewing
- `+9m` Changes requested · fix 1 of 3 queued · [Open in Buildd](…)
  <details><summary>Reviewer feedback</summary> … </details>
- `+14m` Fixing · fix 1 of 3

<sub>Started Sep 23, 07:31 EDT · edited in place by buildd</sub>
```

- **One status line**, then a **timeline**, then a **footer**. No heading, no
  "Activity" wrapper.
- The header is the newest *state*. Asides (`lede_corrected`) show up in the
  timeline and never replace the header.

## The status must be true

| Phase | Kind | Header | Motion |
|---|---|---|---|
| reviewer filed, not claimed | `review_queued` | ○ Review queued / Re-review queued · after fix N of M · waiting for an agent | none |
| worker claimed the reviewer | `reviewing` | Reviewing / Re-reviewing · after fix N of M | spinner |
| changes requested, fix not claimed | `review_changes_requested` | ○ Fix N of M queued · waiting for an agent | none |
| CI red, fix not claimed | `ci_fixing` | ○ CI fix N of M queued · waiting for an agent | none |
| migration-number collision, fix not claimed | `migration_collision_fixing` | ○ Migration slot conflict · fix N of M queued · waiting for an agent | none |
| worker claimed the fix | `fix_started` | Fixing · fix N of M | spinner |
| fix pushed | `changes_pushed` | ○ Pushed `abc1234` · waiting on checks | none |
| fix still unclaimed past the threshold (maintenance sweep) | `fix_waiting_runner` | ○ CI fix N of M queued · waiting for a runner since <time> | none |
| worker claimed the same fix again | `fix_started` (repeat) | Retrying fix N of M · previous run failed: <reason> | spinner |
| fix task finished | `fix_ended` | ○ Fix N of M finished · waiting on checks (or `ended · failed: <reason>`, `ended · run 2 · failed before starting: <reason>`) | none |
| fix task finished, PR head where it started (legacy) | `fix_no_change` | ○ Fix N of M made no change (agent summary in a note; the next fix or escalation follows as its own row) | none |
| approved, auto-merge pending | `review_approved` | ✓ Approved · merging once checks pass | none |
| approved, human merges | `review_approved_awaiting_human` | ✓ Approved · ready to merge | none |
| needs a human | `review_escalated`, `review_failed`, `human_review_required`, `ci_exhausted` | ⚑ … · needs a human | none |
| done | `merged`, `human_override_merge`, `review_superseded_by_merge` | ✓ Merged … | none |
| queued/running fix cancelled, reviewer approved first | `fix_superseded_by_approval` | ✓ Fix cancelled · already approved | none |
| other queued work cancelled by a supersession rule (aside) | `work_superseded` | Superseded · fix cancelled · PR closed (row only) | none |
| abandoned | `closed_unmerged` | ✕ Closed without merging | none |
| a push left no diff against the base (GitHub closes the PR) | `branch_matches_base` | ⚑ Branch now matches its base · needs a human (row: `PR closed by GitHub · last good head abc1234`) | none |
| fix ended, GitHub head unchanged (kernel) | `push_pending` | ○ Fix N of M not on GitHub yet · waiting for the push | none |
| push recovery gave up (kernel) | `push_undeliverable` | ⚑ Fix never reached GitHub · needs a human | none |
| release, integration or mission branch refresh PR composed of reviewed changes (kernel) | `composition_verified` | ✓ Composition verified · every change was reviewed at its own head | none |
| the novel paths of a composed PR approved by a delta round (kernel) | `composition_delta_approved` | ✓ New changes approved · this review covered only the new paths | none |
| base branch fails the same checks (kernel trunk breaker) | `blocked_on_trunk` | ○ Blocked on a red base branch · CI retries paused until the base is green | none |
| base branch green again (kernel trunk breaker) | `trunk_recovered` | ✓ Base branch green again · resuming | none |
| head branch carries another open PR's commits (aside, `lib/pr-stacked.ts`) | `stacked_on` | Stacked on #N (row only; note: rebase onto the base, or wait for #N to merge) | none |

## A kernel-owned PR: one state line

Living Spec fa62b865 R-51 (one review loop). For a PR the kernel owns, the
comment is the delivery's review reading and nothing else:

```
**buildd** · <glyph> **<state line>** · [Open in Buildd](…)

<sub>Started Sep 23, 07:31 EDT · edited in place by buildd</sub>
```

- The state line is `DeliveryView.review.stateLine`, the same words the task
  page, get_pr and explain show, regenerated at every delivery version and
  edited in place (`renderDeliveryActivity`). One comment per PR.
- No timeline, no findings, no rounds line, no reviewer feedback and no
  escalation prose. The decision, the findings and the history live in Buildd;
  GitHub gets a review only for new or changed code findings (R-49), and the
  `Buildd / Review approval` status is the merge gate.
- "Repairing" is never the state of a base refresh (that reads "Updating
  branch"), and an approved PR reads "Approved · awaiting merge" until it merges
  (docs/specs/task-page.md, State mapping). While buildd captures design
  evidence it reads "Collecting evidence".

The timeline rules below are for a PR the kernel does not own (a legacy
delivery), which still appends rows.

Rules:

- **Nothing says "fixing" or "pushing" until a worker has claimed the task.**
  `fix_started` is written only by the claim route
  (`pr-activity-fix-claimed.ts`), after the atomic claim. A queued fix reads as
  *queued*.
- **Nothing says "reviewing" until a worker has claimed the reviewer.**
  Filing a reviewer task writes `review_queued`; `reviewing` is written only by
  the claim route (`announceReviewClaimed` in `pr-activity-fix-claimed.ts`).
  A reviewer that no worker will take reads as queued for as long as it waits.
- **Nothing says "fixing" after the fix task has ended.** The worker's terminal
  update writes `fix_ended` (`announceFixEnded`, same module), and the next red
  CI result appends `ci_fixing` or `ci_exhausted` after it.
- **The spinner means an agent is working right now.** Queued, waiting on
  checks and approved are not motion.
- **Always give the iteration** ("fix 1 of 3") when there is one, and link the
  task that is doing the work.
- **The counter never silently repeats.** A second claim of the same iteration
  reads `Retrying fix 1 of 3 · run 2`, and its header names how the previous
  run ended (`previous run failed before starting: runner environment`). That
  run's end reads `Fix 1 of 3 ended · run 2 · …`. Counted at render time from
  the `fix_started` rows, so older comments renumber on their next edit.
- **A failed fix says why, in a few words.** `fix_ended` carries `reason`
  (`safeFailureReason`: a known cause or failure class, the words a failed
  task's row shows) and `beforeStart` (the run ended with no turns). Never raw
  error text; a cause that could hold a credential, a link or an address is
  dropped and the row just says `failed`. The row clips the reason to fit; the
  header has it whole.
- **A fix nobody has claimed says it waits for a runner.** Past 15 minutes
  unclaimed, the maintenance sweep appends `fix_waiting_runner` once per task
  (`lib/pr-activity-fix-waiting-sweep.ts`). Its header carries the
  one other absolute time the comment shows, the time the fix was queued: a
  fixed instant, so it never goes stale.
- **Name the task in the header when its title is known** — `Waiting for fix
  task: <title>` (or `Fixing: <title>` once claimed) replaces the generic "Fix
  N of M queued" headline, so a reader sees which task, not just a count. The
  row text and the link label are unaffected; only the header changes, since
  the row budget below has no room for a title. Entries with no `taskTitle`
  keep the existing headline — this is additive, not a second format.

## Status vocabulary

Use these words and no synonyms. They match the dashboard (`CondensedTimeline`,
`PrStatusLine`): lowercase after the first word, `·` as the only separator.

review queued · re-review queued · reviewing · re-reviewing · changes requested · queued · still queued · fixing ·
retrying · finished · made no change · ended · failed before starting · pushed · waiting for a runner ·
waiting for an agent · waiting on checks · approved · ready to merge ·
needs a human · merged · closed without merging

A PR's end states are the terms catalog's words (`packages/shared/src/terms.ts`,
`docs/design/terms.md`): Merging, Merged, Merged in #N, Closed without merging.
Never "landed", "landing", "shipped", "delivered" or "held" as a state.

Avoid: "buildd is on it", "working on", "applying", "attempt" (say "fix"),
exclamation marks, and anything that narrates intent instead of state.

## Length

- **Timeline row: 6–10 words** of visible text (links count as their label).
  Tests hold every row to 64 visible characters.
- **`detail`: a few words**, 60 characters at most. Anything longer is moved
  into a note automatically, so a long `detail` never breaks the layout. It is
  still wrong, though: pass `note`.
- **`note`** holds long text: reviewer feedback, an escalation reason, the
  original lede. It is always collapsed in `<details>` under its row and
  clipped at 1,200 characters. The task or the review has the full text.
- No email addresses, role slugs or confidence scores in the comment. The
  dashboard keeps the audit trail, and a public PR is not the place for it.

## Time

- **One absolute timestamp**, in the footer ("Started …"), in the team's zone.
- **Rows show offsets from the start** (`0m`, `+9m`, `+1h 4m`).
- **No relative "5m ago".** A GitHub comment is static between edits, so a
  relative time would go stale the moment it's posted. An offset is always
  correct.

## Glyphs

Four, each with one meaning. Rows only carry the outcome glyphs.

| Glyph | Meaning | Header | Row |
|---|---|---|---|
| spinner GIF | an agent is working right now | yes | never |
| `○` | nothing running: queued, or waiting on checks | yes | no |
| `✓` | good outcome: approved, merged | yes | yes |
| `⚑` | a human has to act | yes | yes |
| `✕` | closed without merging | yes | yes |

No emoji. They render inconsistently across GitHub clients and turn a
timeline into decoration.

## Adding a kind

1. Add it to `PrActivityKind` and `KNOWN_KINDS`.
2. Add its row to the table above, and pick its words from the vocabulary.
3. Add a `present()` case: label, tone, and `headline`, `status` or `noteLabel`
   only if they're needed.
4. Add a test in `pr-activity-comment.test.ts` for its header and its motion.
