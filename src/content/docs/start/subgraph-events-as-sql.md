---
title: "Your subgraph's events as SQL in 10 minutes"
description: "Point nuthatch at a subgraph manifest, index the events it declares and query them as SQL. Measured on five public subgraphs, with the limits stated."
order: 3
checked: 5.25.4 (2026-12-08)
---

The limit first: nuthatch runs no mappings and gives you raw events only. It never executes the
AssemblyScript in a subgraph, so no entities are built, and a contract the mapping discovers at run time
is not followed. It reads the manifest, indexes the events the manifest declares for fixed addresses (and
for factory-created contracts where `init` can name the rule) and exposes them as SQL over HTTP. It is not
a drop-in GraphQL replacement, and nothing on this page makes it one. What you get is a table per
declared event, which is enough to check a manifest or to build a
[fallback](/docs/build/subgraph-fallback/) for reads that come straight from events.

Everything below was run on 2026-12-08 with the released `nuthatch 5.25.4` binary, installed with the
documented one-liner into an empty `HOME`. The numbers come from those runs, except where a line says 5.25.7.

On 2026-12-26 the install and every `init` were run again with `nuthatch 5.25.7` on macOS (arm64), from an
empty directory. Nothing that reads the chain was re-measured, so every `dev` timing, row count and
comparison below is still from 5.25.4.

## 1. Install

```sh
time (curl -fsSL https://nuthatch-indexer.com/install.sh | sh)
export PATH="$HOME/.local/bin:$PATH"
nuthatch --version
```

The installer downloads the release tarball and checks its SHA-256 before it installs anything. Measured
with 5.25.7: 4 s, and `nuthatch 5.25.7` (the same script, saved to a file and run with `sh`). The
installed binary has the same SHA-256 as the one inside the v5.25.7 release tarball.

## 2. Get the subgraph

Any public subgraph repository with a `subgraph.yaml` works. The worked example is Lido's, which declares
13 contracts:

```sh
git clone --depth 1 https://github.com/lidofinance/lido-subgraph.git
```

`--from-subgraph` takes the path to the manifest file (a directory is refused), a URL to a `subgraph.yaml`,
or a deployment CID (`Qm…` or `ipfs://Qm…`). I ran the local path on every subgraph below; a CID was not
run. Per `nuthatch init --help`, bytes fetched by CID are checked against it, and bytes no gateway can prove
are accepted with an `UNVERIFIED` warning. With a local manifest there is no such warning, and none
appeared.

A repository that only ships a `subgraph.template.yaml` with `{{placeholders}}` has to be rendered first.
Uniswap's v2 and v3 repositories do, and I filled in the three values from their own `config/ethereum/config.json`.

## 3. Scaffold a nest

```sh
time nuthatch init --from-subgraph lido-subgraph/subgraph.yaml --dir nest
```

It maps every `dataSource` to a `[[contracts]]` entry, every `template` to a `[[templates]]` entry, vendors
the ABIs the manifest names and carries each `startBlock` across. It prints one line per contract, then a
count. On Lido, in 0.1 s (5.25.7):

```text
  ✓ lido_dao                     0xb8ffc3cd6e7cf5a098a1c92f48009765b24088dc  start=11473216  1 event(s)
  ✓ lido                         0xae7ab96520de3a18e5e111b5eaab095312d7fe84  start=11473216  19 event(s)
  …
    13 contract(s), 0 template(s), 78 table(s) on mainnet
```

Read what it prints. On a subgraph with factories it also says which template each factory creates
(`factory: factory.PairCreated → Pair via pair`) or, where the manifest does not say, that you must add a
`[[factories]]` rule yourself. A data source with no `source.address` is skipped with a warning.

## 4. Give it an RPC

A fresh nest uses two free public endpoints. They are rate-limited, so use your own: GraphOps or Alchemy.
`dev` reads `NUTHATCH_RPC`, which keeps the URL out of `nuthatch.toml`, `ps` and your shell history.
The runs on this page used Alchemy:

```sh
export NUTHATCH_RPC="https://eth-mainnet.g.alchemy.com/v2/$ALCHEMY_API_KEY"
```

The other way is `rpc_urls = ["<rpc-url>"]` in `nest/nuthatch.toml`; that puts the key in a file, so keep the file out of git.

