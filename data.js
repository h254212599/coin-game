// data.js — v4「硬币翻转」全部数值配置（纯数据，game.js 直接读）
/* global fmt */
const CFG = {
  visCapDesktop: 16,          // 可视助手上限（桌面端）
  visCapMobile: 10,           // 可视助手上限（手机端）
  cheerPerExtra: 0.04,        // 超出可视上限的每个助手：全员手速 +4%
  workerCost: 15, workerGrowth: 1.18,
  baseWalkSpeed: 2.4,         // 助手步速（场景单位/秒）
  baseFlipMs: 1000,           // 翻币动作时长（抛一趟看清整个过程）
  baseCooldownMs: 1200,       // 硬币翻后冷却（手动点击不受冷却限制）
  baseHandMs: 680,            // 亲手翻的动作时长（自带节奏，不受「冷却」升级影响，轻挑节点缩短）
  baseTapPerSec: 1,           // 手点每秒基础判定次数（连点节点 +2、连击升级每级 +1）
  baseWin: 0.5, winCap: 0.70, winCapHigh: 0.80, manualWinBonus: 0.1,
  manualMult: 3,              // 亲手翻的收益倍率
  basePity: 4,                // 连空 N 次必出正面
  heatMax: 20,                // 热度上限（攒满进狂热）
  workerHeat: 0.2,            // 助手/雷神每翻一枚攒的热度（手点是 1）
  feverRestMs: 20000,         // 狂热刚结束的 20 秒内热度只进一半，别让大后期狂热常驻
  feverSec: 8, feverSpeed: 2, feverMult: 2, feverAutoFlipMs: 480,
  feverAutoPerCoin: 1.9,      // 狂热时每枚硬币每秒自动翻的次数（实测 1.9~2.0）
  feverChipGapMs: 45e3,       // 两次狂热给筹码的最短间隔
  critMult: 10, critMultJackpot: 25,
  plateFlips: 5,              // 镀层持续翻币次数
  repBase: 500, repGrowth: 5, // 声望等级门槛：500 × 5^(级-1)，每级 +1 技能点
  prestigeShares: 10,         // 股份 = 10 × sqrt(本桌收入 / 当桌门槛)
  shareBonus: 0.05,           // 每份股份永久 +5% 收益
  respecMinCost: 500, respecMinutes: 20,   // 洗点花费 = max(500, 20 分钟收入)
  gachaCost: 3,               // 抽一次帽子要的筹码
  gachaPity: 8,               // 连抽 8 次没出稀有以上，下一次必出
  offlineCapSec: 8 * 3600, offlineRate: 0.5, offlineMinSec: 60,
  adBuffMult: 2, adBuffHours: 4,             // 激励视频：全局收益 buff 倍数 / 时长
  // 吞吐估算参数：浏览器里用无渲染快进标定（test/scene_probe.js）。助手每翻一枚 = 走 walkT + 翻 flip + 歇 restSec；
  // 走路时间一小段不随手速变（选目标时差不多的几枚里随机挑，手速越快挑得越远）。劳动力 × 工位取软最小值，整体再乘一个 0.95 的偏差
  walkFixedSec: 0.148, walkScaledSec: 0.04, restSec: 0.1, softMinK: 6, estimateBias: 0.95,
  // 休息机制：助手每翻 restEveryFlips 枚就停下来表演 restWorkerSec 秒「左看右看」，期间不干活；
  // 每枚币摊 workerRestSec/restEveryFlips 的休息时间，吞吐估算和实测锚点都含这一段
  restEveryFlips: 20, workerRestSec: 8,
};

// 换新桌阶梯：第 1 张是老圆桌；往后每张都是更大的方桌、更多格子，goal 是这张桌换下去的门槛（第 4 张后格数封顶、门槛继续 ×10）
const TABLES = [
  { slots: 12, shape: 'round',  goal: 5e6 },
  { slots: 16, shape: 'square', cols: 4, gap: 2.2, goal: 5e7 },
  { slots: 20, shape: 'square', cols: 5, gap: 2.1, goal: 5e8 },
  { slots: 24, shape: 'square', cols: 6, gap: 2.0, goal: 5e9 },
];

