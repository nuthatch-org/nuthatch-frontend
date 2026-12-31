# burrmill-wasm#32 local acceptance

Run `node --test tests/acceptance/saved-nest.test.mjs`. This intentionally fails,
without skips, until `saved-nest.browser.mjs` exists. It is separate from the
frontend unit suite. No browser recovery result is claimed by this scaffold.

This checkout contains the Astro shell, not the persistence implementation.
`src/pages/play/live.astro` imports `/play/live/live.js`; `vercel.json` proxies
play assets to the separate nuthatch-play project. The shell has Follow but no
saved-nest Resume control. Persistence cannot be established from this checkout.

The missing adapter must launch real browser tabs in one browser context on a
loopback server, block all non-loopback requests (including worker traffic),
and supply a deterministic finite chain fixture locally. No production RPC or
hosted playground is permitted. `uninterruptedRun` uses a separate fresh store
with the same fixture and returns every event identity, not merely a row count.

`createSavedNest` must save through the real persistence path. Both `openTab`
calls reopen that same durable nest. `resume` drives the actual Resume control;
its result is observed from runtime state, never synthesised by the adapter.
The worker needs a barrier after processing begins but before a window commits,
while retaining its writer ownership. Closing the writer must close its actual
page and worker. Resume must await ownership release using a bounded wait.

`readDurableSnapshot` reads persisted cursor and complete event identities
independently of either tab's displayed counters. The fixture must include
multiple windows and multiple logs in a transaction. The barrier should follow
at least one committed window. `waitForResumeSettled` awaits the rejected
attempt's completion, and `waitForFixtureEnd` awaits a durable final cursor.
`readCommitAudit` must observe real storage commits with tab identity and all
active owners at that instant; it must not infer ownership from UI state.
All waits need deadlines. Browser cleanup must run even after assertion failure.

These persistence, ownership, snapshot and barrier hooks belong in the external
browser runtime. A mocked storage implementation would not establish this
acceptance criterion.
