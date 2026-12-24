// The three homepage recipes. Every command was run as written against Nuthatch 5.25.6
// on 2026-12-24 (recipe c with a real address in place of 0xYourAddress).

export const polymarket = `nuthatch init --from https://github.com/nuthatch-org/polymarket-nest
nuthatch dev --dir polymarket-nest --detach --wait-rows --backfill 300

# whales: who bought the most
nuthatch sql --dir polymarket-nest "
  SELECT maker, round(sum(usdc), 2) AS usdc_bought, count(*) AS fills
  FROM fills WHERE side = 'BUY'
  GROUP BY maker ORDER BY usdc_bought DESC LIMIT 10"

# PnL: each wallet's trades, marked at the last traded price
nuthatch sql --dir polymarket-nest "
  WITH px AS (
    SELECT token_id, price FROM (
      SELECT token_id, price, row_number() OVER (
        PARTITION BY token_id ORDER BY block_number DESC, log_index DESC) AS n
      FROM fills) t
    WHERE n = 1)
  SELECT f.maker, round(sum(CASE f.side
    WHEN 'BUY' THEN f.shares * px.price - f.usdc
    ELSE f.usdc - f.shares * px.price END), 2) AS pnl_usdc
  FROM fills f JOIN px ON f.token_id = px.token_id
  GROUP BY f.maker ORDER BY pnl_usdc DESC LIMIT 10"

nuthatch stop --dir polymarket-nest`;

// Uniswap V3 WETH/USDC 0.05% on Base: token0 is WETH (18 decimals), token1 is USDC (6).
export const lpFees = `mkdir base-lp && cd base-lp
nuthatch init 0xd0b53D9277642d899DF5C87A3966A349A798F224 --chain base
nuthatch dev --detach --wait-rows --backfill 300

nuthatch sql "
  SELECT count(*) AS swaps,
    round(sum(CASE WHEN amount0_dec > 0 THEN amount0_dec ELSE 0 END)
      * 0.0005 / 1e18, 6) AS weth_fees,
    round(sum(CASE WHEN amount1_dec > 0 THEN amount1_dec ELSE 0 END)
      * 0.0005 / 1e6, 2) AS usdc_fees
  FROM uniswap_v3pool__swap"

nuthatch stop`;

export const walletExport = `mkdir -p ~/history
curl -fsSL https://codeload.github.com/nuthatch-org/nuthatch/tar.gz/v5.25.6 |
  tar -xz -C ~/history --strip-components=3 nuthatch-5.25.6/examples/paywalled-chains/gnosis
echo 'start_block = 49900000' >> ~/history/gnosis/nuthatch.toml
nuthatch dev --dir ~/history/gnosis --detach

WALLET=0xYourAddress
curl -X POST -H 'content-type: application/json' \\
  -d "{\\"address\\":\\"$WALLET\\"}" http://127.0.0.1:8288/api/watch
API="http://127.0.0.1:8288/api?chainid=100&module=account&address=$WALLET&startblock=49900000"

# wait for the backfill to finish (a few minutes)
while curl -s "$API&action=txlist" | grep -q NUTHATCH_INCOMPLETE; do sleep 10; done

# transactions to CSV
curl -s "$API&action=txlist" | jq -r '
  ["time","hash","from","to","value_wei","gas_used","gas_price","is_error"],
  (.result[] | [.timeStamp,.hash,.from,.to,.value,.gasUsed,.gasPrice,.isError])
  | @csv' > transactions.csv

# token transfers to CSV
curl -s "$API&action=tokentx" | jq -r '
  ["time","hash","from","to","value_raw","token","decimals"],
  (.result[] | [.timeStamp,.hash,.from,.to,.value,.tokenSymbol,.tokenDecimal])
  | @csv' > token-transfers.csv

nuthatch stop --dir ~/history/gnosis`;