// 硬币档位 —— 桌上的工位；买一枚放一格，面值越高每翻一次赚越多；高阶币靠技能树「铸币厂」解锁
const TIERS = [
  { id: 'copper', name: '铜币',   face: 1,     cost: 10,    growth: 1.30, skill: null,
    color: 0xC97A36, hi: '#F3BE86', lo: '#C97A36', rim: '#6B3A12', icon: 'coin_copper', tip: '最基础的硬币，每次正面给 1 元' },
  { id: 'silver', name: '银币',   face: 25,    cost: 600,   growth: 1.60, skill: 'mint_silver',
    color: 0xC3CCD8, hi: '#FFFFFF', lo: '#C3CCD8', rim: '#5E6B7C', icon: 'coin_silver', tip: '每次正面给 25 元，翻反面有几率镀金' },
  { id: 'gold',   name: '金币',   face: 1000,  cost: 25000, growth: 1.75, skill: 'mint_gold',
    color: 0xE8B62E, hi: '#FFF1B3', lo: '#E8B62E', rim: '#8A5A08', icon: 'coin_gold', tip: '每次正面给 1,000 元' },
  { id: 'plat',   name: '白金币', face: 50000, cost: 1.2e6, growth: 1.90, skill: 'mint_plat',
    color: 0xE6F4F7, hi: '#FFFFFF', lo: '#D6E9EE', rim: '#6E8A93', icon: 'coin_plat', tip: '每次正面给 50,000 元，白金铸成' },
];

// 升级 —— 四组，每项有等级上限；带 skill 的要技能树先解锁
const UPGROUPS = ['金手掌 · 手动', '助手团 · 挂机', '铸币厂 · 硬币', '赌徒 · 运气'];
const UPGRADES = [
  { id: 'steady',    group: 0, icon: 'hand',      cost: 40,   growth: 1.60, max: 20, name: '稳手',     tip: '亲手翻币收益 +25%/级' },
  { id: 'heatup',    group: 0, icon: 'flame',     cost: 150,  growth: 1.70, max: 10, name: '热情',     tip: '攒的热度 +10%/级' },
  { id: 'tapup',     group: 0, icon: 'hand',      cost: 600,  growth: 1.65, max: 3,  name: '连击',     tip: '手点上限 +1 次/秒' },
  { id: 'feverlong', group: 0, icon: 'star',      cost: 800,  growth: 1.80, max: 12, name: '狂热时长', tip: '狂热时刻 +0.5 秒/级' },
  { id: 'speed',     group: 1, icon: 'boot',      cost: 60,   growth: 1.50, max: 15, name: '手速',     tip: '助手走路翻币快 6%/级' },
  { id: 'skill',     group: 1, icon: 'book',      cost: 120,  growth: 1.55, max: 25, name: '熟练',     tip: '所有收益 +12%/级' },
  { id: 'diligence', group: 1, icon: 'worker',    cost: 500,  growth: 1.60, max: 5,  name: '勤快',     tip: '助手休息时长 -10%/级' },
  { id: 'polish',    group: 2, icon: 'sparkle',   cost: 100,  growth: 1.50, max: 25, name: '抛光',     tip: '硬币面值 +10%/级' },
  { id: 'cool',      group: 2, icon: 'snow',      cost: 300,  growth: 1.60, max: 12, name: '冷却',     tip: '硬币冷却 -6%/级' },
  { id: 'luck',      group: 2, icon: 'clover',    cost: 250,  growth: 1.50, max: 40, name: '幸运',     tip: '正面概率 +0.5%/级' },
  { id: 'refund',    group: 3, icon: 'refund',    cost: 500,  growth: 1.60, max: 15, name: '反面回本', tip: '反面拿回 3% 面值/级', skill: 'refund' },
  { id: 'chain',     group: 3, icon: 'chain',     cost: 1500, growth: 1.60, max: 15, name: '连翻',     tip: '正面后再翻一次 +1%/级', skill: 'chain' },
  { id: 'luckyday',  group: 3, icon: 'jackpot',   cost: 4000, growth: 1.60, max: 15, name: '幸运日',   tip: '×10 大奖概率 +0.2%/级', skill: 'luckyday' },
];

