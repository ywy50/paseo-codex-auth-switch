# Performance review

## Native composer menu after 0.1.0

Paseo needs all menu items when the button is registered. The plugin sends IDs and names once per visible conversation and again when the settings revision changes. It shares a single registration and subscription across panes showing the same conversation. Later mode changes still use the compact payload on hosts with a revision. A reconnect starts with a full menu.

Building and updating a native menu takes work proportional to the number of configured keys. There is no periodic agent scan. The earlier collapsed picker benchmarks below measure message decoding only. They exclude the native menu and its initial key list.

## Third review against 3e48f5b

The biggest savings came from keeping priced turns, corrections and resets local to the affected key. Repeated reads of one session reuse its total. Existing databases, picker messages and credential files keep the same formats.

### Measurements

Medians from five alternating runs on Linux with Node.js 24.22.3. Both checkouts used the same scripts, dependencies and memory-backed temporary storage. Each run used 50,000 synthetic samples across 1,000 agents and 20 keys. Both workloads ran in fresh processes.

| Operation | Previous | Current | Change |
| --- | ---: | ---: | ---: |
| 200 priced reports with refresh, CPU | 107.43 ms | 24.96 ms | −76.8% |
| Same reports, sampled peak heap growth | 1,072,416 B | 827,632 B | −22.8% |
| 200 unpriced reports with refresh, CPU | 24.02 ms | 24.07 ms | +0.2% |
| Same reports, sampled peak heap growth | 956,664 B | 892,208 B | −6.7% |
| 100 manual corrections with refresh, CPU | 943.76 ms | 100.22 ms | −89.4% |
| Same corrections, sampled peak heap growth | 34,438,400 B | 856,072 B | −97.5% |
| 1,000 repeated reads of one session total, CPU | 16.34 ms | 0.93 ms | −94.3% |
| Same reads, sampled peak heap growth | 387,136 B | 136,784 B | −64.7% |
| 1,000 collapsed picker events, decoding CPU | 4.22 ms | 4.18 ms | −0.9% |
| Same events, retained heap | 151,136 B | 161,648 B | +7.0% |
| Active benchmark, peak process RSS | 158.50 MiB | 130.03 MiB | −18.0% |
| Mixed benchmark, CPU | 213.19 ms | 192.43 ms | −9.7% |
| Mixed benchmark, peak process RSS | 128.95 MiB | 114.98 MiB | −10.8% |
| Mixed benchmark, legacy import wall time | 118.22 ms | 104.29 ms | −11.8% |

The active benchmark rotates writes and corrections across keys. It measures each phase separately. Corrections are a stress test. Most sessions make far fewer corrections. Heap growth is relative to a collection before each phase, sampled after each dashboard refresh or every 50 session reads. The picker still sends 81,000 bytes and retains all decoded objects for the measurement. Its heap reading increased in this run. Short CPU timings and garbage collection vary between runs. Process RSS includes Node, fixture construction and SQLite. The tests exclude desktop memory, RPC transport and model requests. No workload reached 10,000× in this round.

### Complexity and safeguards

- **Active dashboard.** After an indexed database write, a new in-cycle sample takes constant work to update the affected key. The report copies one reference per key and replaces changed rows. Corrections, resets, replacements, future timestamps and out-of-cycle reports requery the affected key. A rollover, settings change or backwards clock can still rebuild the full report.
- **Amounts.** Sample totals use the existing nine-decimal precision. Opening balances and corrections stay separate until the final calculation. A priced update uses SQL if historical samples have finer precision or the raw lifetime total would exceed $100,000. This is an internal rounding safeguard. There is no spending limit.
- **Sessions.** A one-entry cache makes repeated reads of the same session constant time until a priced update, future charge, backwards clock, agent change or close. A cold read scans that agent's indexed costs. The plugin owns its database while running.
- **Schedules.** At most 64 time zone formatters and 64 monthly windows are cached. Manual resets apply separately to each key. Future corrections and resets expire cached reports at their timestamps.
- **Migration.** Large histories validate samples in place. Invalid inputs still pass through the full schema for precise error locations. Reading JSON and indexing history still depend on input size.

### Reproduce the third review

With the locked dependencies installed, use the same extended benchmark for both checkouts.

```bash
baseline=$(mktemp -d) &&
git archive 3e48f5b | tar -x -C "$baseline" &&
cp tools/bench-active.mjs "$baseline/tools/" &&
ln -s "$PWD/node_modules" "$baseline/node_modules"
```

Compare the current dashboard with 901 fresh reports from the previous implementation. Additional tests cover fractional costs, large balances, immutable reports, time changes and stream recovery.

```bash
CODEX_BENCH_REFERENCE="$baseline" npm test
```

Run both workloads five times and compare the median of each measurement.

