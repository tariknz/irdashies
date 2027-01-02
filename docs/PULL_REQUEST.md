# Pull requests to upstream

This repository is a fork. `origin` points to your fork; `upstream` is
`tariknz/irdashies`. If `upstream` is missing, add it with
`git remote add upstream https://github.com/tariknz/irdashies.git`. Open PRs
against **upstream `main`** from a feature branch on your fork, never from
`main`.

The format workflow (`.github/workflows/pr-format.yml`) runs
`tools/check-pr.mjs` on every PR open, edit and push. A PR that ignores the
rules below stays red.

## 1. Sync and branch

```bash
git fetch upstream
git switch -c fix/short-description upstream/main
```

Use a `feat`, `fix`, `perf`, `refactor`, `docs`, `test`, `build`, `ci`,
`chore`, `style` or `revert` branch name. Never commit directly to `main`.
Preserve existing dashboards and profiles.

## 2. Make the change

- Read `docs/ARCHITECTURE_RULES.md` before a non-trivial change.
- Keep full precision for telemetry, timing, fuel and lap recording; deliver
  only the fields and rate each widget needs. Follow `DESIGN_SYSTEM.md` for
  settings UI.
- Keep synchronous I/O out of the frame loop and main process after startup.
- Test lifecycle changes across disconnects, session switches and replay seeks.

## 3. Run the checks you claim

Run what the changed files require and report only what you actually ran:

```bash
npm test -- --run
npm run lint
npm run build-storybook
```

For telemetry changes:

```bash
git lfs pull --include="test-data/telemetry/ai-race-10min.irdt"
npm run test:replay:curated
```

For capture or tape changes, also run `bash tools/test-native-capture.sh` on a
Unix shell. Investigate snapshot or hash mismatches before updating expected
output; the curated replay is required for telemetry changes.

## 4. Commit and push

Commit with a conventional subject (same types as above), e.g.
`fix: standings freeze after disconnect`. Push the branch to your fork:

```bash
git push -u origin fix/short-description
```

## 5. Title

Must match `tools/conventional-title.mjs`:

```text
<type>(optional-scope)!?: <problem solved or outcome achieved>
```

Describe the user-visible problem solved or capability gained, not the
implementation action. Keep it concise enough to understand without the diff.

Good: `fix: standings freeze after disconnect`
Avoid: `fix: update standings selector`

## 6. Body

Copy `.github/pull_request_template.md` **verbatim**. Preserve every heading,
HTML comment, guidance line, checkbox and their order; `check-pr` compares the
structure. Fill in the sections and do not delete the template guidance.

- **Description** — the problem, its effect and how the PR resolves it, plus
  the exact validation performed (automated, Storybook, manual, real iRacing).
- **Performance** — leave blank for routine changes. For hot paths (SDK
  polling, per-frame work, IPC delivery, subscriptions, frequent rendering),
  explain the expected impact and how you limit it. For a performance
  improvement or a `perf` title, include a report link or a relevant
  before/after measurement, e.g. `before 120 renders/lap, after 40`.
- **Screenshots** — required for every visual change, with real GitHub
  attachments, not prose or local paths:
  - existing UI: Before and After images, each on its own line;
  - new UI: write `New UI.` under Before and attach an After image;
  - non-visual change: leave Before empty and write under After
    `No visual change. <reason>`.
    Keep review images outside the repository; upload with `gh --attach`.
- **Type of Change** — check at least one applicable box.
- **Checklist** — check only items you actually completed. Never claim
  iRacing testing or Discord discussion you did not do.

## 7. Open the PR against upstream

Open the PR with base `tariknz/irdashies:main` and head
`<your-username>:<branch>`. Use a published, ready-for-review PR unless the user
explicitly asked for a draft or a visual PR's required screenshots cannot be
uploaded yet; in that case keep the PR in draft until the screenshots are
attached. If the branch already has an open PR, update it instead of creating a
duplicate.

```bash
gh pr create --repo tariknz/irdashies \
  --base main --head <your-username>:fix/short-description \
  --title "fix: standings freeze after disconnect" \
  --body-file /tmp/pr-body.md
```

With `gh` attachment support, pass screenshots to `gh pr create`/`gh pr edit`
with `--attach /path/to/image.png` and local Markdown references in the body
file; `gh` replaces them with uploaded URLs.

## 8. Verify before reporting done

Read the PR back and confirm the URL, target branch, head SHA, open state and
`isDraft: false` (unless a draft was requested or screenshot uploads are
blocked). Confirm attached images render and no local paths remain. Keep the
PR green: address CI and review comments on the same branch; publishing alone
does not authorize merging.
