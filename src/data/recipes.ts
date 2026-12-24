// The three homepage recipes, against Nuthatch 5.25.6. The LP fee and wallet export
// commands track nuthatch-org/nuthatch#3448.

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
// The 0.75 is the LPs' share once the protocol fee is taken.
export const lpFees = `mkdir base-lp && cd base-lp
npx -y nuthatch-indexer init 0xd0b53D9277642d899DF5C87A3966A349A798F224 --chain base --alias pool
npx -y nuthatch-indexer dev --detach --wait-rows --backfill 1800 --poll-interval 5s --rpc https://base.gateway.tenderly.co --rpc https://base-rpc.publicnode.com
for i in $(seq 60); do curl -s 127.0.0.1:8288/ready | grep -Eq '"lag_blocks":[0-9]{1,2},' && break; sleep 2; done
npx -y nuthatch-indexer sql 'SELECT count(*) AS swaps, sum(CASE WHEN amount0_dec > 0 THEN CAST(amount0_dec AS DOUBLE) ELSE 0 END) / 1e18 * 0.0005 * 0.75 AS lp_fee_weth, sum(CASE WHEN amount1_dec > 0 THEN CAST(amount1_dec AS DOUBLE) ELSE 0 END) / 1e6 * 0.0005 * 0.75 AS lp_fee_usdc, min(block_number) AS first_block, max(block_number) AS last_block FROM pool__swap'
npx -y nuthatch-indexer stop
cd ..`;

export const walletExport = `mkdir -p ~/history
curl -fsSL https://codeload.github.com/nuthatch-org/nuthatch/tar.gz/v5.25.6 |
  tar -xz -C ~/history --strip-components=3 nuthatch-5.25.6/examples/paywalled-chains/gnosis
echo 'start_block = 49700000' >> ~/history/gnosis/nuthatch.toml
cd ~/history/gnosis
npx -y nuthatch-indexer dev --detach --poll-interval 5s
curl -s -X POST -H 'content-type: application/json' \\
  -d '{"address":"0x99e2af1564039f80dbc61fbb6a3c4627aea8f690"}' http://127.0.0.1:8288/api/watch
for i in $(seq 150); do curl -s 127.0.0.1:8288/ready | jq -e '.served_through.transactions >= 49716000' >/dev/null && break; sleep 2; done
curl -s 'http://127.0.0.1:8288/api?chainid=100&module=account&action=tokentx&address=0x99e2af1564039f80dbc61fbb6a3c4627aea8f690&startblock=49700000&endblock=49716000' > tokentx.json
jq -r 'if .status != "1" then error(.result) else (["block","time","hash","from","to","token","value","decimals"], (.result[] | [.blockNumber,.timeStamp,.hash,.from,.to,.tokenSymbol,.value,.tokenDecimal])) | @csv end' tokentx.json > tokentx.csv
curl -s 'http://127.0.0.1:8288/api?chainid=100&module=account&action=txlist&address=0x99e2af1564039f80dbc61fbb6a3c4627aea8f690&startblock=49700000&endblock=49716000' > txlist.json
jq -r 'if .status != "1" then error(.result) else (["block","time","hash","from","to","value_wei","gas_used","gas_price","failed"], (.result[] | [.blockNumber,.timeStamp,.hash,.from,.to,.value,.gasUsed,.gasPrice,.isError])) | @csv end' txlist.json > txlist.csv
npx -y nuthatch-indexer stop
cd ..`;
