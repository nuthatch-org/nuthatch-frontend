---
title: "Our first external user found the gap our tests missed"
date: "2026-12-13"
description: "An outside builder installed nuthatch 5.25.5, verified it, ran doctor, then pointed the --bloom-check flag, merged to main that day, at five real tip-race blocks on Polygon. 20 of 61 fills were missing. This is the gap they found, why our tests missed it, and the fix that shipped in v5.25.6."
author: "cargopete"
tags: ["nuthatch", "rpc", "polygon", "reliability", "users"]
draft: false
---

_This week nuthatch got its first external user, 孤星: an outside builder, someone with no part in the project, running it on their own workload. Within an afternoon they had found a gap in a feature that was merged the same day. This post is about the gap, and about why one person like that is worth more than anything I can test myself._

---

## What they did

They did what I would hope a careful stranger does. They installed `nuthatch-indexer` v5.25.5 and checked the download against its published sha256 before running it. Then they ran the doctor against two public Polygon RPC endpoints:

```
npx -y nuthatch-indexer doctor
```

It passed cleanly. That part was uneventful, which is how it should be.

Then they went further than I expected anyone to go on day one. They tried `--bloom-check`, a flag from [PR #3328](https://github.com/nuthatch-org/nuthatch/pull/3328), merged on 13 December. It is now in [v5.25.6](https://github.com/nuthatch-org/nuthatch/releases/tag/v5.25.6). They ran it against five real tip-race blocks on Polygon.

## What --bloom-check is for

Near the chain tip, a public RPC endpoint is often not one machine but several nodes behind a load balancer, and they are not always at the same height. A node that has not caught up can answer a log query for a block it has not seen with an empty list, which looks exactly like "nothing happened in this block".

`--bloom-check` exists so we stop trusting that. When an `eth_getLogs` answer comes back empty, nuthatch reads the block headers' `logsBloom`. The bloom is a compact filter in every header that says whether a block _might_ contain logs for a given address and topic. If the bloom says the block might hold matching logs, nuthatch asks another endpoint instead of accepting the empty answer. If the bloom says no, the empty answer stands.

## The gap they found

The case I had covered was a window that came back completely empty. The case they hit was not.

Nuthatch often asks for more than one block at a time. Take the window `[m-1, m]`. The node behind the load balancer had block `m-1` and was lagging on block `m`. It returned block `m-1`'s logs cleanly and silently left out block `m`. The answer was not empty. It held real logs from a real block, so it looked complete.

`--bloom-check` only looked at `logsBloom` when `eth_getLogs` returned a completely empty `[]`. A partial answer never triggered it. On their five blocks, that meant **20 of the 61 fills they were tracking were missing**, with no error and no warning.

That is the worst kind of failure for an indexer. Not a crash, but a table that is quietly short. And the flag written to catch exactly this kind of bad answer did not fire, because the answer was only half wrong.

## Why our tests missed it

Our tests covered a lagging node that returns nothing. None of them covered one that returns part of a window. The first is the obvious failure, so it is the one I wrote down. A node that answers for the blocks it has and drops the rest is just as plausible once you think about it. I had not thought about it. A test suite can only ask the questions its author thinks to ask.

## The fix, shipped in v5.25.6

The fix was merged in [PR #3367](https://github.com/nuthatch-org/nuthatch/pull/3367) and shipped in [v5.25.6](https://github.com/nuthatch-org/nuthatch/releases/tag/v5.25.6). What it does:

- Check `logsBloom` for every block in `[from, to]` that came back with zero logs, not only when the whole window is empty. In their case, block `m` returned no logs while its bloom said it might hold matching ones, so it gets re-asked.
- Read those headers in capped batches, at most 800 blocks per batch, so a wide window does not turn into one enormous request.
- When a re-ask recovers logs, merge them with the original answer and de-duplicate, so block `m-1`'s logs are never counted twice.
- If every zero-log block's bloom says there is no match, keep the answer as it is, with no re-ask.
- With `--bloom-check` off, none of this runs, and it costs nothing.

We then re-ran their five blocks on the released v5.25.6 binary, against a lagging RPC that returned block `m-1`'s logs and silently left out block `m`. Across the five blocks, those blocks held 331 `OrderFilled` logs. Without the flag, none of block `m`'s logs were stored (0 of 331). With `--bloom-check 2`, all 331 were stored, matching a direct `eth_getLogs` read of the same blocks.

To run it yourself:

```
nuthatch dev --dir polymarket-nest --bloom-check 2 --rpc=<url>
```

`--bloom-check` is off unless you pass it.

## Why this matters more than the bug

One real user, running a real workload, found in one afternoon a case our own tests did not cover. I could have written another hundred synthetic benchmarks and not found it, because every one of them would have carried the same assumption I made when I wrote the flag. One real user is worth a hundred synthetic benchmarks.

So, to our first external user, 孤星: thank you. You verified the binary before trusting it, you ran it against real endpoints, and you told us exactly what broke and where. That is the most useful thing anyone can do for a young tool.

If you would like to be the second, start here:

```
npx -y nuthatch-indexer doctor
```

Then tell us what breaks, through the feedback line `doctor` prints or on [GitHub issues](https://github.com/nuthatch-org/nuthatch/issues). The reports that sting are the ones I want.