## 5. Index a bounded window

`--backfill N` indexes the last N blocks and then follows the tip. It only counts back from the tip: there
is no end block, so the window you compare is always "N blocks back, up to now". 5,000 blocks is about 17 hours.

```sh
time nuthatch dev --dir nest --detach --wait-rows --backfill 5000 | tee dev.out
time until curl -s localhost:8288/ready | jq -e '.lag_blocks == 0' >/dev/null; do sleep 1; done
```

`--wait-rows` returns once the first row is in; the second command waits until the nest is level with the
chain's tip. On Lido, measured from the start of `dev`: first rows in 0.5 s and at tip in 2.6 s. The
"10 minutes" holds for a bounded window like this one; a full-history backfill (about 15.1 million blocks
for Lido) takes far longer and was not timed.

## 6. Query it

```sh
curl -s localhost:8288/sql -H 'content-type: application/json' \
  -d '{"q": "select block_number, \"from\", \"to\", value from lido__transfer order by block_number desc limit 3"}' | jq '.rows'
```

Each declared event is a table named `<contract>__<event>`; `GET /tables` lists them with their columns.
`from` is a SQL keyword, so quote it.

## 7. Check the count against the chain

The test is whether the nest holds every event the manifest declares for the window. Fix the window's two
ends once, then count the same events two ways:

```sh
LOG=$(sed -n 's/^ *log: *//p' dev.out | head -1)
S=$(grep -o 'backfilling from block [0-9]*' "$LOG" | grep -o '[0-9]*$')
B=$(curl -s localhost:8288/ready | jq .last_block)
echo "window $S..$B"

# the nest, bounded to the window
curl -s localhost:8288/sql -H 'content-type: application/json' \
  -d "{\"q\": \"select count(*) as n from lido__transfer where block_number between $S and $B\"}" | jq '.rows[0].n'

# the chain: eth_getLogs for the same address, the Transfer topic and the same blocks
curl -s "$NUTHATCH_RPC" -H 'content-type: application/json' -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"eth_getLogs\",\"params\":[{\"address\":\"0xae7ab96520de3a18e5e111b5eaab095312d7fe84\",\"topics\":[\"0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef\"],\"fromBlock\":\"$(printf '0x%x' $S)\",\"toBlock\":\"$(printf '0x%x' $B)\"}]}" | jq '.result | length'
```

**This is not a comparison with the subgraph's own GraphQL.** A hosted subgraph answers only with an API
key, which I did not have, so I could not run `{ _meta { block { number } } }` or an entity count against any
subgraph. The second number is a raw `eth_getLogs` count, and the check is therefore "the nest decoded every
log the chain has for this address and topic". If you have a key for your own subgraph, compare the same
window there: read `_meta { block { number } }` for its head, then count the entity with
`blockNumber_lte` set to that block. That step was not run here.

On Lido the nest and `eth_getLogs` agreed: 2,251 `Transfer` events each, over blocks 26579170 to 26584171
(measured, from the run of the commands above in an empty `HOME`). Keep the nest running for the next step; stop it with `nuthatch stop --dir nest` when you are done.

## 8. Check your counts against the subgraph

Step 7 proves the nest has every log. This step asks whether it agrees with what the subgraph itself
serves. It is two lists of numbers over the same blocks, one per event from the nest and one per entity
from the subgraph's GraphQL, and you read them side by side.

**The nest half** counts every table over the window from step 7 (`$S` and `$B`):

```sh
curl -s localhost:8288/tables | jq -r '.tables[].table' | while read t; do
  n=$(curl -s localhost:8288/sql -H 'content-type: application/json' \
    -d "{\"q\": \"select count(*) as n from $t where block_number between $S and $B\"}" | jq -r '.rows[0].n')
  echo "$t $n"
done | awk '$2 > 0'
```

On Lido over blocks 26581957 to 26586958 this printed `lido__transfer 1974`, `lido__approval 782`,
`lido__submitted 152`, `withdrawal_queue__withdrawal_claimed 84` and `withdrawal_queue__withdrawal_requested 77`, then
three tables with 3 rows or fewer. On Gravity (`--backfill 20500000`, blocks 6086959 to 26586965) it printed
`gravity__new_gravatar 73` and `gravity__updated_gravatar 19`, 92 in all, the same total as the table above.
Both runs are measured, with `nuthatch 5.25.4` and an Alchemy RPC, on a different day's tip than the table above.

