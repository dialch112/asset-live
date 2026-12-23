// 보유 내역 저장소(Upstash Redis). 읽기는 누구나, 쓰기는 EDIT_PIN이 맞아야 가능.
const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const PIN = process.env.EDIT_PIN;
const KEY = 'asset-live:data';

async function redis(cmd) {
  const r = await fetch(URL_, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmd),
  });
  const j = await r.json();
  if (!r.ok || j.error) throw new Error(j.error || 'HTTP ' + r.status);
  return j.result;
}

function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  try { return JSON.parse(req.body || '{}'); } catch (e) { return {}; }
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!URL_ || !TOKEN) return res.status(503).json({ error: 'no_db', hint: 'Vercel Storage에서 Upstash Redis를 연결하세요' });
  try {
    if (req.method === 'GET') {
      const raw = await redis(['GET', KEY]);
      return res.status(200).json({ data: raw ? JSON.parse(raw) : null, canEdit: false });
    }
    if (req.method === 'POST' || req.method === 'PUT') {
      if (!PIN) return res.status(503).json({ error: 'no_pin', hint: 'Vercel 환경변수 EDIT_PIN을 설정하세요' });
      const pin = String(req.headers['x-edit-pin'] || '');
      if (pin !== PIN) return res.status(401).json({ error: 'bad_pin' });
      if (req.method === 'POST') return res.status(200).json({ ok: true }); // PIN 확인용
      const b = readBody(req);
      if (!b.state || !Array.isArray(b.state.holdings) || !Array.isArray(b.history || []))
        return res.status(400).json({ error: 'bad_data' });
      const raw = await redis(['GET', KEY]);
      const cur = raw ? JSON.parse(raw).updated || 0 : 0;
      if (cur !== (Number(b.base) || 0)) return res.status(409).json({ error: 'conflict' }); // 다른 기기가 먼저 저장함
      const updated = Date.now();
      const out = JSON.stringify({ state: b.state, history: b.history || [], updated });
      if (out.length > 500000) return res.status(413).json({ error: 'too_big' });
      await redis(['SET', KEY, out]);
      return res.status(200).json({ ok: true, updated });
    }
    res.status(405).end();
  } catch (e) {
    res.status(502).json({ error: String(e.message || e) });
  }
};
