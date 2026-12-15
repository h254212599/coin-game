// ui.js — 界面控制器：HUD / 停靠栏（商店·升级·收藏）/ 技能树 / 扭蛋机 / 设置 / 离线结算 / 飘字 / 合成音效
/* global Game, Scene3D, CFG, TIERS, UPGRADES, UPGROUPS, ROUTES, ALL_NODES, HATS, ACHIEVEMENTS , CHARACTERS */
(() => {
  const $ = id => document.getElementById(id);
  const St = () => Game.state;                      // Game.load() 会整体换掉状态对象，每次都现取
  const fmt = Game.fmt, fmtSec = Game.fmtSec;
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const ic = (id, cls) => `<img src="ui/icons/${id}.png" alt=""${cls ? ` class="${cls}"` : ""}>`;
  const now = () => performance.now();
  const coarse = () => matchMedia("(pointer: coarse)").matches;
  const phone = () => coarse() || Math.min(innerWidth, innerHeight) < 600;
  // 窄屏/竖屏：停靠栏落到底部、点页签展开（和 index.html 的媒体查询同口径）；手机端少画几个助手
  const narrow = matchMedia("(orientation: portrait), (max-width: 860px)");
  Game.setMobile(phone());

  /* ---------- 音效：振荡器合成，无素材 ---------- */
  let AC = null, muted = false, lastSfx = 0;
  try { muted = localStorage.getItem("coinGameMuted") === "1"; } catch (e) { /* 隐私模式 */ }
  function audio() {
    if (!AC) { try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { /* 不支持就算了 */ } }
    if (AC && AC.state === "suspended") AC.resume();
  }
  function beep(freq, dur, type, vol, delay, slide) {
    if (!AC || muted) return;
    dur = dur || 0.08; type = type || "sine"; vol = vol || 0.1; delay = delay || 0;
    const o = AC.createOscillator(), g = AC.createGain(), t = AC.currentTime + delay;
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
    o.connect(g); g.connect(AC.destination);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.start(t); o.stop(t + dur + 0.02);
  }
  const gate = ms => { if (now() - lastSfx < ms) return false; lastSfx = now(); return true; };
  const sfx = {
    win: () => { if (!gate(70)) return; const f = [880, 988, 1175][Math.floor(Math.random() * 3)]; beep(f, .07, "triangle", .06); beep(f * 1.5, .1, "triangle", .045, .04); },
    lose: () => { if (gate(90)) beep(170, .09, "sine", .05, 0, -60); },
    crit: () => [523, 659, 784, 1047, 1319].forEach((f, i) => beep(f, .12, "square", .045, i * .06)),
    plate: () => { beep(1320, .06, "sine", .055); beep(1760, .1, "sine", .055, .06); beep(2217, .14, "sine", .045, .12); },
    buy: () => { beep(660, .05, "triangle", .08); beep(990, .07, "triangle", .07, .04); },
    deny: () => beep(140, .1, "sawtooth", .04),
    fever: () => { for (let i = 0; i < 8; i++) beep(330 * Math.pow(1.122, i), .09, "sawtooth", .045, i * .05); beep(80, .5, "sawtooth", .12, .4); },
    gacha: () => { beep(440, .08, "triangle", .08); beep(660, .08, "triangle", .08, .08); beep(880, .14, "triangle", .08, .16); },
    ach: () => [523, 659, 784].forEach((f, i) => beep(f, .1, "triangle", .07, i * .09)),
    thunder: () => { beep(90, .3, "sawtooth", .13); beep(55, .45, "sawtooth", .09, .05); },
    skill: () => { beep(392, .1, "triangle", .07); beep(523, .1, "triangle", .07, .09); beep(784, .18, "triangle", .07, .18); },
  };

  /* ---------- 飘字 / 提示 ---------- */
  const pool = [];
  function float(text, pos, cls) {
    let el = pool.find(e => !e.busy);
    if (!el) {
      if (pool.length >= 48) return;
      el = document.createElement("div"); $("fx").appendChild(el); pool.push(el);
    }
    el.busy = true; el.className = "float " + (cls || ""); el.textContent = text;
    el.style.left = Math.round(pos[0]) + "px"; el.style.top = Math.round(pos[1]) + "px";
    el.style.animation = "none"; void el.offsetWidth; el.style.animation = "";
    clearTimeout(el._t);
    el._t = setTimeout(() => { el.busy = false; el.textContent = ""; }, cls === "crit" ? 1400 : 900);
  }
  function toast(html) {
    const box = $("toasts"), el = document.createElement("div");
    el.className = "toast pk-pill"; el.innerHTML = html;
    box.appendChild(el);
    while (box.children.length > 3) box.firstChild.remove();
    setTimeout(() => el.remove(), 3200);
  }
  // 悬停说明（桌面端）：提示框的尾巴在左下角，所以左对齐挂在目标上方
  document.addEventListener("mouseover", e => {
    const t = e.target.closest && e.target.closest("[data-tip]");
    if (!t || t.dataset.tip === "" || coarse()) return;
    const el = $("tip"); el.innerHTML = t.dataset.tip; el.hidden = false;
    const r = t.getBoundingClientRect();
    el.style.left = Math.max(8, Math.min(innerWidth - el.offsetWidth - 8, r.left - 28)) + "px";
    el.style.top = Math.max(8, r.top - el.offsetHeight - 16) + "px";
  });
  document.addEventListener("mouseout", e => { if (e.target.closest && e.target.closest("[data-tip]")) $("tip").hidden = true; });

  /* ---------- HUD ---------- */
  let feverUi = false;
  function nextGoal(c) {
    const s = St(), rate = c.ratePerSec || 1.5;
    if (c.skillPts > 0) return { label: "有技能点，点这里去技能树", act: "tree" };
    if (!s.workers) return { label: "雇第一个助手", ready: "钱够了，去「商店」雇第一个助手", need: Game.workerCost(), have: s.coins, rate };
    if (s.table.length < 6 && Game.coinBuyable(0).why !== "full") return { label: "再买一枚硬币上桌", ready: "钱够了，去「商店」再买一枚硬币", need: Game.coinCost(0), have: s.coins, rate };
    if (s.lifetime > Game.tableGoal() * 0.3) return { label: `本桌收入到门槛就能换 ${Game.tableNextSlots()} 格新桌`, ready: `可以换新桌了（${Game.tableNextSlots()} 格），点右边「换桌」卡`, need: Game.tableGoal(), have: s.lifetime, rate };
    return { label: `声望升到 ${c.repLevel + 1} 级，得 1 个技能点`, need: c.repNext, have: s.allTime, rate };
  }
  function renderHud() {
    const s = St(), c = Game.calc();
    $("amt").textContent = fmt(s.coins);
    $("rate").textContent = `+${fmt(c.ratePerSec)} / 秒`;
    $("chipNum").textContent = s.chips;
    const g = nextGoal(c), gap = Math.max(0, g.need - g.have);
    $("goalTxt").textContent = g.act ? g.label : gap > 0 ? `${g.label} · 还差 ¥${fmt(gap)}（约 ${fmtSec(gap / g.rate)}）` : g.ready;
    const pct = c.fever ? 1 : Math.min(1, s.heat / c.heatMax);
    $("feverFill").style.width = `calc((100% - 10px) * ${pct.toFixed(3)})`;
    const feverSec = Math.max(0, Math.ceil((s.feverUntil - Date.now()) / 1000));
    $("feverTxt").textContent = c.fever ? (narrow.matches ? `狂热 ×${CFG.feverMult} · ${feverSec} 秒` : `狂热时刻 · 收益 ×${CFG.feverMult} · ${feverSec} 秒`)
                                        : (narrow.matches ? `热度 ${Math.round(pct * 100)}% · 攒满进狂热` : `热度 ${Math.round(pct * 100)}% · 攒满进狂热时刻`);
    if (c.fever !== feverUi) {
      feverUi = c.fever;
      document.body.classList.toggle("fever", feverUi);
      if (feverUi) { const b = $("feverBanner"); b.classList.remove("show"); void b.offsetWidth; b.classList.add("show"); setTimeout(() => b.classList.remove("show"), 1500); }
    }
    $("treePts").hidden = c.skillPts <= 0; $("treePts").textContent = c.skillPts;
    $("gachaDot").hidden = s.chips < CFG.gachaCost;
    renderTableCard();
  }
  /* 换桌卡：常驻停靠栏顶部，收入进度实时刷（不进 dockSig 缓存，lifetime 每秒都在涨） */
  function renderTableCard() {
    const s = St(), can = Game.canPrestige(), pct = Math.min(1, s.lifetime / Game.tableGoal());
    $("tableCard").classList.toggle("ready", can);
    $("tcName").textContent = `第 ${s.tables} 张桌 · ${Game.tableSlots()} 格`;
    $("tcTag").textContent = can ? "换新桌 ▸" : "换桌 ▸";
    $("tcFill").style.width = `calc((100% - 10px) * ${pct.toFixed(3)})`;
    $("tcTxt").textContent = can ? `可换！得 ${Game.sharesGain()} 份股份` : `${Math.round(pct * 100)}%`;
  }

  /* ---------- 停靠栏：商店 / 升级 / 收藏 ---------- */
  let curTab = "shop", dockSig = "";
  const rowHTML = r => `<div class="row click" data-act="${r.act}" data-arg="${r.arg ?? ""}" data-tip="${esc(r.tip || "")}">
      <div class="slot">${ic(r.icon)}${r.badge ? `<em class="cnt">${r.badge}</em>` : ""}</div>
      <div class="info"><b>${r.name}</b><small>${r.desc}</small></div>
      <button class="pk-btn ${r.can ? (r.primary ? "primary" : "secondary") : "off"}"${r.can ? "" : " disabled"}>${r.text}</button>
    </div>`;
  const markPrimary = rows => { let done = false; for (const r of rows) if (!r.noPrimary && r.can && !done) { r.primary = true; done = true; } return rows; };
  const routeOf = node => ROUTES.find(r => r.nodes.some(n => n.id === node));
  function shopRows() {
    const s = St(), c = Game.calc(), rows = [];
    const wc = Game.workerCost();
    rows.push({ act: "buyWorker", icon: "worker", name: "助手", badge: s.workers ? "×" + s.workers : null,
      desc: s.workers ? `已有 ${s.workers} 名 · 自己找币翻` : "雇一个，替你自动翻币", text: "¥" + fmt(wc), can: s.coins >= wc,
      tip: `每雇一名多一个助手。超出可视上限（现在 ${c.visCap} 名）后，每名改为全员手速 +4%` });
    TIERS.forEach((t, i) => {
      const unlocked = Game.coinUnlocked(i);
      if (!unlocked && !(i > 0 && Game.coinUnlocked(i - 1))) return;          // 更高阶的等前一档解锁再露出
      const st = Game.coinBuyable(i), n = s.table.filter(x => x.tier === i).length;
      rows.push({ act: "buyCoin", arg: i, icon: t.icon, name: t.name, badge: n ? "×" + n : null,
        desc: unlocked ? (st.why === "full" ? "桌满：换掉最低阶那枚" : `正面 ¥${fmt(c.face[i])}${n ? " · 可镀层" : ""}`)
                       : `技能树「${routeOf(t.skill).name}」解锁 · 正面 ¥${fmt(c.face[i])}`,
        text: unlocked ? "¥" + fmt(Game.coinCost(i)) : "未解锁", can: st.ok, tip: t.tip });
    });
    if (c.heroUnlocked) {
      const hc = Game.heroCost();
      rows.push({ act: "buyHero", icon: "hammer", name: "雷神", badge: s.hero ? "Lv" + s.hero : null,
        desc: s.hero ? `每 ${c.heroInterval.toFixed(1)} 秒砸一片，半径 ${c.heroRadius.toFixed(1)}` : "砸地：范围内的硬币一起翻",
        text: "¥" + fmt(hc), can: s.coins >= hc });
    }
    return rows;
  }
  function upRows() {
    const s = St(), rows = [];
    UPGROUPS.forEach((g, gi) => {
      rows.push({ header: g });
      UPGRADES.filter(u => u.group === gi).forEach(u => {
        const st = Game.upBuyable(u.id), lv = s.upgrades[u.id] || 0;
        rows.push({ act: "buyUp", arg: u.id, icon: u.icon, name: u.name, badge: lv ? "Lv" + lv : null,
          desc: st.why === "locked" ? `技能树「${routeOf(u.skill).name}」解锁` : st.why === "max" ? `已满级 · ${u.tip}` : u.tip,
          text: st.why === "locked" ? "未解锁" : st.why === "max" ? "满级" : "¥" + fmt(Game.upCost(u.id)), can: st.ok });
      });
    });
    return rows;
  }
  const RAR = ["common", "rare", "epic"], RAR_NAME = ["普通", "稀有", "史诗"];
  const hatCell = h => {
    const n = St().hats[h.id] || 0;
    return `<div class="hcell" data-tip="${esc(`${h.name}（${RAR_NAME[h.rarity]}）：${h.tip}${n > 1 ? ` · ${n - 1} 星，效果 +${(n - 1) * 50}%` : ""}`)}">
      <div class="box ${n ? RAR[h.rarity] : "none"}">${n ? ic("hat_" + h.id) : ""}</div>${n ? h.name : "未获得"}${n > 1 ? `<b class="star">${"★".repeat(n - 1)}</b>` : ""}</div>`;
  };
  function colRows() {
    const s = St(), owned = HATS.filter(h => s.hats[h.id] > 0).length, vals = Game.achValues();
    return [
      { act: "openGacha", icon: "gacha", name: "扭蛋机", desc: `筹码 ${s.chips} · 抽一顶帽子要 ${CFG.gachaCost} 筹码`, text: "去抽", can: true, noPrimary: true },
      { html: `<div class="grp">帽子图鉴 ${owned} / ${HATS.length}</div><div class="hats">${HATS.map(hatCell).join("")}</div><div class="hint">声望升级、狂热时刻、成就都给筹码。助手会戴上你抽到的帽子。</div>` },
      { html: `<div class="grp">成就 · 每档 1 筹码</div>` + ACHIEVEMENTS.map(def => {
        const claimed = s.ach[def.key] || 0, target = Game.achTarget(def), v = Math.min(1, vals[def.key] / target);
        return `<div class="mini" data-tip="${esc(`${def.label(Game.achTarget(def))} · 奖励 1 筹码`)}">${ic("trophy")}<span>${def.name} · 第 ${claimed + 1} 档</span><div class="bar"><i style="width:calc((100% - 10px) * ${v.toFixed(3)})"></i></div></div>`;
      }).join("") },
    ];
  }
  const RAR_TAG = [["普通", "#9aa4ad"], ["稀有", "#6fb7ff"], ["史诗", "#c58bff"]];   // 和帽子统一叫法，别一半 R 一半「稀有」
  function crewRows() {
    const s = St(), rows = [], hiredTotal = CHARACTERS.reduce((a, c) => a + (s.staff[c.id] || 0), 0);
    rows.push({ html: `<div class="grp">帮手 · 特聘 ${hiredTotal} / ${CHARACTERS.length}（不占助手名额，各有绝活）</div>` });
    CHARACTERS.forEach(d => {
      const n = s.staff[d.id] || 0, st = Game.staffBuyable(d.id), cost = Game.staffCost(d.id);
      const locked = st.why === "locked", full = st.why === "max";
      const [tag, color] = RAR_TAG[d.rarity];
      rows.push({ act: "buyStaff", arg: d.id, icon: d.icon, name: `${d.name} <b class="rar" style="color:${color}">${tag}</b>`,
        badge: n ? "×" + n : null,
        desc: locked ? `声望 ${d.unlockRep} 级解锁 · ${d.tip}` : full ? `已满员（${d.max}）· ${d.tip}` : d.tip,
        text: locked ? "未解锁" : full ? "满员" : "¥" + fmt(cost), can: st.ok, noPrimary: true });
    });
    rows.push({ html: `<div class="hint">帮手和助手一样走位翻币，绝活自动生效；特聘角色全场限 1 名、不占助手名额。休息表演人人都有。</div>` });
    return rows;
  }
  const dockData = () => curTab === "shop" ? markPrimary(shopRows()) : curTab === "crew" ? crewRows() : curTab === "up" ? markPrimary(upRows()) : colRows();
  function updateDots() {                           // 页签红点：别的页签里有买得起的 / 抽得起的东西
    const s = St();
    $("dotShop").hidden = curTab === "shop" || !shopRows().some(r => r.can);
    $("dotCrew").hidden = curTab === "crew" || !CHARACTERS.some(d => Game.staffBuyable(d.id).ok);
    $("dotUp").hidden = curTab === "up" || !UPGRADES.some(u => Game.upBuyable(u.id).ok);
    $("dotCol").hidden = curTab === "col" || s.chips < CFG.gachaCost;
  }
  function renderDock(force) {
    const data = dockData(), sig = JSON.stringify(data);
    if (!force && sig === dockSig) return;
    dockSig = sig;
    const body = $("dockBody"), st = body.scrollTop;
    body.innerHTML = data.map(r => r.header ? `<div class="grp">${r.header}</div>` : r.html ? r.html : rowHTML(r)).join("");
    body.scrollTop = st;
  }
  function afterBuy() { sfx.buy(); renderDock(true); renderHud(); Game.save(); }
  function doAct(act, arg) {
    let ok = false;
    if (act === "buyWorker") ok = Game.buyWorker();
    else if (act === "buyCoin") ok = Game.buyCoin(+arg);
    else if (act === "buyUp") ok = Game.buyUpgrade(arg);
    else if (act === "buyHero") ok = Game.buyHero();
    else if (act === "buyStaff") ok = Game.buyStaff(arg);
    else if (act === "openGacha") { renderGacha(); openModal("mGacha"); return; }
    if (!ok) { sfx.deny(); return; }
    afterBuy();
  }
  $("dockBody").addEventListener("click", e => { const r = e.target.closest("[data-act]"); if (r) doAct(r.dataset.act, r.dataset.arg); });
  function setTab(tab) {
    curTab = tab;
    document.querySelectorAll(".pk-tab").forEach(b => b.classList.toggle("on", b.dataset.tab === tab));
    renderDock(true);
  }
  document.querySelectorAll(".pk-tab").forEach(b => b.addEventListener("click", () => setTab(b.dataset.tab)));

  /* ---------- 弹窗通用 ---------- */
  function openModal(id) { document.querySelectorAll(".modal").forEach(m => { m.hidden = m.id !== id; }); $("tip").hidden = true; }
  const closeModals = () => { document.querySelectorAll(".modal").forEach(m => { m.hidden = true; }); };
  document.querySelectorAll("[data-close]").forEach(b => b.addEventListener("click", closeModals));
  document.addEventListener("keydown", e => { if (e.key === "Escape") closeModals(); });
  // 点遮罩关闭（离线结算和确认框不给点掉）
  document.querySelectorAll(".modal").forEach(m => m.addEventListener("pointerdown", e => { if (e.target === m && m.id !== "mOffline" && m.id !== "mConfirm") closeModals(); }));
  function confirmBox(title, html, okText, cb, danger, back) {        // back：点「再想想」后回到哪个弹窗
    $("cfTitle").textContent = title;
    $("cfBody").innerHTML = `${html}<div class="btnRow" style="margin-top:18px;justify-content:center">
      <button class="pk-btn secondary" id="cfNo">再想想</button><button class="pk-btn ${danger ? "danger" : "primary"}" id="cfOk">${okText}</button></div>`;
    openModal("mConfirm");
    $("cfNo").onclick = () => { closeModals(); if (back) back(); };
    $("cfOk").onclick = () => { closeModals(); cb(); };
  }

  /* ---------- 技能树 ---------- */
  let selNode = null;
  function renderTree() {
    const c = Game.calc(), s = St();
    if (!ALL_NODES.some(n => n.id === selNode)) selNode = (ALL_NODES.find(n => Game.nodeState(n.id) === "open") || ROUTES[0].nodes[0]).id;
    const routes = ROUTES.map(r => `<div class="route pk-section"><h3>${r.name}</h3><p>${r.sub} · ${r.desc}</p>${r.nodes.map(n => {
      const st = Game.nodeState(n.id);
      return `<button class="node ${st}${n.id === selNode ? " sel" : ""}" data-node="${n.id}" data-tip="${esc(`${n.name}：${n.tip}`)}"><span class="box">${ic(n.icon)}</span>${st === "open" ? '<i class="mark"></i>' : ""}<span>${n.name}</span></button>`;
    }).join("")}</div>`).join("");
    const d = ALL_NODES.find(n => n.id === selNode), st = Game.nodeState(d.id);
    const alloc = st === "owned" ? `<button class="pk-btn secondary" disabled>已点亮</button>`
      : st === "open" ? `<button class="pk-btn primary" id="btnAlloc">点亮 · 1 点</button>`
      : `<button class="pk-btn off" disabled>${st === "needPt" ? "没有技能点" : "先点亮上一个"}</button>`;
    const hasSkill = Object.keys(s.skills).length > 0, rc = Game.respecCost(), canRespec = s.coins >= rc;
    const respec = hasSkill ? `<button class="pk-btn ${canRespec ? "ghost" : "off"}" id="btnRespec"${canRespec ? "" : " disabled"}>洗点 · ¥${fmt(rc)}</button>` : "";
    $("treeBody").innerHTML = `
      <div class="treeHead"><span class="badge">可用 ${c.skillPts} 点</span><span class="sub">声望 ${c.repLevel} 级 · 跨桌累计收入再赚 ¥${fmt(Math.max(0, c.repNext - s.allTime))} 升到 ${c.repLevel + 1} 级，又得 1 点</span></div>
      <div class="routes">${routes}</div>
      <div class="detail pk-recessed"><span class="box ${st}">${ic(d.icon)}</span><div class="info"><b>${d.name}${d.keystone ? " · 关键节点" : ""}</b><small>${d.tip}</small></div>${respec}${alloc}</div>`;
    $("treeBody").querySelectorAll("[data-node]").forEach(b => b.addEventListener("click", () => {
      const s2 = Game.nodeState(b.dataset.node);                     // 点不可点亮的节点：给原因，别让人以为没点上
      if (s2 === "needPt") toast("没有技能点：声望升级可得 1 点");
      else if (s2 === "locked") toast("先点亮上一个节点");
      selNode = b.dataset.node; renderTree();
    }));
    const ba = $("btnAlloc");
    if (ba) ba.onclick = () => { if (Game.buySkill(selNode)) { sfx.skill(); toast(`点亮「${d.name}」`); renderTree(); afterBuy(); } };
    const br = $("btnRespec");
    if (br) br.onclick = () => confirmBox("洗点", `花 ¥${fmt(rc)} 退回全部技能点，重新点。`, "洗点", () => {
      if (Game.respecSkills()) { toast("技能点已退回"); renderTree(); afterBuy(); } else sfx.deny();
    }, false, openTree);
  }
  const openTree = () => { renderTree(); openModal("mTree"); };
  $("btnTree").addEventListener("click", openTree);

  /* ---------- 扭蛋机 ---------- */
  function renderGacha(keep) {
    const s = St(), owned = HATS.filter(h => s.hats[h.id] > 0).length;
    const can1 = s.chips >= CFG.gachaCost, can10 = s.chips >= CFG.gachaCost * 9;
    $("gachaBody").innerHTML = `<div class="gacha">
      <div class="gachaL"><img class="machine" id="machine" src="ui/icons/gacha.png"><span class="badge">筹码 ${s.chips}</span>
        <div class="${keep ? keep.cls : "pullRes r0"}" id="pullRes">${keep ? keep.html : "抽一顶帽子，重复抽到升星"}</div>
        <button class="pk-btn primary" id="btnPull"${can1 ? "" : " disabled"}>抽一顶 · ${CFG.gachaCost} 筹码</button>
        <button class="pk-btn secondary" id="btnPull10"${can10 ? "" : " disabled"}>抽十顶 · ${CFG.gachaCost * 9} 筹码</button></div>
      <div class="gachaR"><div class="hatHead"><h3>帽子图鉴</h3><span>已收集 ${owned} / ${HATS.length}</span></div>
        <div class="hats">${HATS.map(hatCell).join("")}</div>
        <div class="rule">帽子带全局加成；重复抽到升星，每星效果 +50%，3 星满后再抽到退 2 筹码。连抽 ${CFG.gachaPity} 次没出稀有，下一抽必出稀有以上。</div></div></div>`;
    $("btnPull").onclick = () => pull(1);
    $("btnPull10").onclick = () => pull(10);
  }
  function pull(n) {
    const got = Game.gachaPulls(n);
    if (!got.length) { sfx.deny(); return; }
    const best = got.reduce((b, r) => r.hat.rarity > b.hat.rarity ? r : b, got[0]);
    const last = got[got.length - 1], fresh = got.filter(r => r.isNew).length;
    const keep = { cls: "pullRes r" + best.hat.rarity, html: n === 1
      ? `${last.isNew ? "新帽子！" : last.back ? "3 星满了，退 2 筹码 " : "升星！"}${RAR_NAME[last.hat.rarity]}「${last.hat.name}」${last.star ? "★".repeat(last.star) : ""}`
      : `十连：最佳 ${RAR_NAME[best.hat.rarity]}「${best.hat.name}」，新帽子 ${fresh} 顶，退筹码 ${got.reduce((a, r) => a + r.back, 0)}` };
    sfx.gacha();
    renderGacha(keep);
    const m = $("machine"); m.classList.add("spin"); setTimeout(() => m.classList.remove("spin"), 1600);
    renderDock(true); renderHud(); Game.save();
  }
  const openGacha = () => { renderGacha(); openModal("mGacha"); };
  $("btnGacha").addEventListener("click", openGacha);
  $("chips").addEventListener("click", openGacha);

  /* ---------- 设置 / 换新桌 / 存档 ---------- */
  function renderSettings() {
    const s = St();
    $("settingsBody").innerHTML = `
      <div class="setRow">${ic(muted ? "sound_off" : "sound_on")}<div class="info">音效</div><button class="sw${muted ? "" : " on"}" id="swSfx" aria-label="音效开关"></button></div>
      <div class="div"></div><div class="sect">存档</div>
      <div class="btnRow"><button class="pk-btn secondary" id="btnExport">导出</button><button class="pk-btn secondary" id="btnImport">导入</button><button class="pk-btn danger" id="btnReset">清空重来</button></div>
      <div class="div"></div><div class="sect">怎么玩</div>
      <div class="hint">点桌面 = 亲手翻币，收益 ×3，同时攒热度；热度攒满进入狂热时刻，全场硬币自动连翻、收益翻倍。<br>
      助手自己找硬币翻。硬币是工位、助手是劳动力，两边要交替买。翻出反面有几率镀层：铜币临时变成银币面值。<br>
      跨桌累计收入每上一个台阶，声望升一级、得 1 个技能点和 1 个筹码，技能树四条路线随你点。离线按挂机速度的一半结算，最多 8 小时。</div>`;
    $("swSfx").onclick = () => { muted = !muted; try { localStorage.setItem("coinGameMuted", muted ? "1" : "0"); } catch (e) { /* 忽略 */ } renderSettings(); };
    $("btnExport").onclick = exportSave;
    $("btnImport").onclick = pickImport;
    $("btnReset").onclick = () => confirmBox("清空重来", "进度、帽子、股份全部清空，从头开始。确定？", "清空", () => {
      try { localStorage.removeItem(INTRO_KEY); } catch (e) { /* 忽略 */ }     // 从头开始 → 新手引导重新出
      Game.reset(); location.reload();
    }, true, openSettings);
  }
  /* ---------- 高塔：换桌爬了几层，竖向楼层一览 ---------- */
  const goalOf = t => t <= TABLES.length ? TABLES[t - 1].goal : TABLES[TABLES.length - 1].goal * Math.pow(10, t - TABLES.length);
  const slotOf = t => t <= TABLES.length ? TABLES[t - 1].slots : TABLES[TABLES.length - 1].slots;
  function renderTower() {
    const s = St(), cur = s.tables, climbed = s.stats.prestiges;
    let html = `<div class="towerHead"><b>已爬 ${climbed} 层</b><span class="sub">第 ${cur} 张桌 · ${Game.tableSlots()} 格 · 股份 ${s.shares}（收益 +${s.shares * CFG.shareBonus * 100}%）</span></div>
    <div class="hint" style="padding:2px 6px 10px">换新桌：清空本桌的硬币、助手和升级，换股份（每份永久 +${CFG.shareBonus * 100}% 收益），新桌更大、工位更多；技能点和帽子都保留。本桌已收入 ¥${fmt(s.lifetime)}。</div>`;
    for (let t = Math.max(1, cur - 3); t <= cur + 10; t++) {
      const goal = goalOf(t), past = t < cur, now = t === cur;
      const pct = now ? 1 : Math.min(1, s.lifetime / goal);
      html += `<div class="floor${past ? " past" : now ? " now" : ""}">
        <span class="no">第${t}桌</span>
        <div class="meta">
          ${now ? "" : `<div class="bar"><i style="width:calc((100% - 10px) * ${pct.toFixed(3)})"></i><span>${past ? "已征服" : `进度 ${Math.round(pct * 100)}%`}</span></div>`}
          <small>${slotOf(t)} 格 · 门槛 ¥${fmt(goal)}</small>
        </div>
        <span class="tag ${past ? "done" : now ? "here" : "next"}">${past ? "✓" : now ? "▲" : "↑"}</span>
      </div>`;
    }
    html += `<div class="towerMore">上面还有无限更高的桌，门槛每桌 ×10</div>`;
    $("towerBody").innerHTML = html;
    const can = Game.canPrestige(), gap = Math.max(0, goalOf(cur + 1) - s.lifetime);
    $("towerFoot").innerHTML = `<button class="pk-btn ${can ? "primary" : "off"}" id="btnTowerPrestige"${can ? "" : " disabled"}>换新桌${can ? "" : ` · 还差 ¥${fmt(gap)}`}</button>`;
    $("btnTowerPrestige").onclick = () => {
      const g = Game.prestige();
      if (g) { sfx.ach(); toast(`爬上第 ${cur + 1} 张桌！股份 +${g}，所有收益永久 +${g * CFG.shareBonus * 100}%`); renderTower(); dockSig = ""; renderDock(true); renderHud(); Game.save(); }
    };
  }
  const openTower = () => { renderTower(); openModal("mTower"); };
  $("tableCard").addEventListener("click", openTower);   // 停靠栏常驻换桌卡 → 高塔（原入口在设置里，太深）

  const openSettings = () => { renderSettings(); openModal("mSettings"); };
  $("btnCfg").addEventListener("click", openSettings);
  function exportSave() {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(St())], { type: "application/json" }));
    a.download = "coin-save.json"; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  let importInput = null;
  function pickImport() {
    if (!importInput) {
      importInput = document.createElement("input");
      importInput.type = "file"; importInput.accept = ".json,application/json";
      importInput.onchange = () => {
        const f = importInput.files[0]; if (!f) return;
        f.text().then(txt => { if (Game.importSave(txt)) location.reload(); else toast("存档文件无效"); });
      };
      document.body.appendChild(importInput);
    }
    importInput.click();
  }

  /* ---------- 离线结算（钱在启动时已经入账，这里只是报个数） ---------- */
  function offlineFlow(sec, amt) {
    const adDouble = typeof CoinAds !== "undefined" && CoinAds.available("offline_double") && CoinAds.left("offline_double") > 0;
    const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60);
    const dur = `${h ? h + " 小时 " : ""}${m} 分钟`;
    const line = (icon, name, v) => `<div class="line">${ic(icon)}<span>${name}</span><b>${v}</b></div>`;
    $("offlineBody").innerHTML = `
      <div class="offHead">${ic("coin_gold")}<div><b>＋${fmt(amt)}</b><small>你不在的 ${dur}，助手们替你赚的</small></div></div>
      <div class="bar" style="width:100%;margin:10px 0 16px"><i style="width:calc((100% - 10px) * ${Math.min(1, sec / CFG.offlineCapSec).toFixed(3)})"></i><span>${dur} · 按挂机的 50% 结算</span></div>
      <div class="sect">这次怎么算的</div>
      ${line("star", "离开了", dur)}
      ${line("chip", "结算比例", `挂机的 50%，最多算 ${CFG.offlineCapSec / 3600} 小时`)}
      ${line("hand", "在线亲手翻", "收益 ×3，比离线赚得多")}`;
    // 按钮放底部固定区：手机上内容超出时中间滚，按钮永远看得见、不用翻找
    $("offlineFoot").innerHTML = `
      <button class="pk-btn secondary" id="offOk">收下</button>
      ${adDouble ? `<button class="pk-btn primary" id="offDouble">看广告 · 翻倍收下</button>` : ""}`;
    $("offOk").onclick = closeModals;
    if (adDouble) $("offDouble").onclick = () => {
      CoinAds.show("offline_double", ok => {
        if (!ok) { toast("广告没看完，下次再试"); return; }
        const extra = Game.claimOfflineDouble(sec);
        closeModals();
        if (extra > 0) toast(`广告奖励：额外 +${fmt(extra)}`);
      });
    };
    openModal("mOffline");
  }

  /* ---------- 翻币落地：飘字 / 特效 / 音效 ---------- */
  function onLand(coin, res, source) {
    const pos = Scene3D.screenOf(coin);
    if (res.crit) { float(`大奖！+${fmt(res.gain)}`, pos, "crit"); Scene3D.burst(coin, 0xffd76a, 40); sfx.crit(); }
    else if (res.win) {
      float("+" + fmt(res.gain), pos, source === "manual" ? "crit" : "");
      if (source !== "worker" || Math.random() < 0.3) Scene3D.burst(coin);
      sfx.win();
    } else if (res.gain > 0) float(`反面回本 +${fmt(res.gain)}`, pos, "bad");
    else if (source === "manual") { float("反面", pos, "bad"); sfx.lose(); }
    if (res.plated) { float("镀层！", [pos[0], pos[1] - 30], "plate"); Scene3D.burst(coin, 0xffffff, 26); sfx.plate(); }
  }

  /* ---------- 游戏事件 ---------- */
  Game.on("rep", d => { sfx.ach(); toast(`声望升到 ${d.level} 级：+${d.gained} 技能点、+${d.gained} 筹码`); });
  Game.on("chip", d => { toast(`筹码 +1 · ${d.reason}`); if (!$("mGacha").hidden) renderGacha(); });   // 开着扭蛋机时筹码变了，弹窗内容跟着刷（别让按钮状态滞后）
  Game.on("fever", () => sfx.fever());

  /* ---------- 手点 ---------- */
  $("scene").addEventListener("pointerdown", e => {
    audio(); Scene3D.tap(e.clientX, e.clientY);
  });
  $("goal").addEventListener("click", () => { if (Game.calc().skillPts > 0) openTree(); });

  /* ---------- 新手引导（首启一次） ---------- */
  const INTRO_KEY = "coinGameIntroSeen2";
  const INTRO_STEPS = [
    { t: "点桌面，亲手翻币", d: "点桌面上的硬币把它抛起来：正面赚钱，亲手翻的收益 ×3，翻币还会攒热度。手点有节奏上限，技能树「连点」能提速。" },
    { t: "雇助手，买硬币上桌", d: "攒够钱在「商店」雇助手、买硬币。助手自己找硬币翻；硬币是工位、助手是劳动力，两边要交替买。" },
    { t: "攒热度，点技能树", d: "热度攒满进「狂热时刻」，全场硬币自动连翻。累计收入每上一个台阶，声望升一级、得 1 个技能点。" },
  ];
  function showIntro() {
    try { if (localStorage.getItem(INTRO_KEY)) return; } catch (e) { /* 忽略 */ }
    let step = 0;
    const draw = () => {
      $("introTitle").textContent = INTRO_STEPS[step].t;
      $("introText").textContent = INTRO_STEPS[step].d;
      $("introBtn").textContent = step < INTRO_STEPS.length - 1 ? "下一步" : "开始赚钱";
      document.querySelectorAll("#intro .steps i").forEach((i, k) => i.classList.toggle("on", k === step));
    };
    draw();
    $("intro").hidden = false;
    $("introBtn").onclick = () => {
      step++;
      if (step < INTRO_STEPS.length) draw();
      else { try { localStorage.setItem(INTRO_KEY, "1"); } catch (e) { /* 忽略 */ } $("intro").hidden = true; }
    };
  }

  /* ---------- 测试面板（?debug=1） ---------- */
  let dbg = false;
  try { dbg = location.search.indexOf("debug") >= 0 || localStorage.getItem("coinGameDebug") === "1"; } catch (e) { /* 忽略 */ }
  $("debug").hidden = !dbg;
  $("debug").addEventListener("click", e => {
    const d = e.target.dataset.d; if (!d) return;
    if (d === "c1") Game.debug.coins(1e3); else if (d === "c4") Game.debug.coins(1e4); else if (d === "c8") Game.debug.coins(1e8);
    else if (d === "rep") Game.debug.rep(CFG.repBase * Math.pow(CFG.repGrowth, Game.calc().repLevel + 4));
    else if (d === "chip") Game.debug.chips(10);
    else if (d === "off") { Game.debug.warp(7200); location.reload(); return; }
    else if (d === "reset") { if (confirm("清空存档？")) { Game.reset(); location.reload(); } return; }
    renderHud(); renderDock(true); if (!$("mGacha").hidden) renderGacha(); Game.save();
  });

  /* ---------- 启动与循环 ---------- */
  const boot = Game.load();
  Scene3D.init($("scene"), {
    resolve: (st, source, depth) => Game.resolveFlip(st, source, depth),
    land: (coin, res, source) => onLand(coin, res, source),
    heroSmash: n => { sfx.thunder(); if (n > 0) { const c = Scene3D.randomCoin(); if (c) float(`雷霆砸地 ×${n}`, Scene3D.screenOf(c), "hero"); } },
  }, phone());
  renderHud(); renderDock(true); updateDots();
  if (boot.migrated) toast(`旧版存档已折算：启动资金 ¥${fmt(boot.gift)}，声望照算`);
  const offAmt = Game.grantOffline(boot.offlineSec || 0);         // 离线收益先入账，再弹结算单
  if (offAmt > 0) offlineFlow(boot.offlineSec, offAmt); else showIntro();
  /* ---------- 激励视频：收益 buff 按钮（只在 TapTap 环境显示，本地 ?adtest=1 可联调） ---------- */
  const btnBuff = $("btnAdBuff");
  function renderAdBuff() {
    if (typeof CoinAds === "undefined" || !CoinAds.available("income_buff")) { btnBuff.hidden = true; return; }
    const left = Game.adBuffLeft();
    if (left > 0) {
      btnBuff.hidden = false;
      const h = Math.floor(left / 3600000), m = Math.floor(left % 3600000 / 60000);
      btnBuff.textContent = `收益×${CFG.adBuffMult} ${h ? h + "时" : m + "分"}`;
      btnBuff.disabled = true;
    } else if (CoinAds.left("income_buff") > 0) {
      btnBuff.hidden = false; btnBuff.disabled = false;
      btnBuff.textContent = `看广告 收益×${CFG.adBuffMult}（${CFG.adBuffHours}小时）`;
    } else { btnBuff.hidden = true; }
  }
  btnBuff.onclick = () => CoinAds.show("income_buff", ok => {
    if (!ok) { toast("广告没看完，下次再试"); renderAdBuff(); return; }
    Game.activateAdBuff();
    toast(`收益 ×${CFG.adBuffMult} 已生效 ${CFG.adBuffHours} 小时`);
    renderAdBuff();
  });
  renderAdBuff();
  setInterval(renderAdBuff, 5000);

  // 能真锁横屏就锁（TapTap/浏览器全屏容器里有的支持）；不支持就靠 CSS 转屏兜底，两者不冲突
  try { if (screen.orientation && screen.orientation.lock) screen.orientation.lock("landscape").catch(() => {}); } catch (e) { /* 忽略 */ }

  window.__coin = { Game, Scene3D, renderDock, renderHud, renderTableCard, renderTree, renderGacha, openModal, closeModals, setTab, float, toast, sfx, renderAdBuff, openTower, renderTower };   // 自测用

  let lastVisible = Date.now();
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { lastVisible = Date.now(); Game.save(); return; }
    const amt = Game.catchUp((Date.now() - lastVisible) / 1000);
    if (amt) toast(`你离开了一会儿，助手们赚了 ¥${fmt(amt)}`);
  });
  setInterval(renderHud, 200);
  setInterval(() => {
    renderDock(false); updateDots();
    const got = Game.checkAchievements();
    if (got.length) { sfx.ach(); got.forEach(a => toast(`成就「${a.def.name}」达成：+1 筹码`)); renderDock(true); }
  }, 700);
  setInterval(() => { St().stats.playSec++; Game.save(); }, 5000);
  addEventListener("beforeunload", () => Game.save());
})();
