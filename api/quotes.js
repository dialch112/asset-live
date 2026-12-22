// 시세 조회 API. 보유 수량은 받지 않고 종목 코드만 받는다.
// 외부 호스트는 아래 4곳으로 고정되어 있어 임의 주소 요청에는 쓰이지 않는다.
const UA = { 'User-Agent': 'Mozilla/5.0 (asset-live personal dashboard)' };

async function getJson(url) {
  const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(6000) });
  if (!r.ok) throw new Error(new URL(url).host + ' ' + r.status);
  return r.json();
}
const num = (v) => {
  const n = Number(String(v ?? '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
};
const list = (s, re, max = 40) =>
  String(s || '').split(',').map((x) => x.trim()).filter((x) => re.test(x)).slice(0, max);

async function upbit(sym) {
  const [d] = await getJson('https://api.upbit.com/v1/ticker?markets=KRW-' + sym);
  return { price: d.trade_price, chg: d.signed_change_rate * 100 };
}
async function kr(code) {
  const d = await getJson('https://m.stock.naver.com/api/stock/' + code + '/basic');
  return {
    price: num(d.closePrice),
    chg: num(d.fluctuationsRatio) !== null && String(d.compareToPreviousPrice?.name || '').match(/FALL|LOWER/i)
      ? -Math.abs(num(d.fluctuationsRatio)) : num(d.fluctuationsRatio),
    name: d.stockName,
    at: d.localTradedAt,
  };
}
async function yahoo(t) {
  const d = await getJson('https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(t) + '?interval=1d&range=1d');
  const m = d.chart.result[0].meta;
  const prev = m.chartPreviousClose ?? m.previousClose;
  return { price: m.regularMarketPrice, chg: prev ? (m.regularMarketPrice / prev - 1) * 100 : null };
}
async function llama(keys) {
  const d = await getJson('https://coins.llama.fi/prices/current/' + keys.map(encodeURIComponent).join(','));
  const out = {};
  for (const k of keys) if (d.coins && d.coins[k]) out[k] = { price: d.coins[k].price };
  return out;
}

module.exports = async (req, res) => {
  const q = req.query || {};
  const up = list(q.upbit, /^[A-Z0-9]{2,10}$/);
  const krs = list(q.kr, /^[0-9A-Z]{6}$/);
  const us = list(q.us, /^[A-Z][A-Z0-9.\-]{0,9}$/);
  const ll = list(q.ll, /^[a-z0-9]{2,20}:[A-Za-z0-9]{2,64}$/);
  const out = { ts: Date.now(), upbit: {}, kr: {}, us: {}, ll: {}, fx: null, errors: {} };

  const job = async (group, key, fn) => {
    try { out[group][key] = await fn(); } catch (e) { out.errors[group + ':' + key] = String(e.message || e); }
  };
  await Promise.all([
    ...up.map((s) => job('upbit', s, () => upbit(s))),
    ...krs.map((c) => job('kr', c, () => kr(c))),
    ...us.map((t) => job('us', t, () => yahoo(t))),
    (async () => {
      if (!ll.length) return;
      try { out.ll = await llama(ll); } catch (e) { out.errors.llama = String(e.message || e); }
    })(),
    (async () => {
      try { const y = await yahoo('KRW=X'); out.fx = { usdkrw: y.price, src: 'Yahoo KRW=X' }; }
      catch (e) {
        try { const u = await upbit('USDT'); out.fx = { usdkrw: u.price, src: '업비트 USDT' }; }
        catch (e2) { out.errors.fx = String(e2.message || e2); }
      }
    })(),
  ]);

  res.setHeader('Cache-Control', 's-maxage=3, stale-while-revalidate=10');
  res.status(200).json(out);
};
