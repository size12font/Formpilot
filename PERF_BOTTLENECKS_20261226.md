# Formpilot performance checklist, 26 December 2026

The largest repeatable cost was scanning a long form.
The fastest opportunity on a five-field form was country lookup.
These measurements cover local work with the Prompt API unavailable and Chrome storage returning no saved mappings.

## Runtime priorities

The ranking weighs time spent in each operation and the amount of redundant work.
Times are medians for the whole named workload.
Percentages are inclusive V8 sample shares inside the named function, so overlapping rows must not be added.
Line numbers refer to baseline `49a1e5e`.

| Rank | Work to investigate | Baseline median | Profile evidence | Source |
| --- | --- | ---: | --- | --- |
| 1 | Resolve native label associations once per root | 202.741375 ms per fresh 100-field form in jsdom | `nativeLabels` took 40.71% of extraction samples | `src/content/labels.ts:63-66`, `src/content/extractor.ts:525-546` |
| 2 | Reuse form owner metadata within one extraction | 202.741375 ms for the same form | `formRef` took 34.39% of extraction samples, including repeated heading queries | `src/content/extractor.ts:332-368,442,533-536` |
| 3 | Separate repeated visibility work from necessary live checks | 18.396445 ms for seven fresh jsdom fixtures | `safetySignals` took 61.04% of extraction samples, including 46.56% in jsdom computed style preparation | `src/content/extractor.ts:64-114,441`, `src/content/domRoots.ts:57` |
| 4 | Skip approximate matching when only an exact answer qualifies | 1.768863 ms per three menu searches | `fuzzyScore` took 96.88% of matching samples, including 29.66% in edit distance | `src/content/actuator.ts:118-129`, `src/shared/fuzzy.ts:55-93` |
| 5 | Reuse field safety decisions during synchronous plan assembly | 3.860382 ms per 480-field plan and 0.164304 ms per 24-field plan | `safetyDecision` took 29.34% and 38.20% of plan samples respectively | `src/background/mappingEngine.ts:302,485,631`, `src/shared/safety.ts:32-72` |
| 6 | Count fields once per form | 3.860382 ms per 480-field plan | The form summary loop took 25.10% of plan samples and ran a full filter per field | `src/background/mappingEngine.ts:610-618` |
| 7 | Index recognised country names for repeated lookups | 0.924477 ms per five lookups | `countryIso2` took 78.09% of the 0.419038 ms German plan and 51.21% of the 0.271915 ms contact plan | `src/shared/countries.ts:23-45,61-69`, `src/shared/transforms.ts:158-176` |

## Measurement boundaries

- `bench_20261226.mjs` uses two warm-up batches and seven measured batches per case with Node 22.23.1.
  It validates results outside the timed loop.
  The large case repeats the 24 labelled examples across 20 forms.
  Menu searches cover a match, a miss and an ambiguity across 245, 245 and 246 options.
- The jsdom measurements include HTML replacement and use fixed rectangles, as in the characterization suite.
  A separate muted Chromium 149 run timed extraction after layout with real rectangles.
  Its medians were 0.202 ms for contact, 5.500 ms for 100 fields and 32.850 ms for 300 fields.
- Five default `pnpm test` runs took a median 5.647851 s wall time and 34.542273 s of aggregate CPU time across processes.
  All 353 tests passed in 33 files.
  A profiled parallel run stalled and was excluded.
  The completed single-fork profile attributed 18.46% of runner samples to Vite script transformation.
  The runner profile excludes the fork's internal stacks.
  See `package.json:17` and `vitest.config.ts:4-13`.
- Five `pnpm build` runs took a median 0.722912 s wall time and 1.176388 s of CPU time.
  Node module wrapping took 10.87% of active samples across pnpm and WXT.
  The profile excludes native bundler threads.
  See `package.json:12` and `wxt.config.ts:8-13`.
- The shared `with_bench_lock.zsh` serialized timing and profiling.
  Raw samples, logs, folded stacks and SVG flame graphs are under `/Users/johnnyquach/codex-logs/perf_20261226/profiles/formpilot/baseline/`.
  The `hot.svg` graphs focus on each operation and `all.svg` includes startup.