// 技能树 —— 四条路线，每条 5 个节点，只能顺着点；点数来自声望等级
const ROUTES = [
  { id: 'hand', name: '金手掌', sub: '手动', desc: '强化你自己点的每一下', nodes: [
    { id: 'tapfreq',    name: '连点',     icon: 'hand',       tip: '手点上限 +2 次/秒（基础 1 次/秒）' },
    { id: 'fan',        name: '扇风',     icon: 'fan',        tip: '点一下，周围的硬币跟着一起翻' },
    { id: 'fan_radius', name: '大扇面',   icon: 'fan',        tip: '扇风范围 +50%' },
    { id: 'heat_2x',    name: '火上浇油', icon: 'flame',      tip: '每次攒的热度翻倍' },
    { id: 'flick',      name: '轻挑',     icon: 'sparkle',    tip: '亲手翻的动作快 30%，抛得高看得清' },
    { id: 'fever_long', name: '高烧',     icon: 'star',       tip: '狂热时刻 +4 秒' },
    { id: 'fever_rain', name: '满堂彩',   icon: 'jackpot',    tip: '狂热期间硬币必定出正面', keystone: true } ] },
  { id: 'crew', name: '助手团', sub: '挂机', desc: '让小人更多更快', nodes: [
    { id: 'more_workers', name: '广招',     icon: 'trio',       tip: '助手可视上限 +4，雇人便宜 15%' },
    { id: 'fast_walk',    name: '小跑',     icon: 'boot',       tip: '助手走路快 40%' },
    { id: 'tireless',     name: '不知疲倦', icon: 'worker',     tip: '助手休息时长 -30%' },
    { id: 'hero_call',    name: '召唤雷神', icon: 'hammer',     tip: '商店解锁英雄雷神：砸地翻一片', keystone: true },
    { id: 'team_up',      name: '搭档',     icon: 'worker',     tip: '每 10 名助手，所有收益 +15%' },
    { id: 'chain',        name: '连翻',     icon: 'chain',      tip: '解锁升级「连翻」：正面后立刻再翻' } ] },
  { id: 'mint', name: '铸币厂', sub: '硬币', desc: '铜变银，银变金', nodes: [
    { id: 'mint_silver', name: '铸银',   icon: 'coin_silver', tip: '商店解锁银币，每次正面 ¥25', keystone: true },
    { id: 'plate',       name: '镀银',   icon: 'arrow',       tip: '铜币翻出反面时，12% 几率临时镀成银币' },
    { id: 'mint_gold',   name: '铸金',   icon: 'coin_gold',   tip: '商店解锁金币，每次正面 ¥1,000', keystone: true },
    { id: 'gild',        name: '鎏金',   icon: 'arrow',       tip: '银币翻出反面时，8% 几率临时镀成金币' },
    { id: 'mint_plat',   name: '铸白金', icon: 'coin_plat',   tip: '商店解锁白金币，每次正面 ¥50,000', keystone: true } ] },
  { id: 'gambler', name: '赌徒', sub: '运气', desc: '反面不亏，正面更狠', nodes: [
    { id: 'refund',     name: '反面回本', icon: 'refund', tip: '解锁升级「反面回本」：反面先拿回 10%' },
    { id: 'pity',       name: '稳赚',     icon: 'shield', tip: '连空 3 次必出正面（原本 4 次）' },
    { id: 'luckyday',   name: '幸运日',   icon: 'clover', tip: '解锁升级「幸运日」：小概率出 ×10 大奖' },
    { id: 'high_roller', name: '大胆',    icon: 'dice',  tip: '正面概率上限 70% → 80%' },
    { id: 'jackpot',    name: '头奖',     icon: 'jackpot', tip: '大奖倍率 ×10 → ×25', keystone: true } ] },
];
const ALL_NODES = ROUTES.reduce((a, r) => a.concat(r.nodes.map((n, i) => Object.assign({ route: r.id, order: i }, n))), []);

