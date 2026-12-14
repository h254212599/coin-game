// game.js — v4 纯游戏逻辑（无 DOM/3D 依赖，node 可测）
// 模型：硬币=桌上的工位，助手=劳动力；每次翻币当场判定当场入账，没有排队积压
/* global CFG, TABLES, TIERS, CHARACTERS, UPGRADES, ROUTES, ALL_NODES, HATS, ACHIEVEMENTS */
const SAVE_KEY = 'coinGameSave_v2', LEGACY_KEY = 'coinGameSave_v1';
const store = (typeof localStorage !== 'undefined') ? localStorage : null;

// 大数显示：万 / 亿 / 万亿 / 京 / 垓 …（每 1e4 进一档）
const UNITS = ['', '万', '亿', '万亿', '京', '垓', '秭', '穰', '沟', '涧', '正', '载', '极'];
function fmt(n) {
  if (!isFinite(n)) return '∞';
  if (n < 0) return '-' + fmt(-n);
  if (n < 100) return (Math.round(n * 10) / 10).toString();
  if (n < 1e4) return Math.round(n).toLocaleString('en-US');
  let u = 0, v = n;
  while (v >= 1e4 && u < UNITS.length - 1) { v /= 1e4; u++; }
  return (v >= 100 ? v.toFixed(0) : v.toFixed(v >= 10 ? 1 : 2)).replace(/\.0+$/, '') + UNITS[u];
}
const fmtSec = s => s >= 3600 ? (s / 3600).toFixed(1) + ' 小时' : s >= 60 ? Math.ceil(s / 60) + ' 分钟' : Math.max(1, Math.ceil(s)) + ' 秒';

