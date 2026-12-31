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
];
