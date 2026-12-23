// 지갑 주소 하나로 전체 체인 자산 조회 (Zerion 공식 API). 공개 주소만 사용한다.
// 무료 한도를 남이 소진하지 못하게, 서버 저장소에 등록된 주소만 조회한다.
const DB_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const DB_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const API_KEY = process.env.ZERION_API_KEY;
const EVM = /^0x[0-9a-fA-F]{40}$/;
const SOL = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const norm = (a) => (EVM.test(a) ? a.toLowerCase() : a);

async function registered() {
  const r = await fetch(DB_URL, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + DB_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(['GET', 'asset-live:data']),
    signal: AbortSignal.timeout(5000),
  });
  const j = await r.json();
  if (!r.ok || j.error) throw new Error('db');
  const d = j.result ? JSON.parse(j.result) : null;
  const hs = (d && d.state && d.state.holdings) || [];
  return [...new Set(hs.filter((h) => h.k === 'pf' && h.addr).map((h) => norm(String(h.addr).trim())))];
}

function summarize(data) {
  let total = 0, unpriced = 0;
  const items = [];
  for (const p of data || []) {
    const a = p.attributes || {}, f = a.flags || {};
    if (f.displayable === false || f.is_trash === true) continue;
    if (typeof a.value !== 'number') { unpriced++; continue; }
    const loan = a.position_type === 'loan';
    const v = loan ? -Math.abs(a.value) : a.value;
    total += v;
    items.push({
      chain: (((p.relationships || {}).chain || {}).data || {}).id || '',
      sym: (a.fungible_info && a.fungible_info.symbol) || a.name || '?',
      qty: (a.quantity && a.quantity.float) || 0,
      value: v,
      proto: a.protocol || '',
      type: a.position_type || 'wallet',
    });
  }
  items.sort((x, y) => Math.abs(y.value) - Math.abs(x.value));
  return { total, unpriced, count: items.length, items: items.slice(0, 60) };
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const addr = norm(String((req.query || {}).address || '').trim());
  if (!EVM.test(addr) && !SOL.test(addr)) return res.status(400).json({ error: 'bad_address' });
  if (!DB_URL || !DB_TOKEN) return res.status(503).json({ error: 'no_db' });
  if (!API_KEY) return res.status(503).json({ error: 'no_key' });
  try {
    const list = await registered();
    if (!list.includes(addr)) return res.status(403).json({ error: 'not_saved' });
    const scope = EVM.test(addr) ? 'no_filter' : 'only_simple';
    const r = await fetch(`https://api.zerion.io/v1/wallets/${addr}/positions/?filter[positions]=${scope}&filter[trash]=only_non_trash&currency=usd&sort=value`, {
      headers: { accept: 'application/json', authorization: 'Basic ' + Buffer.from(API_KEY + ':').toString('base64') },
      signal: AbortSignal.timeout(9000),
    });
    if (r.status === 401) return res.status(502).json({ error: 'bad_key' });
    if (r.status === 429) return res.status(502).json({ error: 'limit' });
    if (r.status === 202 || r.status === 503) return res.status(502).json({ error: 'preparing' });
    if (!r.ok) return res.status(502).json({ error: 'zerion_' + r.status });
    const j = await r.json();
    if (!Array.isArray(j.data)) return res.status(502).json({ error: 'bad_response' });
    // 주소 수만큼 캐시를 늘려 하루 조회 수를 약 288회로 묶는다.
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=' + 300 * Math.max(1, list.length));
    return res.status(200).json({ ts: Date.now(), address: addr, ...summarize(j.data) });
  } catch (e) {
    return res.status(502).json({ error: e.name === 'TimeoutError' ? 'timeout' : 'failed' });
  }
};
