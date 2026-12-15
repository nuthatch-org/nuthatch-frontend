---
title: "Burrmill against DuckDB on Nuthatch's own workload: 36 of 44 statements faster, and where it loses"
date: "2026-12-15"
description: "Nuthatch dropped DuckDB for Burrmill in 4.1.0. I ran both engines on the same chain range, machine and 2-thread budget. Rows were identical on all 44 statements both answered, and Burrmill was faster on 36. It is also 21.7x slower on one query, has one maintainer, and is slower than DuckDB 2.0.1 on TPC-H. The scorecard, the method and the caveats."
author: "cargopete"
tags: ["nuthatch", "burrmill", "duckdb", "benchmarks", "sql", "rust", "wasm"]
draft: false
---

Nuthatch has no DuckDB in it since 4.1.0. The engine that answers `nuthatch sql` is [Burrmill](https://github.com/nuthatch-org/burrmill), a Rust analytical SQL engine that I wrote as a DuckDB alternative. It is built on [Apache DataFusion](https://datafusion.apache.org/) and speaks DuckDB's SQL dialect. It is not a port of DuckDB's C++ code.

I moved every nest over between 26 September and 2 October. This week I went back and measured it, because "we switched and nothing broke" is not evidence. I ran the last Nuthatch release that shipped DuckDB (4.0.2) and the current one (5.25.6) over the same chain range, on the same machine, with the same RPC and the same 2-thread default budget. The full scorecard is in [nuthatch#3376](https://github.com/nuthatch-org/nuthatch/issues/3376). This post is the readable version, including the parts that do not flatter Burrmill.

On Nuthatch's workload, Burrmill returned identical rows on all 44 statements both engines answered, and was faster on 36 of them.

If you have followed this, the earlier posts are [Keeping DuckDB](/blog/keeping-duckdb), where I said DuckDB stays, [Replacing DuckDB, after all](/blog/replacing-duckdb-after-all), where I reversed that, and [One engine](/blog/one-engine), the migration retrospective. This one is the check I owed after them.

## What Nuthatch needs from an embedded SQL engine

Nuthatch indexes a chain into sealed segment files and answers SQL over them. The engine sits inside the binary, so what it costs is paid by whoever runs a nest. Four things matter.

- **Exact token amounts.** Wide on-chain values such as a uint256 transfer amount do not fit a float or a 64-bit integer. Nuthatch derives a `DECIMAL(38,0)` column (`*_dec`) beside each one, and a sum over token amounts must be exact or refuse. A wrapped or rounded balance is a wrong answer that looks right.
- **A small memory budget.** People run indexers on small boxes. Resident memory is a cost the user pays whether the query is running or not.
- **Agent-written SQL.** Nuthatch exposes a `sql` tool over MCP, so agents write queries against a nest. A refusal that says what to rewrite is worth more than a wrong number.
- **A browser.** The playground runs the same engine in a tab, with no server.

## Method

All of this is taken from the issue, where the harness output is kept.

- **Hardware.** Apple M5 Pro, 18 cores, 48 GB, macOS (Darwin 25.5.0), APFS SSD. The load average was 2.7 from other processes before the runs started.
- **Builds.** rustc 1.95.0. Nuthatch 5.25.6 (1c50b6b8) on Burrmill v0.5.3 (fb86975), and Nuthatch 4.0.2 (9de8f910) with bundled DuckDB 1.5.4. I chose the real 4.0.2 release over a minimal harness so that DuckDB runs with Nuthatch's own `*_dec` views, guards and budgets.
- **Data.** USDC (Transfer, Approval), WETH (Transfer, Approval, Deposit, Withdrawal) and the USDC/WETH 0.05% pool's Swap, which are the shipped examples' contracts. Mainnet blocks 26,560,000 to 26,610,063, which is 50,064 blocks and 7,601,417 rows. Each version indexed the range itself through a localhost proxy that pins the head, so both sealed the same segments and hold the same 64-block hot tip.
- **Statements.** 63 in total: 4 from the shipped examples and quickstart, 15 from `eval/questions.toml` pointed at real addresses, 27 agent-style analytics queries (joins, windows, QUALIFY, CTEs, string, list and time functions), 11 repros of known issues and 6 error probes.
- **Budget.** Both engines at their defaults: 2 threads and the stock memory budget. The result memo was off on both.
- **Warm and cold.** Latency is the HTTP `/sql` round trip, median and p95. Warm is 10 repetitions after a priming pass. Cold is 5 repetitions, each on a fresh `serve` process. I could not drop the OS page cache, because there is no root on that machine, so "cold" means a cold process and not a cold disk.
- **Correctness.** Each statement ran on both engines and the rows were compared. Two statements with tie-broken order were compared as multisets. A wrong answer is a statement where the engine answered and the answer was wrong.

One limit is stated in the issue and I will repeat it here. The two builds are 2.5 months of Nuthatch apart. Resident memory, ingest speed, on-disk size, binary size and build time include changes that are not the engine. Query latency is the figure that is attributable to the engine.

## The scorecard

Latency in milliseconds, median over the 44 statements both engines answered. The complete table, with p95 and the rows I left out here, is in [the issue](https://github.com/nuthatch-org/nuthatch/issues/3376).

| | Burrmill (Nuthatch 5.25.6) | DuckDB (Nuthatch 4.0.2) |
|---|---|---|
| Statements answered, of 63 | 49 | 50 (one of them wrong) |
| Identical rows where both answered | 44 of 44 | 44 of 44 |
| Wrong answers | 0 | 1 |
| Refused where the other engine answered | 6 | 5 |
| Statements faster, warm | 36 | 8 |
| Warm, sum of medians | 11,739 | 32,173 |
| Cold, sum of medians | 12,207 | 32,658 |
| Geometric mean of time, Burrmill over DuckDB | 0.39 warm, 0.43 cold | 1 |
| Shipped `top_senders` view, warm | 334 | 2,077 |
| Memory at idle | 564 MB | 811 MB |
| Memory peak, warm run | 1,052 MB | 1,501 MB |
| Memory peak, cold run | 845 MB | 1,133 MB |
| Largest gap against this engine, warm | `NOT IN` anti-join: 5,880 (DuckDB 271) | `value_dec = value`: 3,801 (Burrmill 108) |
| Binary, aarch64-darwin | 164.2 MB | 91.9 MB |
| Clean release build | 216 s | 164 s |
| Engine code we own | 102,744 lines, plus 64,637 vendored | 0 |
| Contributors | 1 | 180 in the last 26 weeks |

## Where Burrmill wins, and why it matters for Nuthatch

**Latency on this workload.** The geometric mean of the per-statement time ratio is 0.39 warm and 0.43 cold. Summed over the 44 statements, the warm medians are 11,739 ms against 32,173 ms. The shipped `top_senders` example takes 334 ms where DuckDB took 2,077 ms. DuckDB is faster on the other 8, so use the geometric mean as the summary and read the sum as a feel for it.

**Memory.** Burrmill sits at 564 MB idle and peaks at 1,052 MB in the warm run. The DuckDB build idles at 811 MB and peaks at 1,501 MB. That is 247 MB less at idle and 449 MB less at the peak, over 7.6 million rows. This number includes the 2.5 months of other changes, as above.

**Exact amounts, and answers that are not wrong.** Burrmill checks every sum, product and cast and refuses on overflow instead of wrapping. The type of `sum(...)` over a wide column is `DECIMAL(38,0)` in both builds. Burrmill returned no wrong answer on the set. The DuckDB build returned one: `list()` came back as a Rust debug string. Five more statements on the DuckDB side failed because its ICU extension cannot autoload, which breaks `to_timestamp`, timezone `date_trunc` and a timezone-to-DATE cast. One of them is the shipped `swaps_per_hour` example view. The same five fail on the official DuckDB v4.0.2 release binary, so this is not a quirk of how Nuthatch built it.

**Refusals that say what to do.** When Burrmill will not run a statement it says why and suggests a rewrite. This is what the engine prints for a product that does not fit its type:

```
burrmill: exact arithmetic overflow, refused: Overflow happened on: 10 * 1000000000000000000
  hint: the result does not fit its type and Burrmill will not wrap it. Cast an operand to a wider type (CAST(x AS HUGEINT) or DECIMAL(38,0)), or filter out the rows that are out of range; TRY_CAST gives NULL instead of an error.
```

An agent that reads that can fix its own query. Both engines name the fault on all 6 of the error probes. The difference in the issue is the wording of type errors: Arrow names (`Utf8View + Int64`) on Burrmill, SQL names on DuckDB.

**A browser tab.** Burrmill compiles to wasm32. The browser nest (`embed/`, `/play`) runs it, and there is no DuckDB path in that tree. DuckDB has no path in that tree, so going back would need a second engine for the tab. The [Burrmill demo](https://burrmill-demo.vercel.app) runs entirely in the page.

**One more reason to stay.** Going back is not free. It means undoing a 90-file, 23,960-line removal and 36 commits to the engine adapter since 4.1.0, and users would see timezone and HUGEINT behaviour change.

## Where it loses

I recommended staying on Burrmill in the issue. I also wrote down the case against, and it is a real one.

**The `NOT IN` anti-join takes 5,880 ms against DuckDB's 271 ms.** That is 21.7x slower, and the largest gap against Burrmill in the set. It is the first thing to fix, and the fix is queued. Until it ships, a `NOT IN` over a large table is slow on Burrmill.

**Much of DuckDB's loss comes from one cast.** The `*_dec` columns are derived from text, and DuckDB's text-to-DECIMAL cast is slow. Stock DuckDB 1.5.5 at the same 2 threads and 512 MB takes 1.87 s for `sum(TRY_CAST(value AS DECIMAL(38,0)))` over the same files, and 0.09 s for `sum(CAST(value AS HUGEINT))`. A DuckDB variant that derived `*_dec` through HUGEINT, or stored decoded numerics, would close much of the latency gap. The 4.0.2 build does not do that. So part of what this scorecard shows is Nuthatch's old design on DuckDB, and not only DuckDB.

**With more threads, DuckDB wins more.** At 18 threads, stock DuckDB beats Burrmill on the anti-join (0.045 s), on `count(DISTINCT)` (0.024 s against 254 ms) and on `top_senders` (0.30 s against 334 ms). The scorecard is at Nuthatch's default of 2 threads. I would not generalise it to a big machine.

**It is not the DuckDB of today.** The DuckDB in this comparison is the 1.5.4 that Nuthatch 4.0.2 bundled. DuckDB has since released 2.0.1. Burrmill's own [TPC-H page](https://github.com/nuthatch-org/burrmill/blob/main/docs/bench/tpch.md) measures Burrmill slower than DuckDB 2.0.1 on every query in its last full run, and the [README](https://github.com/nuthatch-org/burrmill#readme) says so in its first paragraph. The claim in this post is about Nuthatch's workload, not about analytical SQL in general. For general analytics, use DuckDB.

**It is one person's code.** Burrmill is about 167k lines that Nuthatch owns: 102,744 in crates and 64,637 vendored. I am the one maintainer. Its pin in Nuthatch changed 50 times in 2.5 months. It has 26 open issues, 7 of them bugs. DuckDB has 180 active contributors. A bus factor of one is a cost, and it goes in the record.

**It refuses things DuckDB answers.** Burrmill refused 6 statements that DuckDB answered: `median` over DECIMAL, `ntile` then `min` over `value_dec`, `list()`, `approx_count_distinct`, and HUGEINT literals of 10^38 or more, twice. DuckDB refused 5 that Burrmill answered, the ICU ones above. The sets are of similar size, but they are not the same set, and a query that works on one will not always work on the other.

**Its own conformance numbers are not clean.** In the Burrmill issues #419 to #427, the sqllogictest run reports open wrong answers in window functions (19), aggregates (46) and functions (186), with 70.9% of records skipped. I did not re-measure those for this post.

**Bigger binary, slower build, and a store I cannot explain.** The Nuthatch binary is 164.2 MB against 91.9 MB. A clean release build takes 216 s against 164 s. The redb hot store is 359 MB on the Burrmill side against 8.5 MB, and I have not found out why. It is not explained by the engine, so I did not investigate it for this post.

**I did not measure the queries that started this.** fusu's and mcelia's queries are not in the 63. Nothing in either repo mentions them, so I have no number for them.

## Reproduce it

The complete scorecard harness, its raw logs and its per-query results are on the machine I ran it on, under `~/burrmill-bakeoff/bench/`. They are not in a repository, and I will not pretend that a command in this post re-creates them. The method above lists every version, the contracts and the block range, so the run can be repeated by building 4.0.2 and 5.25.6, indexing the range and replaying the statements.

What is in the repository and runs from one command is a smaller comparison. `docs/bench/nuthatch.sh` builds Burrmill's bench, fetches the DuckDB 2.0.1 CLI, checks its sha256 against the digest in the script, generates a fixture shaped like a nest, refuses to print any timing until both engines return the same rows, and then times both cold and warm.

```sh
git clone https://github.com/nuthatch-org/burrmill && cd burrmill
docs/bench/nuthatch.sh
```

It needs a Rust toolchain and a C toolchain with `make`, because the bundled DuckDB and jemalloc build from source. I have not run this script for this post, because the box I wrote it on has no `make`. By default it fetches the Linux x86_64 DuckDB CLI. On any other platform, set `DUCKDB=/path/to/duckdb` to a 2.0.1 CLI. It compares Burrmill with DuckDB 2.0.1, not the 1.5.4 in the scorecard, so the numbers will differ from the table. Raw output lands in `docs/bench/nuthatch-517/`.

The overflow refusal above takes under a minute. It uses the prebuilt binary, and I ran these exact lines to get the output shown:

```sh
curl -fsSL https://raw.githubusercontent.com/nuthatch-org/burrmill/main/install.sh | sh
printf 'who,amount\nann,10\n' > one.csv
burrmill q "SELECT amount * 1000000000000000000 * 1000000000000000000 FROM one" one.csv
```

## Links

- The scorecard, with p95 and the rows left out here: [nuthatch#3376](https://github.com/nuthatch-org/nuthatch/issues/3376)
- Burrmill, the engine: [nuthatch-org/burrmill](https://github.com/nuthatch-org/burrmill)
- Nuthatch, the indexer: [nuthatch-org/nuthatch](https://github.com/nuthatch-org/nuthatch)
- Burrmill's TPC-H page, where it loses: [docs/bench/tpch.md](https://github.com/nuthatch-org/burrmill/blob/main/docs/bench/tpch.md)
- Earlier posts: [Keeping DuckDB](/blog/keeping-duckdb), [Replacing DuckDB, after all](/blog/replacing-duckdb-after-all), [One engine](/blog/one-engine)
