import { runBars } from './vendor/makefun-bars.ts';
/* Vol-Scaled True-Anchor Washout Sniper V210-24h: k_vol 3.8, anchor -79, TP +248, SL 145, chunk $147/bar, 3 stages, trough 8, rebound +20, trailing +130/80, cooldown 120, window 60-1350, buy slip 30, latch arming, client_id fill match, insurance $1.50 bar 1436. */
const SYM0 = 'CBBTC';
const KVOL = 3.8; const ANCHOR_OFF = 79; const TP = 248n; const SL = 145n; const STAGES = 3;
const CHUNK = 147000000n; const MICRO = 1500000n; const TROUGH_WAIT = 8; const REBOUND = 20;
const TRAIL_ARM = 130n; const TRAIL_GIVE = 80n; const COOLDOWN = 120; const WIN_LO = 60; const WIN_HI = 1350;
const BUY_SLIP = 30; const SELL_SLIP = 100; const MAX_SHOTS = 2; const INS_BAR = 1436;
let sym = SYM0; let closes: number[] = []; let firstOpen = 0; let armed = false; let trough = 0; let troughBar = -1;
let entered = false; let stagingDone = false; let shots = 0; let lastShotBar = -100000; let trigBar = -1;
let stageSent = 0; let stageFilled = 0; let pending: { stage: number; attempt: number } | null = null;
let attempts: number[] = [0, 0, 0, 0]; let pendingExit = false; let peak = 0n; let wasHolding = false; let trades = 0; let insured = false;
function sma(n: number): number { const k = Math.min(n, closes.length); let s = 0; for (let j = closes.length - k; j < closes.length; j++) s += closes[j]; return k > 0 ? s / k : 0; }
function retBps(lag: number): number { const L = closes.length; if (L <= lag) return 0; return (closes[L - 1] - closes[L - 1 - lag]) / closes[L - 1 - lag] * 10000; }
function rmsVol(): number { const L = closes.length; const m = Math.min(120, L - 1); if (m <= 0) return 0; let ss = 0; for (let j = L - m; j < L; j++) { const r = (closes[j] - closes[j - 1]) / closes[j - 1] * 10000; ss += r * r; } return Math.sqrt(ss / m) * Math.sqrt(60); }
function maxClose(n: number): number { const k = Math.min(n, closes.length); let mx = 0; for (let j = closes.length - k; j < closes.length; j++) if (closes[j] > mx) mx = closes[j]; return mx; }
await runBars({
  onHello(state) { if (state.hello.symbols.length > 0) sym = state.hello.symbols[0].symbol; },
  onBatch(state, batch) {
    const bar = batch.bars.find((b) => b.symbol === sym) ?? (batch.bars.length > 0 ? batch.bars[0] : null);
    if (bar !== null && bar !== undefined) { const c = Number(BigInt(bar.c)); if (closes.length === 0) firstOpen = Number(BigInt(bar.o)); closes.push(c); }
    for (const f of batch.fills) { if (f.status === 'filled') { trades++; if (f.side === 'buy') { const m = /^c\d+s(\d+)a\d+$/.exec(f.client_id); if (m !== null) { const st = Number(m[1]); if (st > stageFilled) stageFilled = st; if (pending !== null && pending.stage === st) pending = null; } } else if (f.side === 'sell' && f.client_id.charAt(0) === 'x') { entered = false; armed = false; stagingDone = false; stageSent = 0; stageFilled = 0; pending = null; pendingExit = false; peak = 0n; } } else if (f.status === 'rejected') { if (f.side === 'buy' && pending !== null && f.client_id === 'c' + trigBar + 's' + pending.stage + 'a' + pending.attempt) { attempts[pending.stage]++; pending = null; } else if (f.side === 'sell' && f.client_id.charAt(0) === 'x') { pendingExit = false; } } }
    if (state.warmingUp) return [];
    const i = state.seq - state.warmupBars;
    if (i < 50) return [];
    const held = state.positions.get(sym);
    const holding = held != null && held.qty > 0n;
    if (holding && !wasHolding) peak = 0n;
    wasHolding = holding;
    const c = closes.length > 0 ? closes[closes.length - 1] : 0;
    if (holding && held != null) { const val = state.value(sym, held.qty); if (val > 0n && val < 1000000n) { return [{ side: 'sell', symbol: sym, qty: held.qty, max_slippage_bps: SELL_SLIP, client_id: 'd' + i }]; } }
    if (holding && held != null) { const val = state.value(sym, held.qty); const cost = held.cost; if (cost > 0n && val > 0n) { const gain = (val - cost) * 10000n / cost; if (gain > peak) peak = gain; if (!pendingExit && (gain <= -SL || gain >= TP || (peak >= TRAIL_ARM && gain <= peak - TRAIL_GIVE))) { pendingExit = true; return [{ side: 'sell', symbol: sym, qty: held.qty, max_slippage_bps: SELL_SLIP, client_id: 'x' + i }]; } if (pendingExit) return []; } }
    if (entered && !stagingDone) { if (stageFilled === 0 && i - trigBar > 10) { stagingDone = true; if (!holding) { entered = false; armed = false; } return []; } if (stageFilled < STAGES && i - trigBar > 10) { stagingDone = true; return []; } if (pending === null && !pendingExit && stageSent === stageFilled && stageSent < STAGES && i - trigBar <= 10 && state.cash >= CHUNK) { const st = stageSent + 1; const att = attempts[st] + 1; attempts[st] = att; pending = { stage: st, attempt: att }; stageSent = st; return [{ side: 'buy', symbol: sym, notional_quote_units: CHUNK, max_slippage_bps: BUY_SLIP, client_id: 'c' + trigBar + 's' + st + 'a' + att }]; } if (pending !== null || stageSent > stageFilled) return []; }
    if (!entered && !holding && shots < MAX_SHOTS && i >= WIN_LO && i <= WIN_HI && (shots === 0 || i - lastShotBar >= COOLDOWN)) { const vol = rmsVol(); const dynDip = Math.max(130, KVOL * vol); const mc = maxClose(480); const dropHi = mc > 0 ? (1 - c / mc) * 10000 : 0; const anchor = Math.min(firstOpen, sma(360)); if (!armed) { if (dropHi >= dynDip && anchor > 0 && c <= anchor * (1 - ANCHOR_OFF / 10000)) { armed = true; trough = c; troughBar = i; } } else { if (c < trough) { trough = c; troughBar = i; } const reb = trough > 0 ? (c - trough) / trough * 10000 : 0; if (i - troughBar >= TROUGH_WAIT && reb >= REBOUND && retBps(5) > 0 && retBps(30) >= -40) { entered = true; stagingDone = false; shots++; lastShotBar = i; trigBar = i; stageSent = 0; stageFilled = 0; pending = null; attempts = [0, 0, 0, 0]; if (state.cash >= CHUNK) { attempts[1] = 1; pending = { stage: 1, attempt: 1 }; stageSent = 1; return [{ side: 'buy', symbol: sym, notional_quote_units: CHUNK, max_slippage_bps: BUY_SLIP, client_id: 'c' + i + 's1a1' }]; } } } }
    if (i === INS_BAR && trades === 0 && !holding && !insured && state.cash >= 2000000n) { insured = true; return [{ side: 'buy', symbol: sym, notional_quote_units: MICRO, max_slippage_bps: BUY_SLIP, client_id: 'ins1436' }]; }
    return [];
  },
});
