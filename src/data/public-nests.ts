// Nests we run that anyone can query, listed under Hosted on /nests. Each is the stock binary, read-only
// behind a proxy: queries only (GET, plus POST to /sql and /mcp), no admin, so nobody can add accounts at the operator's cost.
// An endpoint is this site's own /nests/<id>, which vercel.json rewrites to the box that runs it,
// so a new entry needs its rewrite too.
export interface PublicNest {
  id: string;
  name: string;
  chain: string;
  /** Who it was stood up for, and where they asked. */
  for: { label: string; href: string };
  summary: string;
  endpoint: string;
  /** A query that answers with rows today. */
  example: string;
}

export const publicNests: PublicNest[] = [
  {
    id: 'bounty-nest',
    name: 'Lodestar sync bounties',
    chain: 'arbitrum-one',
    for: { label: 'Lodestar', href: 'https://www.lodestar-dashboard.com/bounties' },
    summary:
      'Every bounty posted on BountyBoard 2.0.0 and what became of it, so an indexer can poll for open ones. SQL at /sql, views bounties and open_bounties.',
    endpoint: 'https://nuthatch-indexer.com/nests/bounty-nest',
    example:
      "curl 'https://nuthatch-indexer.com/nests/bounty-nest/sql?q=SELECT%20*%20FROM%20open_bounties'",
  },
  {
    id: 'sablier-xdc',
    name: 'Sablier on XDC',
    chain: 'xdc',
    for: { label: 'Sablier', href: '/showcase/?nest=sablier-xdc' },
    summary:
      'Sablier Lockup, Flow and Airdrops on XDC from the first deployment at block 85,225,620 as event tables, about 500 events across 14 contracts and their airdrop campaigns, following the tip. Events only: the Stream, Action and Campaign entities are not built. SQL at /sql and MCP over HTTP at /mcp.',
    endpoint: 'https://nuthatch-indexer.com/nests/sablier-xdc',
    example:
      "curl -sG 'https://nuthatch-indexer.com/nests/sablier-xdc/sql' --data-urlencode 'q=SELECT count(*) FROM lockup_v2_0__create_lockup_linear_stream'",
  },
  {
    id: 'mpamm-monad',
    name: 'Capricorn and Metric pools on Monad',
    chain: 'monad',
    for: { label: 'mpamm', href: '/showcase/?nest=mpamm-monad' },
    summary:
      'Every pool the Capricorn and Metric v1 factories have created on Monad and every swap in them since the Capricorn factory was deployed, about 25,000 events, following the tip. SQL at /sql and MCP over HTTP at /mcp.',
    endpoint: 'https://nuthatch-indexer.com/nests/mpamm-monad',
    example:
      "curl -sG 'https://nuthatch-indexer.com/nests/mpamm-monad/sql' --data-urlencode 'q=SELECT count(*) FROM capricorn_pool__swap'",
  },
  {
    id: 'spendshield-aevum',
    name: 'SpendShield on Aevum testnet',
    chain: 'aevum-testnet',
    for: { label: 'SpendShield', href: '/showcase/?nest=spendshield-aevum' },
    summary:
      'Every event the SpendShield contract has emitted on Aevum testnet since block 3581556: agent payments, owner policy changes, deposits, withdrawals and approval requests, 92 events so far, following the tip. SQL at /sql and MCP over HTTP at /mcp.',
    endpoint: 'https://nuthatch-indexer.com/nests/spendshield-aevum',
    example:
      "curl -sG 'https://nuthatch-indexer.com/nests/spendshield-aevum/sql' --data-urlencode 'q=SELECT count(*) FROM spend_shield__agent_paid'",
  },
  {
    id: 'maverick-v1-bsc',
    name: 'Maverick v1 on BNB Chain',
    chain: 'bsc',
    for: { label: 'a DefiLlama adapter question', href: 'https://github.com/DefiLlama/defillama-sdk/issues/302' },
    summary:
      'Every PoolCreated event from the Maverick v1 factory on BNB Chain since block 29,245,261, and every Swap on the USDT/USDC pool 0x16b59C90561d93AFFfc2e489937ED4Da7668D9fF since its creation at block 30,154,162, read from an archive RPC and following the tip. SQL at /sql and MCP over HTTP at /mcp.',
    endpoint: 'https://nuthatch-indexer.com/nests/maverick-v1-bsc',
    example:
      "curl -sG 'https://nuthatch-indexer.com/nests/maverick-v1-bsc/sql' --data-urlencode 'q=SELECT count(*) FROM maverick_factory__pool_created'",
  },
  {
    id: 'ponsfamily-v3',
    name: 'PonsFamily v3 launch factory on Robinhood Chain',
    chain: 'robinhood',
    for: { label: 'PonsFamily/PonsFamily#9', href: 'https://github.com/PonsFamily/PonsFamily/issues/9' },
    summary:
      'Every event of the PonsFamily v3 launch factory proxy (0xD1b8998dCf75641dC61651DF7956F30B8c5F2176, PonsV2LaunchFactory) on Robinhood Chain from its deployment at block 121,605,721: 22 event tables, including TokenLaunchedInstant, launch configs and pair-token economics, following the tip. Only this one contract is indexed. SQL at /sql and MCP over HTTP at /mcp.',
    endpoint: 'https://nuthatch-indexer.com/nests/ponsfamily-v3',
    example:
      "curl -sG 'https://nuthatch-indexer.com/nests/ponsfamily-v3/sql' --data-urlencode 'q=SELECT block_number, token, deployer FROM pons_v2launch_factory__token_launched_instant ORDER BY block_number DESC LIMIT 20'",
  },
];