const Game = (() => {
  let mobile = false, rng = Math.random, S = fresh(), repSeen = 0, skipSave = false;
  const listeners = {};
  const on = (evt, fn) => { (listeners[evt] = listeners[evt] || []).push(fn); };
  const emit = (evt, data) => { (listeners[evt] || []).forEach(fn => fn(data)); };

  function fresh() {
    return {
      v: 2,
      coins: 0, lifetime: 0, allTime: 0,        // 钱 / 本桌累计 / 跨桌累计（声望看这个）
      shares: 0, tables: 1,                      // 股份（转生货币）/ 第几张桌
      table: [{ tier: 0, plated: 0 }],           // 桌上的硬币：tier 档位，plated 镀层剩余翻币次数
      workers: 0, hero: 0,                       // 助手人数 / 雷神等级（0 未召唤）
      upgrades: {}, skills: {},                  // 升级等级 / 已点技能节点
      chips: 0, hats: {},                        // 筹码 / 帽子（1=拥有 2~4=1~3 星）
      staff: {},                                 // 帮手角色：{ 角色id: 已雇数量 }
      heat: 0, feverUntil: 0, lastFeverChip: 0, gachaPity: 0, adBuffUntil: 0,
      ach: {}, seenTiers: { 0: 1 }, seen: {},
      stats: { flips: 0, heads: 0, tails: 0, crits: 0, chains: 0, plates: 0, fevers: 0, manual: 0,
               hired: 0, streak: 0, bestStreak: 0, tailsStreak: 0, pulls: 0, playSec: 0, prestiges: 0 },
      lastSave: Date.now(),
    };
  }

  const u = id => S.upgrades[id] || 0;
  const has = id => !!S.skills[id];
  const hat = key => HATS.reduce((a, h) => { const n = S.hats[h.id] || 0; return n ? a + (h.stat[key] || 0) * (1 + 0.5 * (n - 1)) : a; }, 0);
  const visCap = () => (mobile ? CFG.visCapMobile : CFG.visCapDesktop) + (has('more_workers') ? 4 : 0);
  const tierOf = c => Math.min(TIERS.length - 1, c.tier + (c.plated > 0 ? 1 : 0));
  /* ---------- 桌子阶梯 ---------- */
  const tableDef = () => TABLES[Math.min(S.tables, TABLES.length) - 1];
  const tableSlots = () => tableDef().slots;                       // 当前桌的工位数
  const tableGoal = () => S.tables <= TABLES.length ? TABLES[S.tables - 1].goal
    : TABLES[TABLES.length - 1].goal * Math.pow(10, S.tables - TABLES.length);   // 封顶后门槛继续 ×10
  const tableNextSlots = () => S.tables < TABLES.length ? TABLES[S.tables].slots : tableSlots();

  /* ---------- 声望 / 技能点 ---------- */
  const repLevel = () => S.allTime < CFG.repBase ? 0 : Math.floor(Math.log(S.allTime / CFG.repBase) / Math.log(CFG.repGrowth)) + 1;
  const repNext = () => CFG.repBase * Math.pow(CFG.repGrowth, repLevel());      // 下一级的累计收入门槛
  const skillPts = () => repLevel() - Object.keys(S.skills).length;

  const nodeDef = id => ALL_NODES.find(n => n.id === id);
  function nodeState(id) {
    if (has(id)) return 'owned';
    const d = nodeDef(id);
    if (!d) return 'locked';
    const prev = ROUTES.find(r => r.id === d.route).nodes[d.order - 1];
    if (d.order > 0 && !has(prev.id)) return 'locked';
    return skillPts() > 0 ? 'open' : 'needPt';
  }

  /* ---------- 属性汇总 ---------- */
  function calc() {
    const fever = Date.now() < S.feverUntil;
    const sp = fever ? CFG.feverSpeed : 1;
    const cheer = 1 + CFG.cheerPerExtra * Math.max(0, S.workers - visCap());
    const cap = has('high_roller') ? CFG.winCapHigh : CFG.winCap;
    const sharesMult = 1 + CFG.shareBonus * S.shares;
    const dealerN = staffCount('dealer');
    const valueMult = Math.pow(1.12, u('skill')) * (has('team_up') ? 1 + 0.15 * Math.floor(S.workers / 10) : 1)
      * (1 + hat('value')) * sharesMult * Math.pow(1.05, staffCount('chipper'));   // 筹码客：收益 +5%/名
    const win = Math.min(cap, CFG.baseWin + 0.005 * u('luck') + hat('win'));
    const paceMult = Math.pow(0.96, dealerN);                    // 发牌员：翻币节奏 +4%/名
    const c = {
      fever, speedSp: sp,
      visCap: visCap(),
      dealerN, chipperN: staffCount('chipper'),
      conjurorN: staffCount('conjuror'), keeperN: staffCount('keeper'), dicekingN: staffCount('diceking'),
      face: TIERS.map(t => t.face * Math.pow(1.10, u('polish'))),
      valueMult, sharesMult,
      manualMult: CFG.manualMult * (1 + 0.25 * u('steady')) * (1 + hat('manual')),
      win, manualWin: Math.min(0.95, win + CFG.manualWinBonus), cap,
      pity: has('pity') ? 3 : CFG.basePity,
      refund: has('refund') ? Math.min(0.6, 0.10 + 0.03 * u('refund') + hat('refund')) : 0,
      chain: has('chain') ? Math.min(0.5, 0.08 + 0.01 * u('chain')) : 0,
      crit: has('luckyday') ? 0.005 + 0.002 * u('luckyday') + hat('crit') : 0,
      critMult: has('jackpot') ? CFG.critMultJackpot : CFG.critMult,
      plateChance: [has('plate') ? 0.12 : 0, has('gild') ? 0.08 : 0, 0],
      flipMs: Math.max(180, CFG.baseFlipMs / (Math.pow(1.06, u('speed')) * sp * paceMult)),
      cooldownMs: fever ? 0 : CFG.baseCooldownMs * Math.pow(0.94, u('cool')) * paceMult,
      handMs: Math.max(240, CFG.baseHandMs * (has('flick') ? 0.7 : 1) / sp),   // 亲手翻的动作时长
      tapCap: CFG.baseTapPerSec + (has('tapfreq') ? 2 : 0) + u('tapup'),       // 手点每秒判定上限
      walkSpeed: CFG.baseWalkSpeed * Math.pow(1.06, u('speed')) * (has('fast_walk') ? 1.4 : 1) * cheer * (1 + hat('walk')) * sp,
      workerRestSec: CFG.workerRestSec * (has('tireless') ? 0.7 : 1) * Math.pow(0.9, u('diligence')),   // 每次休息表演多久
      restEvery: CFG.restEveryFlips,                                                                    // 每翻多少枚歇一次
      heatMax: CFG.heatMax,
      heatGain: (1 + 0.1 * u('heatup')) * (has('heat_2x') ? 2 : 1) * (1 + hat('heat')),
      feverSec: CFG.feverSec + 0.5 * u('feverlong') + (has('fever_long') ? 4 : 0) + hat('fever'),
      feverMustWin: has('fever_rain'),
      fanRadius: has('fan') ? 1.15 * (has('fan_radius') ? 1.5 : 1) : 0,      // 扇风半径要够到内圈（1.35）
      workerCostMult: has('more_workers') ? 0.85 : 1,
      repLevel: repLevel(), repNext: repNext(), skillPts: skillPts(),
      heroUnlocked: has('hero_call'),
      heroInterval: S.hero > 0 ? Math.max(2.5, 7 * Math.pow(0.9, S.hero - 1)) : 0,
      heroRadius: 1.3 + 0.08 * Math.max(0, S.hero - 1),
    };
    c.ratePerSec = estimate(c, fever);
    return c;
  }

  // 单次翻币期望收益（吞吐估算 / 离线用）；manual=按亲手翻算，fever 缺省看当前状态
  function evPerFlip(c, tier, manual, fever) {
    if (fever === undefined) fever = c.fever;
    const base = c.face[tier] * c.valueMult * (fever ? CFG.feverMult : 1);
    const p = manual ? c.manualWin : (fever && c.feverMustWin ? 1 : c.win);
    // 连翻：只有再翻出正面才会继续连，所以每层延续概率 = 正面率 × 连翻率；最多 5 次（depth 0~4）
    const q = p * c.chain, chainF = q > 0 ? (1 - Math.pow(q, 5)) / (1 - q) : 1;
    return base * (manual ? c.manualMult : 1) * (p * (1 + c.crit * (c.critMult - 1)) * chainF + (1 - p) * c.refund);
  }
  const softMin = (a, b, k) => (a > 0 && b > 0) ? a * b / Math.pow(Math.pow(a, k) + Math.pow(b, k), 1 / k) : 0;
  // 挂机吞吐：min(劳动力, 工位) 的软最小值。见 CFG 里的标定注释
  function estimate(c, fever) {
    const n = S.table.length;
    if (!n) return 0;
    const flip = c.flipMs / 1000, cool = fever ? 0 : c.cooldownMs / 1000;
    let ev = 0;
    for (const k of S.table) ev += evPerFlip(c, tierOf(k), false, fever);
    ev /= n;
    const wEff = S.workers ? Math.min(S.workers, c.visCap) * (1 + CFG.cheerPerExtra * Math.max(0, S.workers - c.visCap)) : 0;
    const restPer = fever ? 0 : c.workerRestSec / c.restEvery;      // 每枚摊的休息表演（狂热期间不休息）
    const labor = wEff / (CFG.walkFixedSec + CFG.walkScaledSec / (c.walkSpeed / CFG.baseWalkSpeed) + flip + CFG.restSec + restPer);
    let flips = CFG.estimateBias * softMin(labor, n / (flip + cool), CFG.softMinK);
    if (fever) flips = Math.max(flips, n * (S.workers ? CFG.feverAutoPerCoin : 2));    // 狂热：硬币自己每隔约 0.5 秒翻一次
    return flips * ev;
  }

  /* ---------- 消耗与购买 ---------- */
  const tierCount = i => S.table.reduce((a, c) => a + (c.tier === i ? 1 : 0), 0);
  const coinUnlocked = i => !TIERS[i].skill || !!S.skills[TIERS[i].skill];
  const coinCost = i => Math.ceil(TIERS[i].cost * Math.pow(TIERS[i].growth, tierCount(i)));
  function coinBuyable(i) {                    // 桌满时只能用高阶币换掉最低阶的那枚
    if (!coinUnlocked(i)) return { ok: false, why: 'locked' };
    if (S.table.length >= tableSlots() && i <= Math.min(...S.table.map(c => c.tier))) return { ok: false, why: 'full' };
    return { ok: S.coins >= coinCost(i), why: S.coins >= coinCost(i) ? '' : 'poor' };
  }
  function buyCoin(i) {
    if (!coinBuyable(i).ok) return false;
    S.coins -= coinCost(i);
    if (S.table.length >= tableSlots()) {      // 换掉最低阶（同阶取镀层已用完的）
      let idx = 0;
      S.table.forEach((c, k) => { if (c.tier < S.table[idx].tier || (c.tier === S.table[idx].tier && c.plated < S.table[idx].plated)) idx = k; });
      S.table.splice(idx, 1);
    }
    S.table.push({ tier: i, plated: 0 });
    if (!S.seenTiers[i]) { S.seenTiers[i] = 1; S.chips++; emit('chip', { reason: '首次上桌' + TIERS[i].name, hat: null }); }
    emit('buy', { kind: 'coin', tier: i });
    return true;
  }

  const workerCost = () => Math.ceil(CFG.workerCost * Math.pow(CFG.workerGrowth, S.workers) * calc().workerCostMult);
  function buyWorker() {
    const c = workerCost();
    if (S.coins < c) return false;
    S.coins -= c; S.workers++; S.stats.hired++;
    emit('buy', { kind: 'worker' });
    return true;
  }

  const upDef = id => UPGRADES.find(x => x.id === id);
  const upCost = id => Math.ceil(upDef(id).cost * Math.pow(upDef(id).growth, u(id)));
  function upBuyable(id) {
    const d = upDef(id);
    if (d.skill && !has(d.skill)) return { ok: false, why: 'locked' };
    if (u(id) >= d.max) return { ok: false, why: 'max' };
    return { ok: S.coins >= upCost(id), why: S.coins >= upCost(id) ? '' : 'poor' };
  }
  function buyUpgrade(id) {
    if (!upBuyable(id).ok) return false;
    S.coins -= upCost(id); S.upgrades[id] = u(id) + 1;
    emit('buy', { kind: 'upgrade', id });
    return true;
  }

  function buySkill(id) {
    if (nodeState(id) !== 'open') return false;
    S.skills[id] = 1;
    emit('skill', { id });
    return true;
  }
  const respecCost = () => Math.max(CFG.respecMinCost, Math.floor(calc().ratePerSec * CFG.respecMinutes * 60));
  function respecSkills() {
    if (!Object.keys(S.skills).length) return false;
    const c = respecCost();
    if (S.coins < c) return false;
    S.coins -= c; S.skills = {};
    emit('skill', { id: null });
    return true;
  }

  const heroCost = () => Math.ceil(5000 * Math.pow(1.6, S.hero));          // 第 1 次是召唤价
  function buyHero() {
    if (!has('hero_call') || S.coins < heroCost()) return false;
    S.coins -= heroCost(); S.hero++;
    emit('buy', { kind: 'hero' });
    return true;
  }

  /* ---------- 帮手角色 ---------- */
  const charDef = id => CHARACTERS.find(c => c.id === id);
  const staffCount = id => S.staff[id] || 0;
  const staffCost = id => { const d = charDef(id); return Math.ceil(d.cost * Math.pow(d.growth || 1.6, staffCount(id))); };
  const staffUnlocked = id => { const d = charDef(id); return repLevel() >= (d.unlockRep || 0); };
  const staffBuyable = id => {
    const d = charDef(id);
    if (!staffUnlocked(id)) return { ok: false, why: 'locked' };
    if (staffCount(id) >= d.max) return { ok: false, why: 'max' };
    return { ok: S.coins >= staffCost(id), why: S.coins >= staffCost(id) ? '' : 'poor' };
  };
  function buyStaff(id) {
    if (!staffBuyable(id).ok) return false;
    S.coins -= staffCost(id);
    S.staff[id] = staffCount(id) + 1;
    emit('buy', { kind: 'staff', id });
    return true;
  }

  /* ---------- 翻币判定 ---------- */
  function earn(gain) {
    if (Date.now() < S.adBuffUntil) gain = Math.ceil(gain * CFG.adBuffMult);   // 激励视频收益 buff
    S.coins += gain; S.lifetime += gain; S.allTime += gain;
    const lv = repLevel();
    if (lv > repSeen) { S.chips += lv - repSeen; emit('rep', { level: lv, gained: lv - repSeen }); repSeen = lv; }
  }
  function addHeat(n) {
    const c = calc();
    if (c.fever) return;
    const since = Date.now() - S.feverUntil;
    if (since > 0 && since < CFG.feverRestMs) n *= 0.5;    // 狂热刚结束：热度减半进，防大后期常驻
    S.heat = Math.min(c.heatMax, S.heat + n * c.heatGain);
    if (S.heat >= c.heatMax) startFever(c);
  }
  function startFever(c) {
    S.heat = 0; S.feverUntil = Date.now() + c.feverSec * 1000; S.stats.fevers++;
    const now = Date.now();
    if (now - S.lastFeverChip >= CFG.feverChipGapMs) { S.lastFeverChip = now; S.chips++; }
    emit('fever', c);
  }
  // 一次翻币：当场判定、当场入账。返回结果供场景决定落面和飘字
  function resolveFlip(coin, source, depth) {          // source: worker | manual | hero | fever
    const c = calc(), st = S.stats;
    const tier = tierOf(coin);
    const base = c.face[tier] * c.valueMult * (c.fever ? CFG.feverMult : 1);
    let chance = source === 'manual' ? c.manualWin : c.win;
    if (c.fever && c.feverMustWin) chance = 1;
    if (st.tailsStreak >= c.pity) chance = 1;         // 连空保底
    const win = rng() < chance;
    let gain = 0, crit = false, chain = false, plated = false;
    if (win) {
      let m = source === 'manual' ? c.manualMult : 1;
      if (c.crit > 0 && rng() < c.crit) { m *= c.critMult; crit = true; st.crits++; }
      gain = base * m;
      st.streak++; st.bestStreak = Math.max(st.bestStreak, st.streak); st.tailsStreak = 0;
      if (c.chain > 0 && (depth || 0) < 4 && rng() < c.chain) { chain = true; st.chains++; }
    } else {
      st.tailsStreak++; st.streak = 0;
      if (c.refund > 0) gain = base * c.refund;
      const pc = c.plateChance[coin.tier];             // 镀层：低阶币翻反面有几率临时升一档
      if (pc > 0 && coin.plated <= 0 && rng() < pc) { coin.plated = CFG.plateFlips + 1; plated = true; st.plates++; }
    }
    if (coin.plated > 0) coin.plated--;
    st.flips++; if (win) st.heads++; else st.tails++;
    if (source === 'manual') { st.manual++; earn(gain); addHeat(1); }
    else { earn(gain); addHeat(CFG.workerHeat); }              // 助手/雷神翻币也给热度（狂热中 addHeat 自动忽略）
    return { win, gain, crit, chain, plated, tier, exhausted: coin.plated === 0, source };
  }

  /* ---------- 扭蛋机 ---------- */
  function rollHat() {                                 // 抽一顶（不扣筹码）：结果当场结算
    S.stats.pulls++;
    let pool = HATS;
    if (S.gachaPity >= CFG.gachaPity) pool = HATS.filter(h => h.rarity >= 1);   // 保底：必出稀有以上
    const total = pool.reduce((a, h) => a + h.w, 0);
    let r = rng() * total, hat = pool[0];
    for (const h of pool) { r -= h.w; if (r < 0) { hat = h; break; } }
    S.gachaPity = hat.rarity >= 1 ? 0 : S.gachaPity + 1;
    const have = S.hats[hat.id] || 0;
    let star = 0, back = 0;
    if (!have) S.hats[hat.id] = 1;
    else if (have < 4) { S.hats[hat.id] = have + 1; star = have; }
    else { back = 2; S.chips += 2; }                   // 3 星满了，退 2 筹码
    return { hat, isNew: !have, star, back };
  }
  function gachaPull() {
    if (S.chips < CFG.gachaCost) return null;
    S.chips -= CFG.gachaCost;
    return rollHat();
  }
  // 十连：按 9 次计价（送一抽）；筹码不够返回空数组且不扣钱
  function gachaPulls(n) {
    const pay = n >= 10 ? 9 : n;
    if (S.chips < CFG.gachaCost * pay) return [];
    S.chips -= CFG.gachaCost * pay;
    const out = [];
    for (let i = 0; i < n; i++) out.push(rollHat());
    return out;
  }

  /* ---------- 换新桌（转生） ---------- */
  const canPrestige = () => S.lifetime >= tableGoal();
  const sharesGain = () => Math.floor(CFG.prestigeShares * Math.sqrt(S.lifetime / tableGoal()));
  function prestige() {
    if (!canPrestige()) return 0;
    const g = sharesGain();
    Object.assign(S, {
      coins: 0, lifetime: 0, table: [{ tier: 0, plated: 0 }], workers: 0, hero: 0, upgrades: {},
      heat: 0, feverUntil: 0, seenTiers: { 0: 1 },
    });
    S.shares += g; S.tables++; S.stats.prestiges++;
    emit('prestige', { shares: g });
    return g;
  }

  /* ---------- 成就 ---------- */
  const achTarget = def => Math.round(def.base * Math.pow(def.mult, S.ach[def.key] || 0));
  function achValues() {
    const st = S.stats;
    return { flips: st.flips, earned: S.allTime, hired: st.hired, fevers: st.fevers, crits: st.crits };
  }
  function checkAchievements() {
    const vals = achValues(), claimed = [];
    for (const def of ACHIEVEMENTS) {
      const target = achTarget(def);
      if (vals[def.key] >= target) { S.ach[def.key] = (S.ach[def.key] || 0) + 1; S.chips++; claimed.push({ def, target }); }
    }
    return claimed;
  }

  /* ---------- 离线 / 后台补算 ---------- */
  function offlineEarn(sec) {
    if (sec < CFG.offlineMinSec) return 0;
    const c = calc();
    return Math.floor(estimate(c, false) * Math.min(sec, CFG.offlineCapSec) * CFG.offlineRate);
  }
  // 离线收益直接入账（走 earn，声望照算），回来时只弹一张结算单
  function grantOffline(sec) {
    const amt = offlineEarn(sec);
    if (amt > 0) earn(amt);
    return amt;
  }
  // 标签页切到后台再回来：按挂机吞吐全速补算（浏览器会掐掉后台的动画帧）
  function catchUp(sec) {
    if (sec < 5) return 0;
    const amt = Math.floor(estimate(calc(), false) * Math.min(sec, CFG.offlineCapSec));
    if (amt > 0) earn(amt);
    return amt;
  }

  /* ---------- 存档 ---------- */
  function sanitize(d) {
    const f = fresh();
    if (!d || typeof d !== 'object' || typeof d.coins !== 'number') return null;
    const num = x => (typeof x === 'number' && isFinite(x) && x >= 0) ? x : 0;
    const tno = Math.max(1, num(d.tables) | 0);
    const ms = TABLES[Math.min(tno, TABLES.length) - 1].slots;
    const table = Array.isArray(d.table) ? d.table.filter(c => c && TIERS[c.tier]).slice(0, ms).map(c => ({ tier: c.tier | 0, plated: num(c.plated) })) : [];
    if (!table.length) table.push({ tier: 0, plated: 0 });
    const lv = (o, max) => Object.fromEntries(Object.entries(o || {}).filter(([k, v]) => typeof v === 'number' && v > 0).map(([k, v]) => [k, Math.min(v | 0, max)]));
    return {
      v: 2, coins: num(d.coins), lifetime: num(d.lifetime), allTime: num(d.allTime),
      shares: num(d.shares) | 0, tables: tno,
      table, workers: num(d.workers) | 0, hero: num(d.hero) | 0,
      upgrades: lv(d.upgrades, 1000), skills: Object.fromEntries(Object.entries(d.skills || {}).filter(([k]) => nodeDef(k))),
      chips: num(d.chips) | 0,
      hats: Object.fromEntries(Object.entries(d.hats || {}).filter(([k, v]) => HATS.some(h => h.id === k) && v > 0).map(([k, v]) => [k, Math.min(4, v | 0)])),
      heat: num(d.heat), feverUntil: num(d.feverUntil), lastFeverChip: num(d.lastFeverChip), gachaPity: num(d.gachaPity) | 0, adBuffUntil: num(d.adBuffUntil),
      staff: Object.fromEntries(Object.entries(d.staff || {}).filter(([k, v]) => charDef(k) && v > 0).map(([k, v]) => [k, Math.min(v | 0, charDef(k).max)])),
      ach: lv(d.ach, 1e6), seenTiers: d.seenTiers || { 0: 1 }, seen: d.seen || {},
      stats: Object.assign(f.stats, lv(d.stats, 1e15)),
      lastSave: num(d.lastSave) || Date.now(),
    };
  }
  function save() {
    if (skipSave) return;                                 // 模拟离线后等重载，期间别再存
    S.lastSave = Date.now();
    if (store) try { store.setItem(SAVE_KEY, JSON.stringify(S)); } catch (e) { /* 存储满等极端情况，忽略 */ }
  }
  function load() {
    if (!store) return { loaded: false };
    let raw = null;
    try { raw = store.getItem(SAVE_KEY); } catch (e) { /* 隐私模式 */ }
    if (raw) {
      try { const d = sanitize(JSON.parse(raw)); if (d) { S = d; repSeen = repLevel(); return { loaded: true, offlineSec: Math.max(0, (Date.now() - S.lastSave) / 1000) }; } } catch (e) { /* 坏档走新建 */ }
    }
    let old = null;
    try { old = store.getItem(LEGACY_KEY); } catch (e) { /* 忽略 */ }
    if (old) {                                       // v1 旧档：按持有 + 累计收入折算成启动资金，声望照算
      try {
        const d = JSON.parse(old), earned = num(d.stats && d.stats.earned);
        S = fresh();
        S.coins = num(d.coins) + earned * 0.5; S.allTime = earned; repSeen = repLevel();
        return { loaded: true, migrated: true, gift: S.coins };
      } catch (e) { /* 忽略 */ }
    }
    return { loaded: false };
  }
  function importSave(json) {
    try { const d = sanitize(JSON.parse(json)); if (!d) return false; S = d; repSeen = repLevel(); save(); return true; } catch (e) { return false; }
  }
  function reset() { S = fresh(); repSeen = 0; save(); }

  /* ---------- 激励视频奖励 ---------- */
  const adBuffLeft = () => Math.max(0, S.adBuffUntil - Date.now());
  function activateAdBuff() {                  // 全局收益 ×CFG.adBuffMult，叠时长
    S.adBuffUntil = Math.max(Date.now(), S.adBuffUntil) + CFG.adBuffHours * 3600 * 1000;
    save(); return adBuffLeft();
  }
  // 离线收益翻倍：结算单已发过一份，这里按同额再补一份（走 earn，声望照算）
  function claimOfflineDouble(sec) {
    const amt = offlineEarn(sec);
    if (amt > 0) earn(amt);
    return amt;
  }
  const num = x => (typeof x === 'number' && isFinite(x) && x >= 0) ? x : 0;

  return {
    get state() { return S; },
    setMobile: m => { mobile = !!m; }, isMobile: () => mobile,
    setRng: f => { rng = f || Math.random; },
    on,
    fresh, calc, estimate, evPerFlip, tierOf,
    coinUnlocked, coinCost, coinBuyable, buyCoin, workerCost, buyWorker,
    upCost, upBuyable, buyUpgrade, nodeState, buySkill, respecCost, respecSkills,
    heroCost, buyHero,
    resolveFlip, addHeat,
    gachaPull, gachaPulls, canPrestige, sharesGain, prestige,
    tableSlots, tableGoal, tableNextSlots,
    charDef, staffCount, staffCost, staffBuyable, staffUnlocked, buyStaff,
    achTarget, achValues, checkAchievements, offlineEarn, grantOffline, catchUp,
    adBuffLeft, activateAdBuff, claimOfflineDouble,
    repLevel, save, load, importSave, reset, fmt, fmtSec,
    debug: { coins: n => { S.coins += n; }, chips: n => { S.chips += n; }, rep: n => { S.allTime += n; repSeen = repLevel(); },
            lifetime: n => { S.lifetime = n; },   // 自测用：直接设本桌累计收入
            // 把存档时间拨回去再落盘（绕过 save），重载后就会走离线结算
            warp: sec => { S.lastSave = Date.now() - sec * 1000; try { store && store.setItem(SAVE_KEY, JSON.stringify(S)); } catch (e) { /* 忽略 */ } skipSave = true; } },
  };
})();

if (typeof module !== 'undefined') module.exports = { Game, fmt, fmtSec };