```bash
for run in 1 2 3 4 5; do
  for checkout in "$baseline" "$PWD"; do
    echo "$run $checkout"
    node --expose-gc --import tsx "$checkout/tools/bench-active.mjs"
    node --expose-gc --import tsx "$checkout/tools/bench.mjs"
  done
done
```

## Second review against 1fd3423

An open dashboard was the largest remaining cost. Every new turn discarded every key's summary, even when only one missing-cost count changed. The earlier benchmark mostly measured repeated reads between writes. This review adds a refresh after **each** write and tests the login label separately from the open menu.

### Measurements

Medians of five alternating runs of each checkout in fresh Node.js 24.22.3 processes on Linux. Both versions used the same dependencies, scripts and memory-backed temporary storage. These are plugin benchmarks with synthetic data. They exclude the host application, model inference and network latency.

| Workload | Previous | Current | Reduction |
| --- | ---: | ---: | ---: |
| 200 unpriced writes and dashboard refreshes, CPU | 1,630.8 ms | 22.0 ms | 98.6% |
| Same workload, sampled peak JS heap growth | 32.92 MiB | 0.91 MiB | 97.2% |
| 200 priced writes and dashboard refreshes, CPU | 1,755.8 ms | 98.4 ms | 94.4% |
| Same workload, sampled peak JS heap growth | 32.78 MiB | 1.02 MiB | 96.9% |
| 1,000 collapsed picker events, serialized bytes | 728,000 | 81,000 | 88.9% |
| Decoding, validating and checking those labels, CPU | 11.20 ms | 3.36 ms | 70.0% |
| Retained heap for those decoded events | 1,711,296 B | 151,304 B | 91.2% |
| Active benchmark process peak RSS | 169.8 MiB | 155.6 MiB | 8.4% |
| Earlier mixed benchmark, CPU | 261.1 ms | 177.3 ms | 32.1% |
| Earlier mixed benchmark, process peak RSS | 129.5 MiB | 129.4 MiB | 0.1% |
| Initial legacy import, wall time | 160.8 ms | 94.3 ms | 41.4% |

The active tests start with 50,000 samples, 1,000 agents and 20 keys. They rotate writes across the keys. The picker test splits 1,000 snapshots evenly between normal login and a selected API key. It measures the JSON payload and client decoding, excluding the subscription setup. It deliberately holds the decoded events for the heap comparison. The actual collapsed picker keeps just the label.

The dashboard heap measurement samples JavaScript heap usage after each refresh relative to an initial garbage collection. It includes temporary objects and varies with garbage collection. Process peak RSS includes the fixture, Node runtime, SQLite and native allocations. Neither measures the memory of a running Paseo desktop. The earlier mixed benchmark's retained heap rose from 466,072 to 481,064 bytes. Its 200 unchanged reads took 0.19 ms before and 0.20 ms after. There was no 10,000× improvement over the already optimized version.

### Review findings and behavior

- **Dashboard.** A new in-cycle turn without a cost updates a count and first timestamp in constant work per affected key. Multiple changes coalesce. Priced turns and replacements rerun SQLite's original sums for the affected key to preserve rounding. The full response still copies one reference per key. Settings changes, rollover, reset and corrections retain the full refresh path. Historical summaries that request all session totals keep the original aggregation.
- **Picker.** A closed picker requests at most the selected name, using an indexed lookup. Opening it still retrieves all choices in order. Older clients that omit the optional flag still get the complete response. Selecting, renaming, removing and switching back keep their existing labels and semantics.
- **Import.** Large imports validate in chunks and insert in batches inside the original transaction. The unique event index is active throughout. Secondary indexes are built after loading. Existing SQLite databases require no migration. JSON parsing and cold history reads still scale with the input size.
- **Settings.** Successful time zone validations use a bounded cache. The search stops after the same first eight matches. The test previews for the picker, settings and spending remained byte-identical.
- **Authentication and monitoring.** Key rereads, busy-session guards, agent reload, rollback and credential cleanup are unchanged. The previous limitations remain. A late cost can be missing after the next turn begins. A synthetic app-server login cannot establish billing or prove a live account switch.

### Reproduce the comparison

Install the locked dependencies as described in the [README](../README.md). Prepare a temporary copy of the previous version with the same benchmark harness and toolchain.

```bash
review=$(mktemp -d) &&
git archive 3e48f5b | tar -x -C "$review" &&
ln -s "$PWD/node_modules" "$review/node_modules" &&
baseline=$(mktemp -d) &&
git archive 1fd3423 | tar -x -C "$baseline" &&
cp "$review/tools/bench-active.mjs" "$baseline/tools/" &&
ln -s "$PWD/node_modules" "$baseline/node_modules"
```

