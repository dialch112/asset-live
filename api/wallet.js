// 지갑 잔고 조회 API (EVM 체인). 공개 주소만 받는다. 개인키는 받지 않는다.
const RPC = {
  ethereum: 'https://ethereum-rpc.publicnode.com',
  base: 'https://base-rpc.publicnode.com',
  arbitrum: 'https://arbitrum-one-rpc.publicnode.com',
  bsc: 'https://bsc-rpc.publicnode.com',
  optimism: 'https://optimism-rpc.publicnode.com',
  polygon: 'https://polygon-bor-rpc.publicnode.com',
};
const ADDR = /^0x[0-9a-fA-F]{40}$/;

async function rpc(chain, method, params) {
  const r = await fetch(RPC[chain], {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(7000),
  });
  if (!r.ok) throw new Error(chain + ' ' + r.status);
  const d = await r.json();
  if (d.error) throw new Error(chain + ' ' + (d.error.message || 'rpc error'));
  return d.result;
}
const toNum = (raw, dec) => {
  const v = BigInt(raw);
  const base = 10n ** BigInt(dec);
  return Number(v / base) + Number(v % base) / Number(base);
};

module.exports = async (req, res) => {
  const items = String((req.query || {}).items || '').split(',').filter(Boolean).slice(0, 40);
  const out = [];
  await Promise.all(items.map(async (it) => {
    const [chain, addr, contract] = it.split('|');
    const row = { key: it };
    try {
      if (!RPC[chain] || !ADDR.test(addr || '') || (contract && !ADDR.test(contract))) throw new Error('잘못된 입력');
      if (!contract) {
        row.bal = toNum(await rpc(chain, 'eth_getBalance', [addr, 'latest']), 18);
      } else {
        const data = '0x70a08231' + addr.slice(2).toLowerCase().padStart(64, '0');
        const [balRaw, decRaw] = await Promise.all([
          rpc(chain, 'eth_call', [{ to: contract, data }, 'latest']),
          rpc(chain, 'eth_call', [{ to: contract, data: '0x313ce567' }, 'latest']),
        ]);
        const dec = Number(BigInt(decRaw));
        row.bal = toNum(balRaw, dec);
        row.dec = dec;
      }
    } catch (e) { row.error = String(e.message || e); }
    out.push(row);
  }));
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({ ts: Date.now(), items: out });
};
