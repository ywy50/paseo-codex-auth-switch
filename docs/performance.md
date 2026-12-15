# Performance review

## Results

The benchmark compares the original ledger at `afd3c48` with the indexed ledger. Each column is the median of three alternating fresh Node.js 24.22.3 processes on Linux. The temporary directory was memory-backed.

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

## Reproduce

With the locked dependencies installed, run the benchmark from the checkout.

```bash
npm run bench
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

## Review findings

| Area | Change and remaining cost |
| --- | --- |
| Composer | The old picker fetched every agent and rebuilt every menu every five seconds. Paseo now mounts only visible tabs. A mode update looks up its subscribers in a map and sends only to that agent. Opening a menu still renders one row per configured key. |
| Dashboard | A mounted dashboard subscribes to invalidations and schedules billing rollover. It falls back to a 30-second refresh if disconnected. Session totals are requested only for a specific session. |
| Ledger | The old code cloned and rewrote all samples on every change. Indexed per-event reads and writes now cost logarithmic work. Duplicate reports skip writes. An unchanged settings revision permits constant-time cached summary lookup. Cold totals still scan matching history. |
| Monitoring | Unrelated timeline events return before allocating asynchronous work. Only the current turn is held per watched agent. Reports arriving after the next turn starts can remain unmeasured. Check billing before relying on an estimate. |
| Authentication | Switching still reads the selected key and reopens the agent. Unchanged symlinks and configuration avoid repeat writes. Keys are never cached by the picker. |
| Settings | Indexed key lookups replace repeated scans. Collapsed time zone controls skip catalog searches. Partial time edits no longer try to format invalid dates. |

The tests exercise migration retries, same-millisecond resets, duplicate reports, late costs before the next turn, subscription cleanup, per-session isolation and credential rotation. The browser harness uses a simulated host. No production conversation or paid request is part of these measurements.
