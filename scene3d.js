// scene3d.js — Three.js 3D 场景：赌桌（圆桌/方桌阶梯）+ 工位 + 硬币 + 助手群体（lee，可戴帽子）+ 雷神 + 特效
// 约定：场景只负责「演」，数值一律回调 ui.js 传入的 handlers 当场结算，见多少赚多少
/* global THREE, CFG, TABLES, TIERS, CHARACTERS, Game, LEE_ASSETS, STAFF_ASSETS */
const Scene3D = (() => {
  let renderer, scene, camera, container;
  const raycaster = new THREE.Raycaster();
  let handlers = {};
  const LEE_H = 1.9, HERO_H = 2.3;                 // 包围盒高度（远景大桌上工人要看得清，比硬币直径明显高）
  const MARK_EMPTY = 0.11, MARK_USED = 0.42;         // 工位圈：空着的暗、有硬币的亮
  const R = 0.58, THICK = 0.13, REST_Y = THICK / 2, FLIP_DIST = 0.72, DROP_H = 1.3, TAU = Math.PI * 2;
  // 场景自己走的游戏时钟（毫秒），每帧按 dt 累加：冷却、动画、休息全用它，帧率掉下来时整盘一起变慢，不会错位
  let clock = 0;
  const now = () => clock;
  const realNow = () => performance.now();
  let C = null;                                            // 本帧缓存的游戏属性
  let mobile = false;
  let coinGeo = null, tierMats = [], slotMarks = [], hatsGeo = {};
  let slots = [];                                          // 当前桌的工位：每格一个场景硬币或空
  let slotPos = [], slotExt = { hw: 5.15, hd: 5.15 };      // 工位坐标与桌面包围（含围边），换桌重建时重算
  let tableGrp = null, curTableNo = 0;                     // 桌子整体（呢绒/围边/黄铜），换桌时整组重建
  let workers = [], hero = null;
  let bursts = [], fx = [], ripples = [], shakeT = 0, lastNow = 0;
  let feverLight = null, feverOn = false;
  let manualStamps = [];                                   // 手点限频
  let leeModel = null, leeIdleClip = null, leeWalkClip = null, leeTossClip = null, leeLookClip = null;
  let staffModels = {};                                    // 特聘角色模型：{ conjuror/keeper: { model, idle, run, flip } }
  let lsModel = null, lsIdleClip = null, lsRunClip = null, lsSmashClip = null;
  let hatYaw = 0;                                          // 帽子朝向校正（浏览器目检后调）

  // 工位排布：圆桌 = 中心 1 + 内圈 5（半径 1.9）+ 外圈 6（半径 3.35）；方桌 = cols × rows 网格
  function layoutSlots(def) {
    const pos = [];
    if (def.shape === 'round') {
      pos.push({ x: 0, z: 0 });
      for (let i = 0; i < 5; i++) { const t = -Math.PI / 2 + i * TAU / 5; pos.push({ x: Math.cos(t) * 1.9, z: Math.sin(t) * 1.9 }); }
      for (let i = 0; i < 6; i++) { const t = -Math.PI / 2 + Math.PI / 6 + i * TAU / 6; pos.push({ x: Math.cos(t) * 3.35, z: Math.sin(t) * 3.35 }); }
      slotExt = { hw: 5.15, hd: 5.15 };                    // 半径 4.6 + 硬币 + 围边
    } else {
      const cols = def.cols, rows = Math.ceil(def.slots / cols), gap = def.gap;
      const ox = (cols - 1) / 2 * gap, oz = (rows - 1) / 2 * gap;
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols && pos.length < def.slots; c++)
        pos.push({ x: c * gap - ox, z: r * gap - oz });
      slotExt = { hw: ox + gap / 2 + 1.0, hd: oz + gap / 2 + 1.0 };   // 硬币半径 + 木围边余量
    }
    return pos;
  }
  const SCALE_BY_TIER = [1, 1.06, 1.12, 1.17];

  /* ---------- 硬币贴图 ---------- */
  function faceTexture(text, t) {
    const c = document.createElement("canvas"); c.width = c.height = 256;
    const g = c.getContext("2d");
    const grad = g.createRadialGradient(96, 84, 20, 128, 128, 190);
    grad.addColorStop(0, t.hi); grad.addColorStop(1, t.lo);
    g.fillStyle = grad; g.beginPath(); g.arc(128, 128, 128, 0, 7); g.fill();
    g.strokeStyle = t.rim; g.lineWidth = 6;
    g.beginPath(); g.arc(128, 128, 104, 0, 7); g.stroke();
    g.setLineDash([5, 7]); g.lineWidth = 4; g.beginPath(); g.arc(128, 128, 118, 0, 7); g.stroke(); g.setLineDash([]);
    g.fillStyle = t.rim; g.textAlign = "center"; g.textBaseline = "middle";
    g.font = "900 118px 'Microsoft YaHei', sans-serif"; g.fillText(text, 128, 136);
    g.fillStyle = "rgba(255,255,255,.28)"; g.font = "900 116px 'Microsoft YaHei', sans-serif"; g.fillText(text, 125, 130);
    const tex = new THREE.CanvasTexture(c); tex.encoding = THREE.sRGBEncoding;
    return tex;
  }
  function b64ToBuf(b64) {
    const bin = atob(b64), u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return u.buffer;
  }

  /* ---------- lee（助手）与雷神加载：FBX 内嵌 base64，file:// 可用 ---------- */
  function loadLee() {
    const manager = new THREE.LoadingManager();
    manager.setURLModifier(url => { const key = url.split("/").pop().toLowerCase().split("?")[0]; return LEE_ASSETS.tex[key] || white1x1URL(); });   // BoxMan 纯色件，未知贴图一律白图兜底（file:// 下真加载会撞 CORS）
    const loader = new THREE.FBXLoader(manager);
    const idleObj = loader.parse(b64ToBuf(LEE_ASSETS.idleB64), "");
    leeIdleClip = idleObj.animations[0];
    leeWalkClip = loader.parse(b64ToBuf(LEE_ASSETS.walkB64), "").animations[0];
    leeTossClip = loader.parse(b64ToBuf(LEE_ASSETS.taiqiB64), "").animations[0];
    leeLookClip = loader.parse(b64ToBuf(LEE_ASSETS.lookB64), "").animations[0];   // 休息表演：左看右看
    leeModel = idleObj;
    const box = new THREE.Box3().setFromObject(leeModel);
    const size = box.getSize(new THREE.Vector3());
    leeModel.scale.setScalar(LEE_H / size.y);              // 可见身高约 1.05，和硬币直径差不多
    box.setFromObject(leeModel);
    const c = box.getCenter(new THREE.Vector3());
    leeModel.position.x -= c.x; leeModel.position.z -= c.z; leeModel.position.y -= box.min.y;
    toLambert(leeModel);
    leeModel.traverse(o => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; } });
  }
  function white1x1URL() {
    const c = document.createElement("canvas"); c.width = c.height = 1;
    const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, 1, 1);
    return c.toDataURL();
  }
  function loadLeishi() {
    // 雷神改用 BoxMan 素体放大版（原创形象；原雷狮模型已移除，不再引用 LEISHI_ASSETS）
    const manager = new THREE.LoadingManager();
    manager.setURLModifier(url => { const key = url.split("/").pop().toLowerCase().split("?")[0]; return LEE_ASSETS.tex[key] || white1x1URL(); });
    const loader = new THREE.FBXLoader(manager);
    const idleObj = loader.parse(b64ToBuf(LEE_ASSETS.idleB64), "");
    lsIdleClip = idleObj.animations[0];
    lsRunClip = loader.parse(b64ToBuf(LEE_ASSETS.walkB64), "").animations[0];
    lsSmashClip = loader.parse(b64ToBuf(LEE_ASSETS.taiqiB64), "").animations[0];
    lsModel = idleObj;
    const box = new THREE.Box3().setFromObject(lsModel);
    const size = box.getSize(new THREE.Vector3());
    lsModel.scale.setScalar(HERO_H / size.y);              // 雷神比助手高一头
    box.setFromObject(lsModel);
    const c = box.getCenter(new THREE.Vector3());
    lsModel.position.x -= c.x; lsModel.position.z -= c.z; lsModel.position.y -= box.min.y;
    lsModel.traverse(o => {
      if (!o.isMesh) return;
      o.castShadow = true; o.frustumCulled = false;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      mats.forEach(m => { m.map = null; if (m.color) m.color.set(0x7a6fd4); });   // 通体紫袍，和普通助手区分
    });
  }

  /* ---------- 帽子：纯几何体，挂在头骨上（局部 Y 朝上、Z 朝前） ---------- */
  function hatMesh(id) {
    if (hatsGeo[id]) return hatsGeo[id].clone();
    const g = new THREE.Group();
    const M = (c, o) => new THREE.MeshStandardMaterial(Object.assign({ color: c, roughness: 0.75, metalness: 0.05 }, o || {}));
    const GOLD = { metalness: 0.7, roughness: 0.3 };
    const add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x || 0, y || 0, z || 0); m.castShadow = true; g.add(m); return m; };
    switch (id) {
      case "straw": add(new THREE.CylinderGeometry(1.5, 1.5, 0.12, 24), M(0xF2D57A)); add(new THREE.CylinderGeometry(0.82, 0.95, 0.62, 24), M(0xF9E7A6), 0, 0.36); add(new THREE.CylinderGeometry(0.97, 0.97, 0.16, 24), M(0xC8403A), 0, 0.18); break;
      case "cap": add(new THREE.SphereGeometry(1.02, 24, 12, 0, TAU, 0, Math.PI / 2), M(0xC8403A)); add(new THREE.BoxGeometry(1.3, 0.08, 1.0), M(0x8F2320), 0, 0.04, 1.25); add(new THREE.SphereGeometry(0.16, 10, 8), M(0xFFD84D), 0, 1.02); break;
      case "beret": { const m = add(new THREE.SphereGeometry(1.1, 20, 10), M(0x2E9E78), -0.15, 0.22); m.scale.set(1.15, 0.5, 1.1); add(new THREE.CylinderGeometry(0.08, 0.08, 0.3, 8), M(0x1F7A5A), -0.2, 0.62); break; }
      case "wizard": add(new THREE.CylinderGeometry(1.5, 1.5, 0.1, 24), M(0x6B4BC4)); add(new THREE.ConeGeometry(0.95, 2.3, 24), M(0x8B6CF0), 0.12, 1.15); add(new THREE.CylinderGeometry(0.97, 1.0, 0.2, 24), M(0xFFD84D), 0, 0.2); break;
      case "tophat": add(new THREE.CylinderGeometry(1.5, 1.5, 0.1, 24), M(0x2B2B33)); add(new THREE.CylinderGeometry(0.92, 0.92, 1.6, 24), M(0x3A3A44), 0, 0.85); add(new THREE.CylinderGeometry(0.95, 0.95, 0.3, 24), M(0xC8403A), 0, 0.3); break;
      case "helmet": add(new THREE.SphereGeometry(1.06, 20, 10, 0, TAU, 0, Math.PI / 2), M(0x9AA6B5, { metalness: 0.6, roughness: 0.4 })); add(new THREE.BoxGeometry(0.16, 0.3, 1.3), M(0xC8403A), 0, 1.05); break;
      case "crown": add(new THREE.CylinderGeometry(0.98, 0.92, 0.6, 16), M(0xF2C14E, GOLD)); for (let i = 0; i < 6; i++) { const t = i / 6 * TAU; add(new THREE.ConeGeometry(0.16, 0.42, 6), M(0xF2C14E, GOLD), Math.cos(t) * 0.9, 0.5, Math.sin(t) * 0.9); } break;
      // 光环的浮动件靠名字找（clone 会把 userData 做 JSON 拷贝，存网格引用会失效）
      case "halo": { const m = add(new THREE.TorusGeometry(1.1, 0.09, 8, 32), new THREE.MeshBasicMaterial({ color: 0xFFE07A }), 0, 0.9); m.rotation.x = Math.PI / 2; m.name = "haloFloat"; break; }
      default: return null;
    }
    hatsGeo[id] = g;
    return g.clone();
  }
  function findHeadBone(root) {
    let best = null;
    const scan = b => { if (/head/i.test(b.name) && !/nub|top/i.test(b.name) && (!best || b.name.length < best.name.length)) best = b; };
    root.traverse(o => { if (o.isSkinnedMesh && o.skeleton) o.skeleton.bones.forEach(scan); });   // 老模型：骨架里带全套骨骼
    if (!best) root.traverse(o => { if (o.isBone) scan(o); });                                     // BoxMan：外壳骨架不全，退回场景图找
    return best;
  }
  function setHat(w, id) {
    if (w.hat) { w.head.remove(w.hat); w.hat = null; }
    w.hatId = id; w.hatMesh = null; w.hatFloat = null;
    if (!id || !w.head) return;
    // 帽子挂在头骨下面，骨骼自带缩放，尺寸和位置都要除掉它。实测头顶离头骨起点约 36 个骨骼单位，帽檐压在 24
    const s = leeModel.scale.x, bs = w.head.getWorldScale(_sv3).x || s;
    const h = new THREE.Group();
    const mesh = hatMesh(id); if (!mesh) return;
    h.add(mesh);
    h.scale.setScalar(10 * s / bs);                       // 帽檐半径 1.5 → 约头宽的 1.5 倍
    h.position.set((id === "halo" ? 30 : 24) * s / bs, 0, 0);   // Biped 骨骼 X 轴沿骨骼方向 = 头顶
    // 头骨的三根轴：X 朝上、Y 朝脸的正前、Z 朝侧面。帽子自己的 Y（帽顶）对到骨骼 X，Z（帽檐朝向）对到骨骼 Y
    h.quaternion.setFromRotationMatrix(_m4.makeBasis(_a.set(0, 0, 1), _a2.set(1, 0, 0), _a3.set(0, 1, 0)));
    h.rotateY(hatYaw);
    w.head.add(h);
    w.hat = h;
    w.hatMesh = mesh;
    w.hatFloat = mesh.getObjectByName("haloFloat") || null;
  }

  // 工人材质：FBX 的 Phong/Standard 在本机 webview 的光照 shader 下会整批隐身（Basic 正常渲染，反复对照可复现）。
  // 关键坑：必须返回「单个材质」——FBX geometry 自带 groups（materialIndex 分组），材质数组会让越界分组整块不渲染；
  // 单材质让 three 用同一材质画全部分组。Basic 纯色块 = 参考游戏的像素风路数；颜色预乘 0.85 适配呢绒桌。
  function toLambert(root) {
    root.traverse(o => {
      if (!o.isMesh) return;
      const ms = Array.isArray(o.material) ? o.material : [o.material];
      const c = (ms[0] && ms[0].color ? ms[0].color.clone() : new THREE.Color(0xffffff)).multiplyScalar(0.85);
      const l = new THREE.MeshBasicMaterial({ color: c });
      l.name = (ms[0] && ms[0].name) || "";
      o.material = l;
    });
  }

  /* ---------- 帮手角色模型（动作出售项目的 Q 版方块人，同 Biped 体系） ---------- */
  function loadStaff() {
    if (!window.STAFF_ASSETS) return;
    const manager = new THREE.LoadingManager();
    manager.setURLModifier(url => white1x1URL());          // 角色贴图全部纯色/自带，引用一律白图兜底
    const loader = new THREE.FBXLoader(manager);
    for (const key of Object.keys(STAFF_ASSETS)) {
      try {
        const idleObj = loader.parse(b64ToBuf(STAFF_ASSETS[key].idleB64), "");
        const model = idleObj;
        const box = new THREE.Box3().setFromObject(model);
        const size = box.getSize(new THREE.Vector3());
        model.scale.setScalar(LEE_H / size.y);
        box.setFromObject(model);
        const c = box.getCenter(new THREE.Vector3());
        model.position.x -= c.x; model.position.z -= c.z; model.position.y -= box.min.y;
        toLambert(model);
        model.traverse(o => {
          if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; }
          // 这批 FBX 的蒙皮壳骨架不完整（只绑 1 根骨骼），克隆后蒙皮矩阵会炸成白色大块——box 分件才是本体，壳直接隐藏
          if (o.isSkinnedMesh) o.visible = false;
        });
        staffModels[key] = { model,
          idle: idleObj.animations[0],
          run: loader.parse(b64ToBuf(STAFF_ASSETS[key].runB64), "").animations[0],
          flip: loader.parse(b64ToBuf(STAFF_ASSETS[key].flipB64), "").animations[0] };
      } catch (e) { console.warn("帮手模型解析失败:", key, e.message); }
    }
  }
  // 帮手配色：工人材质是 toLambert 的共享 Basic 材质，按角色直接改色（同角色全体统一换装色）
  const HELPER_LOOK = { top: 0x8f2320, pants: 0x23262b };   // 基础助手制服：赌场红马甲 + 黑裤（呢绒桌上对比最强）
  function applyLook(clone, charId) {
    const def = charId === "helper" ? { look: HELPER_LOOK } : CHARACTERS.find(c => c.id === charId);
    if (!def || !def.look) return;
    clone.traverse(o => {
      if (!o.isMesh) return;
      const ms = Array.isArray(o.material) ? o.material : [o.material];
      ms.forEach(m => {
        if (m.name.startsWith("BoxMan_Top") && def.look.top !== undefined) m.color.set(def.look.top).multiplyScalar(0.85);
        else if (m.name.startsWith("BoxMan_Pants") && def.look.pants !== undefined) m.color.set(def.look.pants).multiplyScalar(0.85);
      });
    });
  }
  // 职业道具：挂在右手骨上（骨骼缩放按帽子同款公式校正）
  function attachProp(clone, prop) {
    let hand = null;
    clone.traverse(o => { if (o.isBone && /R_Hand$/i.test(o.name) && !hand) hand = o; });
    if (!hand) return;
    const g = new THREE.Group();
    const M = (c, o) => new THREE.MeshStandardMaterial(Object.assign({ color: c, roughness: 0.7, metalness: 0.08 }, o || {}));
    const box = (w, h, d, c, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), M(c)); m.position.set(x || 0, y || 0, z || 0); m.castShadow = true; g.add(m); return m; };
    if (prop === "cards") { box(0.16, 0.012, 0.24, 0xf5f1e6, 0, 0, 0); box(0.16, 0.012, 0.24, 0xe8e2d2, 0, 0.016, 0.012); box(0.16, 0.012, 0.24, 0xf5f1e6, 0, 0.032, 0.024); }
    else if (prop === "chips") { for (let i = 0; i < 4; i++) { const c = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.035, 20), M(i % 2 ? 0xd9a441 : 0xc8403a)); c.position.set(0, 0.02 + i * 0.04, 0); c.castShadow = true; g.add(c); } }
    else if (prop === "dice") { const d = box(0.17, 0.17, 0.17, 0xf5f1e6, 0, 0.085, 0); box(0.04, 0.015, 0.04, 0x2b2b2b, 0, 0.175, 0); box(0.04, 0.015, 0.04, 0x2b2b2b, 0.045, 0.175, 0.045); box(0.04, 0.015, 0.04, 0x2b2b2b, -0.045, 0.175, -0.045); }
    else return;
    const s = leeModel.scale.x, bs = hand.getWorldScale(_sv3).x || s;
    g.scale.setScalar(0.85 * s / bs);
    hand.add(g);
  }

  /* ---------- 助手 ---------- */
  function makeWorker(i, charId) {
    charId = charId || "helper";
    const g = new THREE.Group();
    const src = staffModels[charId] ? staffModels[charId].model : leeModel;
    const clone = THREE.SkeletonUtils.clone(src);
    g.add(clone);
    const clips = staffModels[charId] || { idle: leeIdleClip, run: leeWalkClip, flip: leeTossClip };
    const mixer = new THREE.AnimationMixer(clone);
    const idle = mixer.clipAction(clips.idle), walk = mixer.clipAction(clips.run), toss = mixer.clipAction(clips.flip);
    const look = staffModels[charId] ? null : mixer.clipAction(leeLookClip);   // 特聘模型没有休息动画：站桩歇
    toss.setLoop(THREE.LoopOnce, 1); toss.clampWhenFinished = true;
    idle.play();
    applyLook(clone, charId);
    const a = Math.random() * TAU;
    g.position.set(Math.cos(a) * (Math.min(slotExt.hw, slotExt.hd) - 0.4), 0, Math.sin(a) * (Math.min(slotExt.hw, slotExt.hd) - 0.4));
    scene.add(g);
    const def = CHARACTERS.find(c => c.id === charId);
    if (def && def.prop) attachProp(clone, def.prop);
    const w = { g, mixer, idle, walk, toss, look, charId, tossing: false, walking: false, resting: false, flips: 0, coolAt: 0, target: null, restUntil: 0, idx: i, head: findHeadBone(clone), hat: null, hatId: null, hatMesh: null, hatFloat: null };
    return w;
  }
  // 休息表演：站着播「左看右看」，表演完接着干活（狂热期间不进休息；特聘模型没有这条动画，站桩歇）
  function startRest(m) {
    m.tossing = false; m.toss.fadeOut(0.15);            // 休息分支不走 endToss，这里先把翻币动作结清
    m.resting = true;
    m.restUntil = now() + C.workerRestSec * 1000;
    m.idle.fadeOut(0.25); m.walk.fadeOut(0.25);
    if (m.look) m.look.reset().setEffectiveTimeScale(Math.min(2.2, leeLookClip.duration / (C.workerRestSec || 8))).play();   // 动画 11.3s，按休息时长加速播
  }
  function endRest(m) {
    m.resting = false; m.flips = 0;
    if (m.look) m.look.fadeOut(0.3);
    m.idle.reset().fadeIn(0.3).play();
  }
  function setWalking(m, on, speed) {
    if (m.tossing || m.walking === on) { if (on) m.walk.setEffectiveTimeScale(speed); return; }
    m.walking = on;
    const from = on ? m.idle : m.walk, to = on ? m.walk : m.idle;
    to.reset().play(); to.setEffectiveTimeScale(on ? speed : 1); to.crossFadeFrom(from, 0.18, true);
  }
  function playToss(m, sec) {
    m.tossing = true;
    m.idle.fadeOut(0.08); m.walk.fadeOut(0.08); m.walking = false;
    m.toss.reset().setEffectiveTimeScale(leeTossClip.duration / Math.max(sec, 0.05)).play();
  }
  function endToss(m) {
    m.tossing = false;
    m.toss.fadeOut(0.15);
    m.idle.reset().fadeIn(0.15).play();
  }
  function releaseClaim(coin) {                     // 硬币换主/离桌时释放认领，否则它会被锁死（谁都当它有主）
    if (coin.claimedBy && coin.claimedBy.target === coin) coin.claimedBy.target = null;
    coin.claimedBy = null;
  }
  function removeWorker(w) {
    if (w.target) releaseClaim(w.target);
    scene.remove(w.g);
    w.mixer.stopAllAction();
    w.g.traverse(o => { /* 几何体与材质是共享的，这里不释放 */ });
  }

  /* ---------- 硬币 ---------- */
  function addCoin(st) {
    const idx = slots.indexOf(null);
    if (idx < 0) return null;
    const tier = Game.tierOf(st);
    const mesh = new THREE.Mesh(coinGeo, tierMats[st.tier]);
    mesh.castShadow = true;
    const p = slotPos[idx];
    mesh.position.set(p.x, REST_Y + DROP_H, p.z);
    mesh.rotation.x = 0;
    mesh.scale.setScalar(SCALE_BY_TIER[tier]);
    scene.add(mesh);
    const glow = new THREE.Mesh(new THREE.RingGeometry(R * 1.15, R * 1.45, 40),
      new THREE.MeshBasicMaterial({ color: 0xFFFFFF, transparent: true, opacity: 0, side: THREE.DoubleSide }));
    glow.rotation.x = -Math.PI / 2; glow.position.set(p.x, 0.015, p.z);
    scene.add(glow);
    const coin = { st, mesh, glow, slot: idx, busy: false, claimedBy: null, fliper: null, coolUntil: 0, autoAt: 0, anim: null, born: now() + 380 };
    slots[idx] = coin;
    if (slotMarks[idx]) slotMarks[idx].material.opacity = MARK_USED;
    return coin;
  }
  function removeCoin(coin) {
    slots[coin.slot] = null;                          // 先腾位：落地回调里的连翻会因此作废
    if (coin.anim) forceLand(coin);                   // 飞到一半被换掉：先结清，正在翻它的助手才不会卡在动作里
    releaseClaim(coin);
    scene.remove(coin.mesh); scene.remove(coin.glow);
    coin.glow.geometry.dispose(); coin.glow.material.dispose();
    if (slotMarks[coin.slot]) slotMarks[coin.slot].material.opacity = MARK_EMPTY;
  }
  function applyTier(coin) {
    const tier = Game.tierOf(coin.st);
    coin.mesh.material = tierMats[coin.st.tier];
    coin.mesh.scale.setScalar(SCALE_BY_TIER[tier]);
  }
  const activeCoins = () => slots.filter(Boolean);

  // 翻转动画：起抛时就定好落面；落地回调 onDone
  function startFlip(coin, dur, win, spins, hop, onDone) {
    const from = coin.mesh.rotation.x;
    const face = win ? 0 : Math.PI;
    const to = from + TAU * spins + (((face - from) % TAU) + TAU) % TAU;
    coin.anim = { start: now(), dur, from, to, hop, onDone };
  }
  function updateCoins(t, dt) {
    for (const coin of activeCoins()) {
      if (coin.born) {                                    // 上桌：从空中落下
        const p = Math.min(1, (t - (coin.born - 380)) / 380);
        coin.mesh.position.y = REST_Y + DROP_H * (1 - p) * (1 - p);
        if (p >= 1) { coin.mesh.position.y = REST_Y; coin.born = 0; }
      }
      if (!coin.anim) continue;
      const a = coin.anim, p = Math.min((t - a.start) / a.dur, 1);
      coin.mesh.rotation.x = a.from + (a.to - a.from) * p;
      coin.mesh.position.y = REST_Y + a.hop * 4 * p * (1 - p);
      if (p >= 1) { coin.mesh.rotation.x = a.to % TAU; coin.mesh.position.y = REST_Y; coin.anim = null; a.onDone && a.onDone(); }
    }
    // 镀层光圈：呼吸
    for (const coin of activeCoins()) {
      const plated = coin.st.plated > 0;
      coin.glow.material.opacity = plated ? 0.28 + 0.22 * Math.sin(t / 160) : 0;
      if (plated) coin.glow.material.color.setHex(TIERS[Game.tierOf(coin.st)].color);
    }
    // 狂热：空闲的硬币自己跳起来翻
    if (C.fever) {
      for (const coin of activeCoins()) {
        if (coin.busy || coin.claimedBy || coin.born) continue;
        if (t >= coin.autoAt) { coin.autoAt = t + CFG.feverAutoFlipMs * (0.7 + Math.random() * 0.6); flipByFever(coin); }
      }
    }
  }

  /* ---------- 三种翻币：助手 / 狂热 / 亲手 ---------- */
  function flipByWorker(w, coin, depth, mirror) {
    const res = handlers.resolve(coin.st, "worker", depth);
    coin.busy = true; coin.fliper = w;
    playToss(w, C.flipMs / 1000);
    startFlip(coin, C.flipMs, res.win, 1, 1.1, () => {
      coin.busy = false; coin.fliper = null;
      applyTier(coin);
      handlers.land(coin, res, "worker");
      if (res.chain && depth < 4 && slots[coin.slot] === coin) {   // 连翻：这个助手紧接着再翻一次（硬币还在才连）
        coin.claimedBy = w; w.target = coin;
        flipByWorker(w, coin, depth + 1, mirror);
      } else {
        coin.coolUntil = now() + C.cooldownMs; coin.claimedBy = null; w.target = null;
        // 戏法师「凭空变币」：翻完这枚，随机另一枚空闲硬币也跟着翻一次（镜像翻不再连锁、不计工作量）
        if (w.charId === "conjuror" && !mirror && !depth) {
          const others = activeCoins().filter(o => o !== coin && !o.busy && !o.born && slots[o.slot] === o && now() >= o.coolUntil);
          if (others.length) {
            const c2 = others[Math.floor(Math.random() * others.length)];
            coin.claimedBy = w; w.target = c2;
            flipByWorker(w, c2, 0, true);
            return;
          }
        }
        w.flips++;                                        // 干完一枚：攒计数，够了就去表演休息
        if (!C.fever && w.flips >= C.restEvery) startRest(w);
        else { w.restUntil = now() + 100; endToss(w); }
      }
    });
  }
  function flipByFever(coin, depth) {
    const res = handlers.resolve(coin.st, "fever", depth || 0);
    coin.busy = true; coin.fliper = "fever";
    startFlip(coin, 400, res.win, 2, 1.6, () => {
      coin.busy = false; coin.fliper = null;
      applyTier(coin);
      handlers.land(coin, res, "fever");
      if (res.chain && (depth || 0) < 4 && slots[coin.slot] === coin) flipByFever(coin, (depth || 0) + 1);
    });
  }
  function flipByHand(coin, depth) {
    const res = handlers.resolve(coin.st, "manual", depth);
    coin.busy = true; coin.fliper = "hand";
    startFlip(coin, C.handMs, res.win, 4 + (Math.random() < 0.5 ? 0 : 1), 2.6, () => {
      coin.busy = false; coin.fliper = null;
      applyTier(coin);
      handlers.land(coin, res, "manual");
      if (res.chain && depth < 4 && slots[coin.slot] === coin) flipByHand(coin, depth + 1);
      else coin.coolUntil = now() + C.cooldownMs;
    });
  }
  // 手点抢占：把正在飞的硬币立刻结清，再抛新的一次
  function forceLand(coin) {
    if (!coin.anim) return;
    const a = coin.anim; coin.anim = null;
    coin.mesh.rotation.x = a.to % TAU; coin.mesh.position.y = REST_Y;
    a.onDone && a.onDone();
  }

  const travelMs = (from, c) => Math.max(0, Math.hypot(c.mesh.position.x - from.x, c.mesh.position.z - from.z) - FLIP_DIST) / C.walkSpeed * 1000;
  // 选目标：谁能最早翻就选谁（冷却没完但走过去正好赶上的也算）；差不多的几个里随机挑，别全挤同一枚。
  // 已经有主的也能抢：对方还远、自己过去用不到一半时间，就抢过来（原主下一帧重挑），保证基本总是最近的空闲助手去翻
  function pickTarget(w, t) {
    let best = null, bs = Infinity;
    for (const c of activeCoins()) {
      if (c.busy || c.born) continue;
      const travel = travelMs(w.g.position, c);
      if (c.claimedBy && c.claimedBy !== w) {
        const o = c.claimedBy;
        if (o.tossing || travel > travelMs(o.g.position, c) * 0.5 - 80) continue;
      }
      const score = Math.max(c.coolUntil - t, travel) + Math.random() * 380;
      if (score < bs) { bs = score; best = c; }
    }
    return best;
  }
  function updateWorkers(t, dt) {
    for (const w of workers) {
      const sp = Math.max(0.6, Math.min(2.6, C.walkSpeed / CFG.baseWalkSpeed));
      w.mixer.update(dt);
      if (w.hatFloat) w.hatFloat.position.y = 0.9 + Math.sin(t / 260 + w.idx) * 0.14;   // 光环上下浮动
      if (w.tossing) continue;                            // 翻币动作进行中，落地回调里收尾
      if (w.resting) {                                    // 休息表演中：动画播完（或时长到）就回岗
        if (t >= w.restUntil) endRest(w);
        else continue;
      }
      if (w.restUntil > t) { setWalking(w, false); continue; }
      // 掌柜/骰王的技能拍：冷却到了就地拍一片（镜像翻，不计个人工作量）；骰王半径随机，骰到几翻多大
      if ((w.charId === "keeper" || w.charId === "diceking") && t >= (w.coolAt || 0)) {
        const R = w.charId === "keeper" ? 1.6 : 1 + Math.random() * 1.5;
        let hit = 0;
        for (const c of activeCoins()) {
          if (c.busy || c.born || c.anim || t < c.coolUntil) continue;
          if (Math.hypot(c.mesh.position.x - w.g.position.x, c.mesh.position.z - w.g.position.z) <= R + 0.3) {
            if (c.claimedBy) { const m = c.claimedBy; if (m && m.target === c) m.target = null; c.claimedBy = null; }
            flipByWorker(w, c, 0, true); hit++;
          }
        }
        w.coolAt = t + (w.charId === "keeper" ? 6000 : 10000);
        ripple(w.g.position.x, w.g.position.z, R, w.charId === "keeper" ? 0x9FE3FF : 0xFFD84D);
        if (hit) burst({ mesh: { position: w.g.position } }, w.charId === "keeper" ? 0x9fd0ff : 0xffd76a, 14);
      }
      if (!w.target) {
        const best = pickTarget(w, t);
        if (!best) { setWalking(w, false); w.restUntil = t + 150 + Math.random() * 200; continue; }
        if (best.claimedBy) best.claimedBy.target = null;    // 抢来的：原主放手
        best.claimedBy = w; w.target = best;
      }
      const c = w.target;
      if (c.busy || slots[c.slot] !== c) {                // 被手点 / 狂热抢先翻了，或者已经离桌
        if (c.claimedBy === w) c.claimedBy = null;
        w.target = null; continue;
      }
      const dx = c.mesh.position.x - w.g.position.x, dz = c.mesh.position.z - w.g.position.z;
      const dist = Math.hypot(dx, dz);
      if (w.g.rotation.x || w.g.rotation.z) w.g.rotation.set(0, w.g.rotation.y, 0);   // lookAt 的退化解会把小人转倒立，钳平
      if (dist > FLIP_DIST) {
        w.g.position.x += dx / dist * C.walkSpeed * dt;
        w.g.position.z += dz / dist * C.walkSpeed * dt;
        w.g.rotation.set(0, Math.atan2(dx, dz), 0);          // 手动朝向（+Z 对目标），不用 lookAt
        setWalking(w, true, sp);
      } else if (t >= c.coolUntil) {                      // 贴着硬币、冷却也完了：翻
        setWalking(w, false);
        flipByWorker(w, c, 0);
      } else setWalking(w, false);                       // 到了但硬币还在冷却：站在旁边等
    }
  }

  /* ---------- 雷神：走到硬币最密处，砸地翻一片 ---------- */
  function makeHero() {
    const g = new THREE.Group();
    g.add(THREE.SkeletonUtils.clone(lsModel));
    const mixer = new THREE.AnimationMixer(g.children[0]);
    const idle = mixer.clipAction(lsIdleClip), run = mixer.clipAction(lsRunClip), smash = mixer.clipAction(lsSmashClip);
    smash.setLoop(THREE.LoopOnce, 1); smash.clampWhenFinished = true;
    idle.play();
    g.position.set(slotExt.hw - 0.3, 0, 0); g.visible = false;
    scene.add(g);
    const h = { g, mixer, idle, run, smash, state: "wait", cool: 0, target: null, impact: 0, struck: false };
    mixer.addEventListener("finished", e => {
      if (e.action !== smash) return;
      smash.fadeOut(0.25); idle.reset().fadeIn(0.25).play();
      h.state = "wait"; h.target = null;
      h.cool = now() + (Game.calc().heroInterval || 6) * 1000;
    });
    return h;
  }
  function heroStrike() {
    const hx = hero.g.position.x, hz = hero.g.position.z, R2 = C.heroRadius * C.heroRadius;
    let n = 0;
    for (const c of activeCoins()) {
      if (c.anim) continue;
      if ((c.mesh.position.x - hx) ** 2 + (c.mesh.position.z - hz) ** 2 > R2) continue;
      if (c.claimedBy) { const m = c.claimedBy; if (m && m.target === c) m.target = null; c.claimedBy = null; }
      const res = handlers.resolve(c.st, "hero", 0);
      c.busy = true; c.fliper = "hero";
      startFlip(c, 520, res.win, 1, 1.3, () => {
        c.busy = false; c.fliper = null; applyTier(c);
        handlers.land(c, res, "hero");
        if (res.chain && slots[c.slot] === c) flipByFever(c, 1);
      });
      n++;
    }
    lightning(hx, hz, C.heroRadius);
    shakeT = 0.25;
    handlers.heroSmash && handlers.heroSmash(n);
  }
  function pickCluster() {
    const R2 = (C.heroRadius * 0.9) ** 2;
    let best = null, bs = 0;
    for (const c of activeCoins()) {
      if (c.anim) continue;
      let s = 0;
      for (const o of activeCoins())
        if (!o.anim && (o.mesh.position.x - c.mesh.position.x) ** 2 + (o.mesh.position.z - c.mesh.position.z) ** 2 <= R2) s++;
      if (s > bs) { bs = s; best = c; }
    }
    return bs >= 2 ? best : null;
  }
  function updateHero(dt) {
    if (!hero || !hero.g.visible) return;
    hero.mixer.update(dt);
    const t = now();
    if (hero.state === "smash") {
      if (!hero.struck && t >= hero.impact) { hero.struck = true; heroStrike(); }
    } else if (hero.state === "walk" && hero.target) {
      const c = hero.target;
      if (slots[c.slot] !== c || c.anim) { hero.target = null; hero.state = "wait"; return; }
      const dx = c.mesh.position.x - hero.g.position.x, dz = c.mesh.position.z - hero.g.position.z, dist = Math.hypot(dx, dz);
      if (dist > 1.2) {
        hero.g.position.x += dx / dist * 2.6 * dt; hero.g.position.z += dz / dist * 2.6 * dt;
        hero.g.lookAt(c.mesh.position.x, 0, c.mesh.position.z);
      } else {
        hero.state = "smash"; hero.struck = false;
        hero.run.fadeOut(0.08); hero.smash.reset().play();
        hero.impact = t + lsSmashClip.duration * 1000 * 0.55;
      }
    } else if (hero.state === "wait" && t >= hero.cool && activeCoins().length) {
      hero.target = pickCluster();
      if (hero.target) { hero.state = "walk"; hero.idle.fadeOut(0.15); hero.run.reset().fadeIn(0.15).play(); }
    }
  }

  /* ---------- 特效 ---------- */
  function lightning(x, z, R) {
    const mat = new THREE.MeshBasicMaterial({ color: 0xcfe9ff, transparent: true, opacity: 1 });
    const grp = new THREE.Group();
    let px = x, pz = z, py = 7;
    for (let i = 0; i < 6; i++) {
      const nx = x + (Math.random() - 0.5) * 1.4 * (1 - i / 6), nz = z + (Math.random() - 0.5) * 1.4 * (1 - i / 6), ny = ((i + 1) / 6) * 6.4;
      const d = new THREE.Vector3(nx - px, ny - py, nz - pz), w = 0.09 * (1 - i / 9);
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, w, d.length()), mat);
      m.position.set(px + d.x / 2, py + d.y / 2, pz + d.z / 2); m.lookAt(nx, ny, nz);
      grp.add(m); px = nx; py = ny; pz = nz;
    }
    const light = new THREE.PointLight(0x9fd0ff, 10, 10); light.position.set(x, 1.5, z); grp.add(light);
    scene.add(grp);
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.84, 1, 48), new THREE.MeshBasicMaterial({ color: 0x9fd0ff, transparent: true, opacity: 0.9, side: THREE.DoubleSide }));
    ring.rotation.x = -Math.PI / 2; ring.position.set(x, 0.02, z); scene.add(ring);
    fx.push({ grp, mat, light, ring, life: 0, R });
  }
  function ripple(x, z, radius, color) {                  // 手点波纹（扇风时显示范围）
    const ring = new THREE.Mesh(new THREE.RingGeometry(radius * 0.86, radius, 56),
      new THREE.MeshBasicMaterial({ color: color || 0xFFE08A, transparent: true, opacity: 0.85, side: THREE.DoubleSide }));
    ring.rotation.x = -Math.PI / 2; ring.position.set(x, 0.03, z);
    scene.add(ring);
    ripples.push({ ring, life: 0, max: radius });
  }
  let dotTex = null;
  function dotTexture() {                                 // 粒子用带透明边的圆点，别是生硬的方块
    if (dotTex) return dotTex;
    const c = document.createElement("canvas"); c.width = c.height = 64;
    const g = c.getContext("2d"), gr = g.createRadialGradient(32, 32, 0, 32, 32, 30);
    gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(0.5, "rgba(255,255,255,.9)"); gr.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    dotTex = new THREE.CanvasTexture(c);
    return dotTex;
  }
  function burst(coin, color, n) {
    const cx = coin ? coin.mesh.position.x : 0, cz = coin ? coin.mesh.position.z : 0;
    n = n || 18;
    const pos = new Float32Array(n * 3), vel = [];
    for (let i = 0; i < n; i++) {
      pos[i * 3] = cx; pos[i * 3 + 1] = 0.3; pos[i * 3 + 2] = cz;
      const a = Math.random() * TAU, sp = 0.6 + Math.random() * 1.5;
      vel.push([Math.cos(a) * sp * 0.7, 1.8 + Math.random() * 2.2, Math.sin(a) * sp * 0.7]);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({ color: color || 0xffd76a, size: 0.24, map: dotTexture(), transparent: true, opacity: 1, depthWrite: false });
    const pts = new THREE.Points(geo, mat);
    scene.add(pts);
    bursts.push({ pts, vel, life: 0 });
  }
  function updateFx(dt) {
    for (let i = fx.length - 1; i >= 0; i--) {
      const f = fx[i]; f.life += dt;
      f.mat.opacity = Math.max(0, 1 - f.life / 0.45);
      f.light.intensity = Math.max(0, 10 * (1 - f.life / 0.3));
      f.ring.scale.setScalar(1 + (f.life / 0.5) * f.R * 1.2);
      f.ring.material.opacity = 0.9 * Math.max(0, 1 - f.life / 0.5);
      if (f.life > 0.5) {
        scene.remove(f.grp); scene.remove(f.ring);
        f.grp.traverse(o => { if (o.isMesh) o.geometry.dispose(); });
        f.ring.geometry.dispose(); f.ring.material.dispose(); f.mat.dispose();
        fx.splice(i, 1);
      }
    }
    for (let i = ripples.length - 1; i >= 0; i--) {
      const r = ripples[i]; r.life += dt;
      r.ring.scale.setScalar(0.3 + (r.life / 0.35) * 0.7);
      r.ring.material.opacity = 0.85 * (1 - r.life / 0.35);
      if (r.life > 0.35) { scene.remove(r.ring); r.ring.geometry.dispose(); r.ring.material.dispose(); ripples.splice(i, 1); }
    }
    for (let i = bursts.length - 1; i >= 0; i--) {
      const b = bursts[i]; b.life += dt;
      const arr = b.pts.geometry.attributes.position.array;
      for (let j = 0; j < b.vel.length; j++) {
        b.vel[j][1] -= 6 * dt;
        arr[j * 3] += b.vel[j][0] * dt; arr[j * 3 + 1] += b.vel[j][1] * dt; arr[j * 3 + 2] += b.vel[j][2] * dt;
      }
      b.pts.geometry.attributes.position.needsUpdate = true;
      b.pts.material.opacity = 1 - b.life / 1.1;
      if (b.life > 1.1) { scene.remove(b.pts); b.pts.geometry.dispose(); b.pts.material.dispose(); bursts.splice(i, 1); }
    }
    if (shakeT > 0) {
      shakeT -= dt;
      const a = Math.max(0, shakeT) / 0.25 * 0.16;
      camera.position.x += (Math.random() - 0.5) * a; camera.position.y += (Math.random() - 0.5) * a;
      camera.lookAt(0, 0, 0.5);
    }
    if (feverLight) feverLight.intensity = feverOn ? 1.6 + Math.sin(now() / 110) * 0.5 : 0;
  }

  /* ---------- 与存档对齐：桌子 / 桌上硬币 / 助手人数 / 帽子 / 英雄 ---------- */
  // 换桌重建：呢绒桌面、木围边、黄铜饰件和工位标记整组换掉。返回 true 表示刚重建，调用方要把旧硬币清干净重摆
  function buildTable() {
    const tno = Math.min(Game.state.tables, TABLES.length);
    if (tableGrp && curTableNo === tno) return false;
    curTableNo = tno;
    const def = TABLES[tno - 1];
    if (tableGrp) {
      scene.remove(tableGrp);
      tableGrp.traverse(o => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
    }
    slotMarks.forEach(m => scene.remove(m));
    slotMarks = [];
    slotPos = layoutSlots(def);
    tableGrp = new THREE.Group();
    const feltMat = new THREE.MeshStandardMaterial({ color: 0x1a5e49, roughness: 1 });
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x5a3a22, roughness: 0.55, metalness: 0.05 });
    const brassMat = new THREE.MeshStandardMaterial({ color: 0xd9a441, metalness: 0.85, roughness: 0.3 });
    const add = m => { m.receiveShadow = true; tableGrp.add(m); return m; };
    if (def.shape === 'round') {
      const RT = 4.6;
      const felt = add(new THREE.Mesh(new THREE.CylinderGeometry(RT, RT, 0.3, 72), feltMat)); felt.position.y = -0.15;
      const rail = add(new THREE.Mesh(new THREE.TorusGeometry(RT + 0.16, 0.36, 18, 84), woodMat));
      rail.rotation.x = Math.PI / 2; rail.position.y = 0.02;
      const brass = add(new THREE.Mesh(new THREE.TorusGeometry(RT - 0.14, 0.035, 8, 120), brassMat));
      brass.rotation.x = Math.PI / 2; brass.position.y = 0.012;
    } else {
      const cols = def.cols, rows = Math.ceil(def.slots / cols), gap = def.gap;
      const inX = (cols - 1) / 2 * gap + gap / 2 + R;        // 呢绒半宽（硬币区外沿）
      const inZ = (rows - 1) / 2 * gap + gap / 2 + R;
      const felt = add(new THREE.Mesh(new THREE.BoxGeometry(inX * 2, 0.3, inZ * 2), feltMat)); felt.position.y = -0.15;
      const railD = 0.72, railH = 0.72;
      const mkRail = (w, d, x, z) => { const m = add(new THREE.Mesh(new THREE.BoxGeometry(w, railH, d), woodMat)); m.position.set(x, 0.02, z); return m; };
      mkRail(inX * 2 + railD * 2, railD, 0, inZ + railD / 2);
      mkRail(inX * 2 + railD * 2, railD, 0, -inZ - railD / 2);
      mkRail(railD, inZ * 2, inX + railD / 2, 0);
      mkRail(railD, inZ * 2, -inX - railD / 2, 0);
      const strip = 0.07;                                     // 黄铜内镶条 + 四角柱
      const mkBrass = (w, d, x, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.045, d), brassMat); m.position.set(x, 0.012, z); tableGrp.add(m); return m; };
      mkBrass(inX * 2 - 0.28, strip, 0, inZ - 0.14); mkBrass(inX * 2 - 0.28, strip, 0, -inZ + 0.14);
      mkBrass(strip, inZ * 2 - 0.28, inX - 0.14, 0); mkBrass(strip, inZ * 2 - 0.28, -inX + 0.14, 0);
      [[1, 1], [1, -1], [-1, 1], [-1, -1]].forEach(([sx, sz]) => {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.34, 0.74, 16), brassMat);
        post.position.set(sx * (inX + railD / 2), 0.02, sz * (inZ + railD / 2));
        post.castShadow = true; tableGrp.add(post);
      });
    }
    scene.add(tableGrp);
    slotPos.forEach((p, i) => {
      const m = new THREE.Mesh(new THREE.RingGeometry(R * 1.08, R * 1.16, 48), new THREE.MeshBasicMaterial({ color: 0xd9a441, transparent: true, opacity: MARK_EMPTY, side: THREE.DoubleSide }));
      m.rotation.x = -Math.PI / 2; m.position.set(p.x, 0.01, p.z);
      scene.add(m); slotMarks[i] = m;
    });
    if (!camLock) fitCamera();
    return true;
  }

  function syncAll() {
    const S = Game.state;
    if (buildTable()) {                                 // 换桌了：先清旧硬币（结清在飞的），再按新工位重摆
      activeCoins().slice().forEach(removeCoin);
      slots = new Array(slotPos.length).fill(null);
    }
    const table = S.table, alive = new Set(table);
    for (const c of activeCoins()) if (!alive.has(c.st)) removeCoin(c);
    for (const st of table) if (!activeCoins().some(c => c.st === st)) addCoin(st);
    for (const c of activeCoins()) applyTier(c);

    // 工人阵容：基础助手（占可视上限）+ 各帮手角色（各自上限，全可视）
    const want = Math.min(S.workers, C.visCap);
    const roster = [];
    for (let i = 0; i < want; i++) roster.push("helper");
    for (const cd of CHARACTERS) for (let i = 0; i < (S.staff[cd.id] || 0); i++) roster.push(cd.id);
    while (workers.length > roster.length) removeWorker(workers.pop());
    for (let i = 0; i < roster.length; i++) {
      if (!workers[i]) workers[i] = makeWorker(i, roster[i]);
      else if (workers[i].charId !== roster[i]) { removeWorker(workers[i]); workers[i] = makeWorker(i, roster[i]); }
      if (workers[i].g.rotation.x || workers[i].g.rotation.z) workers[i].g.rotation.set(0, workers[i].g.rotation.y, 0);
    }

    const owned = Object.keys(S.hats).filter(k => S.hats[k] > 0);
    for (const w of workers) {
      const def = CHARACTERS.find(c => c.id === w.charId);
      const id = def && def.look && def.look.hat ? def.look.hat                     // 职业制服帽
        : w.charId === "helper" && owned.length ? owned[(w.idx * 5 + 1) % owned.length] : null;
      if (id !== w.hatId) setHat(w, id);
    }
    if (hero) hero.g.visible = S.hero > 0;
    feverOn = C.fever;
  }

  /* ---------- 手点 ---------- */
  const rotated = matchMedia("(orientation: portrait)");   // 竖屏时 CSS 把整个 #app 转了 90°（强制横屏）
  function tablePoint(clientX, clientY) {
    const rect = renderer.domElement.getBoundingClientRect();
    // 转屏后事件坐标是屏幕系：本地 x = clientY、本地 y = rect.right - clientX，宽高互换
    const x = rotated.matches ? clientY - rect.top : clientX - rect.left;
    const y = rotated.matches ? rect.right - clientX : clientY - rect.top;
    const w = rotated.matches ? rect.height : rect.width;
    const h = rotated.matches ? rect.width : rect.height;
    const ndc = new THREE.Vector2(x / w * 2 - 1, -(y / h) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    const ro = raycaster.ray.origin, rd = raycaster.ray.direction;
    const t = -ro.y / rd.y;
    return ro.clone().addScaledVector(rd, t);
  }
  function tap(clientX, clientY) {
    const coins = activeCoins();
    if (!coins.length) return 0;
    const p = tablePoint(clientX, clientY);
    manualStamps = manualStamps.filter(t => realNow() - t < 1000);
    if (manualStamps.length >= C.tapCap) return 0;
    const dist = c => Math.hypot(c.mesh.position.x - p.x, c.mesh.position.z - p.z);
    const ready = coins.filter(c => !c.busy && !c.born);
    let picks = [];
    if (C.fanRadius > 0) picks = ready.filter(c => dist(c) <= C.fanRadius).sort((a, b) => dist(a) - dist(b));
    if (!picks.length && ready.length) picks = [ready.reduce((b, c) => dist(c) < dist(b) ? c : b)];
    if (!picks.length) {                                  // 全在飞：把离手最近的那枚立刻结清再抛
      const c = coins.reduce((b, c) => dist(c) < dist(b) ? c : b);
      forceLand(c);
      if (!c.busy) picks = [c];
    }
    if (!picks.length) return 0;
    manualStamps.push(realNow());
    ripple(p.x, p.z, C.fanRadius > 0 ? C.fanRadius : 0.6, C.fanRadius > 0 ? 0x9FE3FF : 0xFFE08A);
    for (const c of picks) flipByHand(c, 0);
    return picks.length;
  }

  /* ---------- 对外 ---------- */
  function init(el, h, isMobile) {
    handlers = h || {};
    container = el; mobile = !!isMobile;
    renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, mobile ? 1.5 : 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);

    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b1712);
    scene.fog = new THREE.Fog(0x0b1712, 15, 34);
    camera = new THREE.PerspectiveCamera(44, 1, 0.1, 100);

    // 赌桌（圆桌/方桌按存档第几张桌）+ 工位标记，见 buildTable()
    buildTable();
    slots = new Array(slotPos.length).fill(null);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.MeshStandardMaterial({ color: 0x0e1c17, roughness: 1 }));
    floor.rotation.x = -Math.PI / 2; floor.position.y = -0.34; floor.receiveShadow = true; scene.add(floor);

    // 灯光总亮度压在 1 左右：呢绒才压得往深绿，高光留给黄铜和硬币（沿用旧版不上输出编码的做法）
    scene.add(new THREE.AmbientLight(0xc8dcd0, 0.56));
    const sun = new THREE.DirectionalLight(0xfff2d0, 0.62);
    sun.position.set(4, 11, 6); sun.castShadow = true;
    sun.shadow.mapSize.set(mobile ? 1024 : 2048, mobile ? 1024 : 2048);
    sun.shadow.camera.left = -7.5; sun.shadow.camera.right = 7.5; sun.shadow.camera.top = 7.5; sun.shadow.camera.bottom = -7.5;   // 最大方桌（半宽约 6）也要罩住
    sun.shadow.camera.far = 30; sun.shadow.bias = -0.0006;
    scene.add(sun);
    const lamp = new THREE.SpotLight(0xfff0d0, 0.3, 30, 0.72, 0.6, 1);
    lamp.position.set(0, 10, 1.5); lamp.target.position.set(0, 0, 0);
    scene.add(lamp); scene.add(lamp.target);
    feverLight = new THREE.PointLight(0xffc24a, 0, 16);
    feverLight.position.set(0, 2.6, 0); scene.add(feverLight);

    coinGeo = new THREE.CylinderGeometry(R, R, THICK, 44);
    tierMats = TIERS.map(t => [
      new THREE.MeshStandardMaterial({ color: t.lo, metalness: 0.55, roughness: 0.38 }),
      new THREE.MeshStandardMaterial({ map: faceTexture("正", t), metalness: 0.35, roughness: 0.42 }),
      new THREE.MeshStandardMaterial({ map: faceTexture("反", t), metalness: 0.35, roughness: 0.42 }),
    ]);
    loadLee(); loadLeishi(); loadStaff();
    hero = makeHero();

    addEventListener("resize", () => { if (!camLock) fitCamera(); });
    fitCamera();
    C = Game.calc();
    syncAll();
    lastNow = performance.now();
    requestAnimationFrame(loop);
    // rAF 看门狗：某些 webview（后台标签、内嵌页、内置浏览器）会掐掉动画帧，停摆超过 300ms 就用定时器续帧
    setInterval(() => { if (realNow() - lastFrame > 300) frame(performance.now()); }, 33);
  }
  function fitCamera() {
    const w = container.clientWidth || 1, h = container.clientHeight || 1;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    const vfov = 44 * Math.PI / 180, hfov = 2 * Math.atan(Math.tan(vfov / 2) * camera.aspect);
    const dist = Math.max((slotExt.hw + 0.9) / Math.tan(hfov / 2), (slotExt.hd + 0.8) / Math.tan(vfov / 2), 12.7);   // 桌面连围边要装得下
    const el = 0.86;                                                                    // 俯角约 49°
    camera.position.set(0, Math.sin(el) * dist, Math.cos(el) * dist);
    camera.lookAt(0, 0, 0.4);
    camera.updateProjectionMatrix();
    scene.fog.near = dist + 2; scene.fog.far = dist + 21;   // 桌子越大相机越远，雾跟着挪
  }
  let camLock = false;                               // 特写时锁住相机（截图会触发 resize）
  let lastFrame = 0, frames = 0;
  function simulate(dt) {                            // 推进一步场景逻辑（不渲染）
    clock += dt * 1000;
    C = Game.calc();
    syncAll();
    updateCoins(clock, dt);
    updateWorkers(clock, dt);
    updateHero(dt);
    updateFx(dt);
  }
  function frame(t) {
    frames++;
    const dt = Math.min(Math.max((t - lastNow) / 1000, 0), 0.05) || 0.016;
    lastNow = t; lastFrame = realNow();
    simulate(dt);
    renderer.render(scene, camera);
  }
  function loop(t) { frame(t); requestAnimationFrame(loop); }
  const _sv = new THREE.Vector3(), _sv3 = new THREE.Vector3();
  const _m4 = new THREE.Matrix4(), _a = new THREE.Vector3(), _a2 = new THREE.Vector3(), _a3 = new THREE.Vector3();
  function screenOf(coin) {                                // 硬币 → 舞台内的像素坐标（飘字用）
    _sv.setFromMatrixPosition(coin.mesh.matrixWorld).project(camera);
    return [(_sv.x + 1) / 2 * container.clientWidth, (1 - _sv.y) / 2 * container.clientHeight - 18];
  }
  function randomCoin() {
    const a = activeCoins();
    return a.length ? a[Math.floor(Math.random() * a.length)] : null;
  }
  return { init, tap, screenOf, randomCoin, burst, ripple,
           coins: activeCoins,
           debug: { frames: () => frames, frame: () => frame(realNow()), workers: () => workers,
                    // 特写（目检用）：camera.position/lookAt 直接设，看完 fitCamera() 复位
                    look: (pos, at) => { camera.position.set(pos[0], pos[1], pos[2]); camera.lookAt(at[0], at[1], at[2]); },
                    restore: () => { camLock = false; fitCamera(); },
                    lock: () => { camLock = true; },
                    // 无渲染快进（吞吐标定 / 自测用）：固定步长推进场景逻辑，落地回调静音
                    step: (sec, dt = 1 / 60) => {
                      const land = handlers.land; handlers.land = () => {};
                      const n = Math.round(sec / dt);
                      try { for (let i = 0; i < n; i++) simulate(dt); } finally { handlers.land = land; }
                      return n;
                    }, setHatYaw: v => { hatYaw = v; workers.forEach(w => { const id = w.hatId; setHat(w, null); setHat(w, id); }); } } };
})();
