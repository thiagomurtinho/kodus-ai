# Code Review benchmark corpus

The frozen cases a baseline of the review is measured on. It holds pointers, SHAs, hashes and labels. It holds no review text, no code and no answer key: the sources are private and this repository is public.

| File | Holds |
|---|---|
| `manifest.json` | contract and harness pins, class definitions, denominators, file hashes, holdout slot, baseline status |
| `corpus.json` | the cases, by class |
| `labels.json` | two label slots per historical finding |
| `corpus.js` | the checks: provenance, adjudication, leakage, hashes |
| `blind.js` | the reviewer's read boundary |
| `report.js` | the baseline report |
| `harvest.js` | rebuilds the historical comments from GitHub |

```bash
node evals/scorer/benchmark/corpus.js            # check
node evals/scorer/benchmark/corpus.js --freeze   # after an intended change: rewrite hashes and denominators
pnpm test evals/scorer/benchmark                 # the fixtures and negative cases
```

## Classes

- **historical_contaminated:** every comment the reviewer published from 2026-11-25 to the contract's date on two private repositories. The pull requests answered them, so no reviewer is blind to these.
- **calibration:** the seeded sandbox sets (15, 12 and 4 defects). Their answer key has circulated. Use them to tune, never to decide.
- **holdout:** empty. It is frozen when its cases exist.
- **extras:** findings outside a seeded key. Empty: the scoreboard's extras are not adjudicated. Once adjudicated they are scored apart and never enter recall.
- **clean_controls:** two sandbox changes without seeded defects, both already reviewed.

`seeded_scorecards` copies single trials from the scoreboard. They are not a baseline of this corpus.

## Adjudication

A finding's `disposition` is `true`, `refuted` or `unresolved`. It leaves `unresolved` only when two different adjudicators give the same verdict with evidence. A pull request author agreeing or disagreeing is not evidence: replies are linked in `corpus.json` and decide nothing.

Today every second label is `pending independent review`, so every disposition is `unresolved`. To add one, replace the pending slot with `{ "adjudicator", "disposition", "evidence": [...] }`, set `disposition` to what the two labels give, and run `--freeze`.

`severity` is the reviewer's own badge. `rc-provisional-*` root causes are one per comment; group duplicates while adjudicating.

## Blind runs

A reviewer under test gets `openBlindCase(files)`: the case's input in a fresh directory, and a reader that refuses paths outside it. Scorer gold, scorecards, closed pull requests on the same code and earlier reviewer feedback are refused. This is not OS isolation: a reviewer that runs commands also needs its own sandbox with no GitHub token.

## Holdout

12 new seeded defects and 4 clean changes, written by someone who does not tune the reviewer. The repository records `id`, `input_sha256` and `answer_key_sha256`. The key itself lives outside this repository and outside the repository under review.

## Baseline

`not_run`: paid runs are not authorized (D10). `report.js` reports recall and precision for the `candidate`, `verified`, `selected` and `published` stages, with min, median and max over repeats. It reports `not_run` with a reason when an input is missing.

External benchmarks (ReviewBench, SWE-PRBench, ContextCRBench) are named and not pinned: no revision was fetched for this freeze.