**The GraphQL half** pages through one entity over the same blocks. GraphQL has no count, so the loop
walks `id_gt` until a page comes back short. Lido's `LidoTransfer` is written once per `Transfer` log and
has a `block` field:

```sh
GQL="https://gateway.thegraph.com/api/<API_KEY>/subgraphs/id/<SUBGRAPH_ID>"   # placeholder, see below
curl -s "$GQL" -H 'content-type: application/json' -d '{"query":"{ _meta { block { number } } }"}' | jq '.data._meta.block.number'

last="0x"; total=0
while :; do
  page=$(curl -s "$GQL" -H 'content-type: application/json' -d "{\"query\":\"{ lidoTransfers(first: 1000, orderBy: id, where: {block_gte: $S, block_lte: $B, id_gt: \\\"$last\\\"}) { id } }\"}" | jq -c '.data.lidoTransfers')
  k=$(echo "$page" | jq length); total=$((total + k)); [ "$k" -lt 1000 ] && break
  last=$(echo "$page" | jq -r '.[-1].id')
done
echo "$total"
```

**Untested half.** I found no public GraphQL endpoint for these subgraphs that answers without a key. The
Graph's gateway replied `auth error: missing authorization header`, the old `api.thegraph.com` hosted
URL returned a redirect, and the Studio and Goldsky URLs I tried returned not-found. So `<API_KEY>` and
`<SUBGRAPH_ID>` above are placeholders for your own, and **this GraphQL loop was not run**. The field
names come from Lido's `schema.graphql`, and the loop has not been checked against a live endpoint.

How to read the two lists:

- **The subgraph must have reached `$B`.** If `_meta` reports a block below `$B`, lower `$B` to that block and
  re-run the nest half with it, or the subgraph will look short.
- **Compare an entity with the event that makes it.** `LidoTransfer` is one row per `Transfer` log, so it
  should equal `lido__transfer`. An entity a mapping updates in place (a `Gravatar`, a `Pair`) is not one row
  per event, so its count will not match a per-event count. That is the mapping, not a fault in the nest.
- **A mapping may skip logs** (a guard clause, a filter), so a subgraph count below the nest's can be right.
  A count above the nest's is the one to chase: it points at logs the nest did not decode.

Stop the nest when you are done:

```sh
nuthatch stop --dir nest
```

## Results on five public subgraphs

All five ran the same steps from a clean `HOME` with `nuthatch 5.25.4`, a single `dev` at a time, on
Alchemy. The `init` column is the exception: 5.25.7 on 2026-12-26. "Tables matching" counts every nest table of declared contracts and of factory-created templates
against `eth_getLogs` for the same address (or the addresses the factory created inside the window), topic
and block range. The nest counts are decoded events, not subgraph entities. The install took 4 s.

| Subgraph | Window (blocks) | `init` | First rows | At tip | Nest rows | Tables matching raw `eth_getLogs` | Not compared |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Lido (13 contracts) | 5,000: 26579111-26584111 | 0.1 s | 0.5 s | 2.6 s | 3,424 | 78 of 78 | none |
| Uniswap v2 (factory, `Pair` template) | 20,000: 26564104-26584104 | 0.1 s | 3.1 s | 7.4 s | 14,114 | 6 of 6 | none |
| Uniswap v3 (factory, `Pool` template) | 20,000: 26564107-26584108 | 0.1 s | 1.9 s | 5.2 s | 6,829 | 6 of 6 | none |
| ENS (12 contracts) | 50,000: 26534119-26584123 | 0.1 s | 7.2 s | 52.4 s | 389,827 | 70 of 85 | 15 `ENSv2Registry` template tables: 0 rows in the nest, 1,172 logs on the chain (see below) |
| Gravity (`graphprotocol/example-subgraph`) | 20,500,000: 6084144-26584150, from before its first event | 0.1 s | 2.0 s | 65.9 s | 92 | 2 of 2 | none |

Times are from the start of `dev`, polled once a second, so "at tip" is good to about a second. The table
comes from a separate run of the same steps over every table, so its Lido figures differ a little from the
worked example above: the tip had moved.

