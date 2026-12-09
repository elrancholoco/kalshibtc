/* KalshiBTC — data layer: Coinbase (proxy for BRTI) + Kalshi public API */
(function (KB) {
  const D = {};
  const CB_EX = 'https://api.exchange.coinbase.com/products/BTC-USD/candles';
  const CB_SPOT = 'https://api.coinbase.com/v2/prices/BTC-USD/spot';
  const KALSHI_DIRECT = 'https://api.elections.kalshi.com/trade-api/v2';
  const KALSHI_PROXY = '/kalshi'; // same-origin path served by server.js

  D.status = { coinbase: 'loading', kalshi: 'checking', kalshiMode: null, brti: 'checking', errors: [] };

  async function getJSON(url, opts) {
    const r = await fetch(url, Object.assign({ cache: 'no-store' }, opts || {}));
    if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`);
    const ct = r.headers.get('content-type') || '';
    if (!ct.includes('json')) throw new Error(`Non-JSON response for ${url}`);
    return r.json();
  }
  D.getJSON = getJSON;

  // ---------- Coinbase ----------
  // returns ascending [{t, low, high, open, close, vol}] ; t = bar start (unix sec)
  D.candles = async function (gran, startSec, endSec) {
    const out = new Map(); const span = gran * 300; const jobs = [];
    for (let s = startSec; s < endSec; s += span) jobs.push([s, Math.min(endSec, s + span)]);
    let i = 0;
    async function worker() {
      while (i < jobs.length) {
        const [s, e] = jobs[i++];
        const url = `${CB_EX}?granularity=${gran}&start=${new Date(s * 1000).toISOString()}&end=${new Date(e * 1000).toISOString()}`;
        let rows, tries = 0;
        while (true) { try { rows = await getJSON(url); break; } catch (err) { if (++tries > 4) throw err; await new Promise(r => setTimeout(r, 800 * tries)); } }
        for (const r of rows) out.set(r[0], { t: r[0], low: r[1], high: r[2], open: r[3], close: r[4], vol: r[5] });
      }
    }
    await Promise.all([worker(), worker()]);
    return [...out.values()].sort((a, b) => a.t - b.t);
  };
  D.latestCandles = async function (gran) {
    const rows = await getJSON(`${CB_EX}?granularity=${gran}`);
    return rows.map(r => ({ t: r[0], low: r[1], high: r[2], open: r[3], close: r[4], vol: r[5] })).sort((a, b) => a.t - b.t);
  };
  D.spot = async function () { const j = await getJSON(CB_SPOT); return parseFloat(j.data.amount); };

  // ---------- Kalshi ----------
  // Browser requests carry an Origin header, which Kalshi answers with 403, so direct calls fail.
  // We try the same-origin /kalshi/ proxy first (available when this app is served by server.js), then direct.
  async function kalshiDetect() {
    if (D.status.kalshiMode) return D.status.kalshiMode;
    if (location.protocol.startsWith('http')) { try { await getJSON(`${KALSHI_PROXY}/series/KXBTCD`); D.status.kalshiMode = 'proxy'; return 'proxy'; } catch (e) { } }
    try { await getJSON(`${KALSHI_DIRECT}/series/KXBTCD`); D.status.kalshiMode = 'direct'; return 'direct'; } catch (e) { /* expected: 403 / CORS */ }
    D.status.kalshiMode = 'none'; return 'none';
  }
  D.kalshi = async function (path) {
    const mode = await kalshiDetect();
    if (mode === 'none') throw new Error('Kalshi unavailable in this browser (Kalshi API rejects browser-origin requests; serve this app with node server.js so the same-origin /kalshi proxy is available)');
    const base = mode === 'direct' ? KALSHI_DIRECT : KALSHI_PROXY;
    return getJSON(`${base}/${path}`);
  };
  D.kalshiDetect = kalshiDetect;

  const num = x => (x == null || x === '' ? null : parseFloat(x));
  function normMarket(m) {
    return {
      ticker: m.ticker, event: m.event_ticker, floor: num(m.floor_strike),
      level: m.floor_strike != null ? Math.round(num(m.floor_strike) + 0.01) : null,
      label: m.yes_sub_title || m.subtitle || '', status: m.status, close: Date.parse(m.close_time) / 1000,
      yesBid: num(m.yes_bid_dollars), yesAsk: num(m.yes_ask_dollars), noBid: num(m.no_bid_dollars), noAsk: num(m.no_ask_dollars),
      last: num(m.last_price_dollars), vol24: num(m.volume_24h_fp), oi: num(m.open_interest_fp), strikeType: m.strike_type,
      expValue: num(m.expiration_value), result: m.result
    };
  }
  D.marketProb = function (m) { // market-implied P(yes); null if no usable quote
    if (!m) return null;
    if (m.yesBid > 0 && m.yesAsk > 0 && m.yesAsk < 1.0001 && m.yesAsk - m.yesBid <= 0.10) return (m.yesBid + m.yesAsk) / 2;
    if (m.yesAsk > 0 && m.yesAsk <= 0.02 && !(m.yesBid > 0)) return m.yesAsk / 2; // deep OTM
    if (m.yesBid >= 0.98) return (m.yesBid + Math.min(1, m.yesAsk || 1)) / 2;
    if (m.last > 0) return m.last;
    return null;
  };

  // Current open hourly KXBTCD event (cadence hourly, earliest strike_date in the future)
  D.hourlyEvent = async function () {
    const j = await D.kalshi('events?series_ticker=KXBTCD&status=open&limit=50');
    const now = Date.now() / 1000;
    const evs = (j.events || []).filter(e => (e.product_metadata || {}).cadence === 'hourly' && Date.parse(e.strike_date) / 1000 > now - 30)
      .sort((a, b) => Date.parse(a.strike_date) - Date.parse(b.strike_date));
    if (!evs.length) throw new Error('No open hourly KXBTCD event');
    const ev = evs[0];
    const mj = await D.kalshi(`markets?event_ticker=${ev.event_ticker}&limit=400`);
    const markets = (mj.markets || []).map(normMarket).filter(m => m.level).sort((a, b) => a.level - b.level);
    return { ticker: ev.event_ticker, title: ev.title, strikeTs: Date.parse(ev.strike_date) / 1000, markets };
  };
  D.m15Market = async function () {
    const j = await D.kalshi('events?series_ticker=KXBTC15M&status=open&limit=10');
    const now = Date.now() / 1000;
    const evs = (j.events || []).filter(e => Date.parse(e.strike_date) / 1000 > now - 5).sort((a, b) => Date.parse(a.strike_date) - Date.parse(b.strike_date));
    if (!evs.length) throw new Error('No open KXBTC15M event');
    const mj = await D.kalshi(`markets?event_ticker=${evs[0].event_ticker}`);
    const m = (mj.markets || []).map(normMarket)[0];
    if (!m) throw new Error('No KXBTC15M market');
    return Object.assign(m, { eventTitle: evs[0].title, eventTicker: evs[0].event_ticker });
  };
  // BRTI 60s averages at every 15-minute mark (from settled KXBTC15M markets: expiration_value at close_time)
  D.brtiHistory = async function () {
    const j = await D.kalshi('markets?series_ticker=KXBTC15M&status=settled&limit=1000');
    const map = new Map();
    for (const raw of j.markets || []) {
      const m = normMarket(raw);
      if (m.expValue) map.set(m.close, m.expValue);
      if (m.floor) map.set(m.close - 900, m.floor); // floor_strike = BRTI avg at window start
    }
    return map; // ts -> BRTI 60s average ending at ts
  };
  D.marketCandles = async function (series, ticker, startTs, endTs) {
    const j = await D.kalshi(`series/${series}/markets/${ticker}/candlesticks?start_ts=${Math.floor(startTs)}&end_ts=${Math.floor(endTs)}&period_interval=1`);
    return (j.candlesticks || []).map(c => {
      const b = num(c.yes_bid && c.yes_bid.close_dollars), a = num(c.yes_ask && c.yes_ask.close_dollars);
      const p = (b > 0 && a > 0 && a - b <= 0.15) ? (b + a) / 2 : num(c.price && c.price.close_dollars);
      return { t: c.end_period_ts, p, b, a };
    }).filter(x => x.p != null);
  };

  // Proxy for Kalshi's BRTI 60-second average at unix mark ts.
  // Coinbase Exchange does not publish 1-second bars, so use OHLC4 of the
  // 1-minute candle whose open is ts-60 (the minute immediately before the mark).
  D.ohlc4 = b => (b.open + b.high + b.low + b.close) / 4;
  D.settlementProxy = function (candles, markTs) {
    const start = markTs - 60;
    const b = Array.isArray(candles) ? candles.find(c => c.t === start) : (candles && candles.get ? candles.get(start) : null);
    return b ? D.ohlc4(b) : null;
  };

  KB.D = D;
})(window.KB);
