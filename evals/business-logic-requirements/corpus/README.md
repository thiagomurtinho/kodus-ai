# Historical Business Logic corpus

Frozen 2026-12-23 for [Work #15](https://github.com/thiagomurtinho/kodus-ai/issues/15). It is data for later comparisons; `run.js` does not read it and no floor changes.

| File                        | What it holds                                                                                                                                                |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `historical/pr-*.json`      | Five seed PRs: head and base SHA, contract artifact hashes, the published verdict (variant A), disposition comment ids, one labelled row per verdict line    |
| `historical/sample-62.json` | The 64 published reports on 62 PRs the Pitch audit counted: ids and hashes, not adjudicated                                                                  |
| `seeded-controls/`          | Invented cases: legitimate MET, real gaps, injection, stale version, mixed phases, cross-repo, legacy tracker, and the 13 adversarial scenarios of the audit |
| `holdout.json`              | Ten blind slots, all pending                                                                                                                                 |
| `baseline-a.json`           | Numbers computed from the published verdicts against the proposed labels                                                                                     |
| `adjudication-sheet.md`     | What a person still has to confirm                                                                                                                           |
| `manifest.json`             | sha256 of every file above, and the upstream harness SHA                                                                                                     |

```bash
node evals/business-logic-requirements/corpus/verify.js
```

## No private text here

The source repositories are private and this repository is public. The corpus keeps ids, SHAs, hashes, verdict states and short rationales written for it. Task text, diffs, report bodies and replies are not copied; someone with access reads them by id (`gh api repos/<repo>/issues/comments/<id>`), and `verify.js --remote` checks that the reports still match their hashes. The historical cases therefore cannot be replayed from this repository alone.

## Labels

Every label is **proposed, pending independent review**. It was written by the agent that collected the corpus, from the published verdict, the qa.md and the recorded dispositions, without re-reading the diffs.

- `outcome`: `correct_met`, `true_gap`, `false_red`, `false_green`, `correct_abstain`, `abstained_on_gap`, `spurious_row` (not a criterion, not reported as a gap), `unknown`.
- `errorCause`: `extraction_error` (something that is not a criterion reached the verdict), `phase_evidence_error` (right criterion, wrong phase or unread evidence), or null.
- `expected`: the states a correct verdict may give with today's four states. A post-merge criterion before the merge expects `check_manually`, standing for "not due".

No `false_green` was found in the five seed PRs. False greens are covered only by seeded controls, so their rate is unmeasured.

## What was not run

No model was called: **not run, D10 not authorized**. That covers variants B, C and D, the seeded controls, the holdout and every stability, token and cost number. Seeded controls marked `runnable: true` follow the `cases.json` shape, but `run.js` takes no other case file yet; the rest are specifications.

## Unknown

Model, prompt and Kodus commit of the published reports, tokens, CI at report time, and the qa.md version read by the last report on PR 515.
