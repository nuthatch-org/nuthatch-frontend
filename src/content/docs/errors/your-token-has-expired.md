---
title: "Your token has expired"
description: "Envio HyperSync's HTTP 403 for an expired free token: the new token rules, how to sync from your own RPC in HyperIndex, and what a nest does without a token."
order: 7
checked: 5.25.6 (2026-12-22)
---

```text
HTTP 403: Your token has expired
```

HyperSync, Envio's data service, answers this when a free token is past its life. Envio's
[API tokens page](https://docs.envio.dev/docs/HyperSync/api-tokens) gives the rules that started on
8 December 2026:

- A free HyperSync token works for 14 days from the day it is created.
- Free tokens created before 8 December 2026 stopped working on 22 December 2026.
- An organisation can create 5 free tokens in total. Expired and deleted tokens count, and so do the
  older ones.

Tokens in a paid package do not expire, and free HyperRPC tokens are not affected. A free token that
expired more than 30 days ago answers `Your token is unknown or pending activation` instead.

Envio's own fixes come first below. The new token is free; RPC sync depends on the endpoint you use.

## Create a new free token

1. Sign in at [envio.dev/app/api-tokens](https://envio.dev/app/api-tokens). For a team, pick the
   organisation in the sidebar.
2. Expand **Free package**. A free package holds one token at a time, so delete the expired one with
   the bin icon.
3. Give the token a name, click **Create** and copy it.
4. Put it where the old one was. For HyperIndex that is `.env` at the project root, and then restart
   the indexer:

```sh
ENVIO_API_TOKEN=your_new_token
```

The limits: the new token also lasts 14 days, and it uses one of your organisation's 5. The rate
limit is what [Envio's pricing page](https://envio.dev/pricing/hypersync) calls fair use, with no
number given; going over it answers HTTP 429. Once the 5 are used, HyperSync needs a paid plan.
**Upgrade to paid** on the free package keeps the same token working, or starts it working again if
it had already expired. Buying a separate paid package through **Manage subscriptions** does not
change the free token: it still expires, and you need a token from the paid package.

## Sync from your own RPC instead

HyperIndex can read history from an RPC endpoint rather than HyperSync
([Envio's RPC sync page](https://docs.envio.dev/docs/HyperIndex/rpc-sync)). Add an `rpc` entry with a
`url` and `for: sync` to the chain in `config.yaml`. In HyperIndex V3 the list is `chains`:

```yaml
chains:
  - id: 1
    start_block: 15000000
    rpc:
      - url: https://your-endpoint.example
        for: sync
    contracts:
      - name: WETH
        address: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2"
```

In V2 the same `rpc` entry goes under `networks`:

```yaml
networks:
  - id: 1
    start_block: 15000000
    rpc:
      - url: https://your-endpoint.example
        for: sync
    contracts:
      - name: WETH
        address: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2"
```

Keep `for: sync`. Without it, an RPC on a chain HyperSync supports is only a fallback and HyperSync is
still the source. A chain with `for: sync` cannot also have `hypersync_config`.

We checked both forms on 22 December 2026 by running `envio codegen` from envio 3.21.0 and 2.32.12
on a config containing them: each parsed the entry, and refused it when `for` was set to a made-up
value. We did not run a sync with them. Envio
[recommends HyperSync](https://docs.envio.dev/docs/HyperIndex/rpc-sync) where it covers the chain,
because RPC sync is much slower and subject to your endpoint's limits.

## Without a token: a nest

If what you need is a contract's events in SQL, [Nuthatch](/docs/start/quickstart/) reads them from
an RPC and asks for no account or API token. It is not a drop-in for HyperIndex: it does not run your
event handlers, it is EVM only, and [the comparison](/compare) lists what else you would give up.

We ran this on 22 December 2026 with nuthatch 5.25.6, no token or RPC key set:

```sh
curl -fsSL https://nuthatch-indexer.com/install.sh | sh
export PATH="$HOME/.local/bin:$PATH"
mkdir weth-nest && cd weth-nest
nuthatch init 0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2 --chain mainnet --alias weth
nuthatch dev --detach --wait-rows --backfill 300
nuthatch sql "SELECT count(*) FROM weth__transfer"
nuthatch stop
```

The count was 878. Yours will differ, since `--backfill 300` indexes only the last 300 blocks or so.
It used the free public endpoints nuthatch ships, which are rate-limited and fit for a try-out. For a
full history, set `NUTHATCH_RPC` to your own endpoint; the
[quickstart](/docs/start/quickstart/#bring-your-own-rpc-for-real-backfills) has the steps.
