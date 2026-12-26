# Formpilot performance report, 26 December 2026

The baseline identified several expensive operations, but the run did not establish a 10× speedup.
The shared benchmark lock remained busy for the comparison window.
No runtime change met the verification requirements within the time budget.

## Verified optimizations

| Bottleneck | Before Median | After Median | Speedup | Commit | Verification |
| --- | ---: | ---: | ---: | --- | --- |
| No verified changes | N/A | N/A | N/A | None | Baseline only |

## Baseline findings

- A fresh 100-field form took 202.741 ms in jsdom including HTML replacement.
  Native label association took 40.71% of extraction samples and form metadata took 34.39%.
  Muted Chromium took 5.500 ms to extract the same form after layout and 32.850 ms for 300 fields.
- Exact menu matching spent 96.88% of samples in fuzzy scoring.
  Three searches took 1.769 ms.
  A normalized equality scan could skip edit distance while preserving duplicate rejection.
- A five-field German form took 0.419 ms to map.
  Country lookup accounted for 78.09% of its plan samples.
  On the 24-field case, repeated safety checks accounted for 38.20% of plan samples.
- The 100-field label index was the first candidate.
  I removed the unverified change from the branch and retained its patch in `labels/change.patch` beside the profiles.
  The candidate has no after measurement or test result.

## Reproduction and evidence

Commit `6ef9bf8` contains [the ranked checklist](PERF_BOTTLENECKS_20261226.md) and [the benchmark](bench_20261226.mjs).
On the unchanged baseline, five default Vitest runs passed all 353 tests in 33 files with a median of 5.648 s.
Five MV3 builds passed with a median of 0.723 s.
The separate Chromium measurement exercised extraction only.
The full Playwright fixtures did not run.

From the worktree root with Node 22.23.1 and the locked dependencies installed, run the following command.

```sh
/Users/johnnyquach/codex-logs/perf_20261226/with_bench_lock.zsh node bench_20261226.mjs
```

The script discards two warm-up batches and prints seven samples and their median in milliseconds per workload.
Raw profiles, folded stacks, timing samples and SVG flame graphs are in `/Users/johnnyquach/codex-logs/perf_20261226/profiles/formpilot/baseline/`.
Open `labels/hot.svg`, `options/hot.svg` or `german/hot.svg` to inspect the main findings.
The interrupted parallel Vitest profile is excluded from the results.
