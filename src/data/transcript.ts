// The real run of the first-ten-minutes snippet that the home page's terminal replays. Output lines are
// copied from a run of 5.25.2 in a clean HOME (whole lines dropped, none reworded), with the version line set to the current release, 5.25.4.
export type TranscriptLine = { kind: 'cmd' | 'ok' | 'serve' | 'out'; text: string; pause: number };

export const transcript: TranscriptLine[] = [
  { kind: 'cmd', pause: 520, text: 'nuthatch --version' },
  { kind: 'out', pause: 200, text: 'nuthatch 5.25.4' },
  { kind: 'cmd', pause: 520, text: 'mkdir weth-nest && cd weth-nest' },
  { kind: 'cmd', pause: 520, text: 'nuthatch init 0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2 --chain mainnet --alias weth' },
  { kind: 'ok', pause: 140, text: 'ABI resolved via Sourcify' },
  { kind: 'ok', pause: 320, text: "scaffolded nest 'weth-nest' (1 contract(s), 4 table(s)) in ." },
  { kind: 'cmd', pause: 520, text: 'nuthatch dev --detach --wait-rows --backfill 300' },
  { kind: 'serve', pause: 160, text: 'nuthatch dev is serving at http://127.0.0.1:8288 (pid 15304)' },
  { kind: 'cmd', pause: 520, text: 'nuthatch sql "SELECT count(*) FROM weth__transfer"' },
  { kind: 'out', pause: 60, text: ' count_star() ' },
  { kind: 'out', pause: 60, text: '--------------' },
  { kind: 'out', pause: 60, text: ' 890          ' },
  { kind: 'out', pause: 200, text: '(1 row)' },
];

// the caption's figures, read off the lines above so a new transcript cannot leave them behind
const read = (pattern: RegExp) => {
  for (const { text } of transcript) {
    const m = pattern.exec(text);
    if (m) return m[1];
  }
  throw new Error(`transcript has no line matching ${pattern}`);
};

export const run = {
  version: read(/^nuthatch (\d+\.\d+\.\d+)$/),
  rows: read(/^ *(\d+) *$/),
  backfill: read(/--backfill (\d+)/),
};

export const prefix = { cmd: '$', ok: '✓', serve: '✓', out: '' } as const;