In the same shell, compare 901 reports from the current dashboard with fresh SQL results from the previous checkout. The test includes late counters, missing costs, out-of-order and future times, manual resets, corrections, clock reversal, time zones and rollover. Without the environment variable, the regression test compares against uncached results from the current checkout.

```bash
CODEX_BENCH_REFERENCE="$baseline" npm --prefix "$review" test
```

Alternate both workloads five times to reproduce the measurements.

```bash
for run in 1 2 3 4 5; do
  for checkout in "$baseline" "$review"; do
    echo "$run $checkout"
    node --expose-gc --import tsx "$checkout/tools/bench-active.mjs"
    node --expose-gc --import tsx "$checkout/tools/bench.mjs"
  done
done
```

## First review against afd3c48

The benchmark compares the original ledger at `afd3c48` with the indexed ledger at `1fd3423`. Each column is the median of three alternating fresh Node.js 24.22.3 processes on Linux. The temporary directory was memory-backed.

| Measurement | Original | Indexed |
| --- | ---: | ---: |
| CPU for the mixed workload | 5,373.5 ms | 239.7 ms |
| Peak process RSS | 416.1 MiB | 130.3 MiB |
| Retained JavaScript heap increase after the first summary | 7.90 MiB | 0.44 MiB |
| Initial JSON load or one-time migration, wall time | 36.43 ms | 155.38 ms |
| 200 unchanged summary reads, wall time | 3,172.25 ms | 0.19 ms |
| 20 duplicate reports, wall time | 935.24 ms | 0.71 ms |
| 20 new reports, wall time | 913.55 ms | 1.84 ms |

CPU fell 95.5% and peak process RSS fell 68.7%. The mixed workload used about 22 times less CPU. Only the cached read loop exceeded 10,000×. That short interval is sensitive to timer resolution. It measures returning cached results inside the server, before serialization, RPC or rendering.

The first import costs more because it validates and indexes history. SQLite uses synchronous calls in the plugin subprocess. A large import or cold summary can delay other plugin requests. Performance on persistent storage depends on filesystem and transaction latency.

### Reproduce the first review

With the locked dependencies installed, run the indexed version from the first review in a temporary checkout.

```bash
indexed=$(mktemp -d) &&
git archive 1fd3423 | tar -x -C "$indexed" &&
ln -s "$PWD/node_modules" "$indexed/node_modules" &&
node --expose-gc --import tsx "$indexed/tools/bench.mjs"
```

For a comparison, run the same harness against the original ledger and shared modules in a temporary directory. This uses the current toolchain for both versions and leaves the working tree alone.

```bash
baseline=$(mktemp -d) &&
git archive afd3c48 server shared package.json | tar -x -C "$baseline" &&
mkdir "$baseline/tools" &&
cp tools/bench.mjs "$baseline/tools/" &&
ln -s "$PWD/node_modules" "$baseline/node_modules" &&
node --expose-gc --import tsx "$baseline/tools/bench.mjs"
```

The fixture has 50,000 turns, 1,000 agents, 20 keys and one stable settings revision. The harness checks cycle totals before and after writes. CPU includes initial loading, garbage collection, the first summary, repeated reads, duplicate events, appends, a fresh summary and close. RSS includes Node, imports and fixture creation. Heap deltas exclude native SQLite allocations. These are synthetic measurements of the ledger only.

### First review findings

| Area | Change and remaining cost |
| --- | --- |
| Composer | The old picker fetched every agent and rebuilt every menu every five seconds. Paseo now mounts only visible tabs. A mode update looks up its subscribers in a map and sends only to that agent. Opening a menu still renders one row per configured key. |
| Dashboard | A mounted dashboard subscribes to invalidations and schedules billing rollover. It falls back to a 30-second refresh if disconnected. Session totals are requested only for a specific session. |
| Ledger | The old code cloned and rewrote all samples on every change. Indexed per-event reads and writes now cost logarithmic work. Duplicate reports skip writes. An unchanged settings revision permits constant-time cached summary lookup. Cold totals still scan matching history. |
| Monitoring | Unrelated timeline events return before allocating asynchronous work. Only the current turn is held per watched agent. Reports arriving after the next turn starts can remain unmeasured. Check billing before relying on an estimate. |
| Authentication | Switching still reads the selected key and reopens the agent. Unchanged symlinks and configuration avoid repeat writes. Keys are never cached by the picker. |
| Settings | Indexed key lookups replace repeated scans. Collapsed time zone controls skip catalog searches. Partial time edits no longer try to format invalid dates. |

The tests exercise migration retries, same-millisecond resets, duplicate reports, late costs before the next turn, subscription cleanup, per-session isolation and credential rotation. The browser harness uses a simulated host. No production conversation or paid request is part of these measurements.
