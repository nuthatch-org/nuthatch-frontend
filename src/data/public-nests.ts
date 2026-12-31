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
];