- **Uniswap v2 and v3.** `init` inferred the factory rule (`PairCreated → Pair`, `PoolCreated → Pool`)
  because the event has a parameter named for the template. It only follows pairs and pools created inside
  the window: a swap on an older pair is not in the nest, and the raw count was filtered to the addresses
  created in the window to compare like with like. `init` also warned that the template handles 5 of the
  6 (v2) or 9 (v3) events its ABI defines, the rest are not indexed.
- **ENS: 70 of 85 is a real gap, not a rounding.** All 70 tables of the 12 declared contracts matched. The
  other 15 belong to the `ENSv2Registry` template, and they hold 0 rows because nuthatch never learns
  which addresses to index for them. The subgraph starts that template from mapping code, in two ways: its
  `VerifiableFactory.ProxyDeployed` handler picks registry proxies by their implementation address, and an
  address-less data source, `ENSv2RegistryDiscovery`, starts one for any contract that emits
  `LabelRegistered`, `LabelReserved` or `ParentUpdated`. Neither is in the manifest as a rule `init` can
  copy, so `init` warned the template "will index nothing until you add a `[[factories]]` rule", and
  skipped the address-less source (with `Resolver` and `PermissionedResolver`, which also have no
  `source.address`). On the chain, raw `eth_getLogs` over the same window finds 84 contracts other than
  the `RootRegistry` and `ETHRegistry` emitting those three events, and 1,172 logs from them of the 15 events
  those tables hold (measured after the fact, with the same Alchemy RPC). A `ProxyDeployed` rule would
  not fix it: the factory also deploys resolvers and accounts that the subgraph filters out by
  implementation, and only 44 of the 84 were deployed by the factory inside the window. So for ENSv2 the
  nest is missing what the subgraph would index, and the count check cannot see it, because it compares
  only addresses the nest knows.
- **Gravity** has no `startBlock` in its manifest, and its events are old (the run below indexed its first one at block 6,175,295),
  so `--backfill` has to be large enough to reach them. A 100,000-block window indexed no row within 60 s,
  and `dev --wait-rows --wait-timeout 60` exited 11 (a separate run, measured; the default timeout is 300 s). The full-history run in
  the table took 66 s.
- **Compound v2** (`graphprotocol/compound-v2-subgraph`) failed in `init` on 5.25.4:
  `parsing ABI nest/abis/comptroller.json`, caused by ``duplicate field `self.constructor` ``. I replaced it
  and it is not in the table. On 5.25.7 `init` succeeds (1 contract, 1 template, 17 tables), but the `cToken`
  template needs a `[[factories]]` rule you write yourself. It was not indexed or compared.

No table of a declared contract or of a factory rule `init` wired up disagreed with the chain. That says
the manifest, the ABIs and the start blocks are right for those events. It says nothing about contracts
the mapping discovers at run time (ENSv2 above), and nothing about the entities a subgraph builds.

## What it does not do

- **It does not run mappings.** A handler that throws, divides by zero or computes the wrong number is
  invisible here, and a subgraph's entities (`Pair.reserveUSD`, `Token.totalLiquidity` and the like) are not
  rebuilt. You get the decoded events and write the SQL for what you want.
- **There is no indexing-error surface.** Nothing reports a failed handler because no handler ran.
- **`eth_call`-derived fields are not computed.** A field a mapping fills by calling the contract (token
  symbols and decimals, balances read from storage) is not in the event, so it is not in the table.
- **Factory-created contracts need the rule.** Only where `init` could name the template from an event
  parameter is it wired up; the rest are listed by name for you to add to `nuthatch.toml`. A data source
  with no address, which a subgraph uses to catch an event from any contract, is skipped.
- **It is not a GraphQL endpoint.** The default binary answers `POST /graphql` with `404`. A separate
  `nuthatch-graph` download serves a partial Graph-dialect GraphQL; see the
  [fallback guide](/docs/build/subgraph-fallback/). Neither was tested here.

Related: [build a subgraph fallback](/docs/build/subgraph-fallback/), the
[quickstart](/docs/start/quickstart/) for a plain contract address, and the
[note on public RPCs in the quickstart](/docs/start/quickstart/#a-word-on-the-free-public-rpcs).