// 帮手角色 —— 走位翻币的工人，各有绝活；普通角色占助手名额池，特聘角色（稀有/史诗）全场限 1 名、不占池
const CHARACTERS = [
  { id: 'dealer',   name: '发牌员', rarity: 0, max: 8, cost: 3000,  growth: 1.6, unlockRep: 3,  icon: 'hand',
    look: { top: 0x23262b, pants: 0x3a3f45, hat: 'cap' }, prop: 'cards',
    tip: '快手：全员翻币节奏 +4%/名' },
  { id: 'chipper',  name: '筹码客', rarity: 0, max: 8, cost: 8000,  growth: 1.6, unlockRep: 5,  icon: 'chip',
    look: { top: 0x2e6fa8, pants: 0x2b2f36 }, prop: 'chips',
    tip: '压舱：所有收益 +5%/名' },
  { id: 'conjuror', name: '戏法师', rarity: 1, max: 1, cost: 8e4,   unlockRep: 7,  icon: 'sparkle', model: 'conjuror',
    tip: '凭空变币：每次翻币，桌上随机另一枚也跟着翻一次' },
  { id: 'keeper',   name: '掌柜',   rarity: 1, max: 1, cost: 2.5e5, unlockRep: 9,  icon: 'book', model: 'keeper',
    tip: '盘账：每 6 秒算盘一拍，翻起身边一小片硬币' },
  { id: 'diceking', name: '骰王',   rarity: 2, max: 1, cost: 1.2e6, unlockRep: 12, icon: 'dice',
    look: { top: 0xa03030, pants: 0xe8e4da, hat: 'tophat' }, prop: 'dice',
    tip: '骰运：每 10 秒掷骰，骰到几翻多大一片（半径 1~2.5 随缘）' },
];
const RARITY = [
  { name: '普通', color: '#C8CDD4' },
  { name: '稀有', color: '#6FB7FF' },
  { name: '史诗', color: '#C58BFF' },
];
// 扭蛋机帽子 —— stat 是全局加成；重复抽到升星（每星 +50% 效果），3 星满后再抽到退 2 筹码
const HATS = [
  { id: 'straw',  name: '草帽',   rarity: 0, w: 20, stat: { walk: 0.04 },   tip: '助手走路 +4%' },
  { id: 'cap',    name: '棒球帽', rarity: 0, w: 20, stat: { manual: 0.05 }, tip: '亲手翻币收益 +5%' },
  { id: 'beret',  name: '贝雷帽', rarity: 0, w: 20, stat: { heat: 0.06 },   tip: '热度获取 +6%' },
  { id: 'wizard', name: '巫师帽', rarity: 1, w: 12, stat: { win: 0.01 },    tip: '正面概率 +1%' },
  { id: 'tophat', name: '礼帽',   rarity: 1, w: 12, stat: { value: 0.06 },  tip: '所有收益 +6%' },
  { id: 'helmet', name: '头盔',   rarity: 1, w: 6,  stat: { refund: 0.03 }, tip: '反面回本 +3%' },
  { id: 'crown',  name: '皇冠',   rarity: 2, w: 5,  stat: { crit: 0.005 },  tip: '大奖概率 +0.5%' },
  { id: 'halo',   name: '光环',   rarity: 2, w: 5,  stat: { fever: 1 },     tip: '狂热时刻 +1 秒' },
];

// 成就 —— 无限梯度，每达成一档 +1 筹码
const ACHIEVEMENTS = [
  { key: 'flips',   name: '翻币大师', base: 100,  mult: 10, label: v => fmt(v) + ' 次翻币' },
  { key: 'earned',  name: '财源滚滚', base: 1000, mult: 10, label: v => '累计收入 ' + fmt(v) },
  { key: 'hired',   name: '大雇主',   base: 5,    mult: 2,  label: v => '累计雇 ' + v + ' 名助手' },
  { key: 'fevers',  name: '狂热分子', base: 1,    mult: 3,  label: v => v + ' 次狂热时刻' },
  { key: 'crits',   name: '幸运星',   base: 1,    mult: 5,  label: v => v + ' 次大奖' },
];
