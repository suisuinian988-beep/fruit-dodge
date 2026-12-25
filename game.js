/* 刀下留果 3D · 反套路切水果 Demo
 * Three.js 3D 场景（world3d.js）+ Canvas 2D 打击特效 + WebAudio。
 * 玩家是水果：电脑端鼠标移动、手机端按住拖动；
 * 空格 / 鼠标右键 / 触屏冲刺按钮触发无冷却冲刺，用无敌帧穿越全屏终焉斩。
 * 每 10 轮，AI 读取玩家表现并自主选择一条肉鸽词条强化自己。
 */
(() => {
  'use strict';

  /* ============================================================
   *  常量与工具
   * ============================================================ */
  const TAU = Math.PI * 2;
  const INK = '#0c1410';
  const CREAM = '#fff3d6';
  const LIME = '#c8f261';
  const RED = '#ff5d47';
  const MANGO = '#ffd45a';
  const ORANGE = '#ffad4d';
  const MINT = '#84f4d9';
  const FONT_DISPLAY = 'Impact, Haettenschweiler, "Arial Black", "Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", sans-serif';
  const FONT_UI = '"Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", "Hiragino Sans GB", system-ui, sans-serif';
  const BEST_KEY = 'daoxia-liuguo-best-v1';
  const SOUND_KEY = 'daoxia-liuguo-sound-v1';
  const PHASE_AT = [24, 52];
  const PHASE_NAMES = ['AI 热身中', 'AI 认真了', 'AI 狂暴了'];
  const BASE_SCORE = { slash: 60, lock: 70, cross: 80, spin: 90, knives: 100, storm: 160, nova: 180 };
  const MOVE_CODES = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
  const ROUNDS_PER_EVO = 10;
  const DASH_DURATION = 0.22;
  const DASH_LOCK = DASH_DURATION; // 仅覆盖冲刺本身的 0.22s 位移，结束后立刻可再次冲刺（无冷却）
  const BASE_WAVE_DENSITY = 2; // 旧版每轮 1 道攻击；新版每轮基础密度 ×2
  const PERFECT_DODGE_WINDOW = 0.2; // 终焉斩合拢前最后 0.2 秒内冲刺，才算完美闪避
  const PERFECT_DODGE_INVULN = 0.5; // 完美闪避结算后额外赠送的短暂无敌，不新增视觉或提示
  const PERFECTS_PER_UP = 3; // 连续完美闪避 3 次，体力上限 +1
  const START_HEART_MAX = 3;
  const MAX_HEART_MAX = 10; // 体力上限封顶 10 点
  // 难度平滑：新招式错峰解锁，阶段过渡不再瞬间叠满所有压力
  const ATTACK_UNLOCK_AT = { cross: 28, spin: 34, knives: 40 };
  const STORM_FIRST_DELAY = 2; // 进入狂暴阶段后，先给 2 轮适应时间再降下三重斩
  const STORM_EVERY_ROUNDS = 5;

  /* AI 肉鸽词条池：AI 根据玩家十轮表现打分，从得分最高的三项里自主选择第一项 */
  const PERKS = [
    {
      id: 'double', name: '双生刀影', glyph: '刃', tone: 'lime', max: 2,
      effect: lv => '每轮基础出刀 +' + lv + ' 道：单轮刀势从 2 道提升至 ' + (BASE_WAVE_DENSITY + lv) + ' 道。',
      score: m => 1.4 + (m.damage === 0 ? 3 : 0) + (m.dodges >= 8 ? .6 : 0) - (m.damage >= 2 ? 1.2 : 0),
      reason: m => m.damage === 0 ? '这十轮零承伤，走位游刃有余——AI 判定你需要一张更密的刀网。'
        : m.closeRate >= .25 ? '你偏爱擦边试探，AI 加派刀影，让贪心的缝隙更窄。'
        : m.damage >= 2 ? '你已经被逼得手忙脚乱，AI 趁机把刀网织得更密。'
        : '你的闪避节奏稳定，AI 加一道刀影来提高你的走位成本。'
    },
    {
      id: 'tempo', name: '神经加速', glyph: '速', tone: 'mango', max: 3,
      effect: lv => '出刀间隔 −' + Math.round((1 - Math.pow(.85, lv)) * 100) + '%，全部预警时长 −' + Math.round((1 - Math.pow(.92, lv)) * 100) + '%。',
      score: m => 1.2 + (m.damage === 0 ? 2.1 : 0) + (m.dodges >= 10 ? 1 : 0) + (m.dashRate < .15 ? .5 : 0) - (m.damage >= 2 ? 1.1 : 0),
      reason: m => m.dashRate >= .3 ? '你的冲刺频率很高，AI 压缩预警，逼你更早做决定。'
        : m.damage === 0 ? '你连呼吸都没乱，AI 决定把每次出刀的准备时间再砍一截。'
        : '你的反应余量偏大，AI 用更快的刀缩短你的思考时间。'
    },
    {
      id: 'nova', name: '终焉协议', glyph: '星', tone: 'red', max: 2,
      effect: lv => '全屏终焉斩缩圈预警每级 −10%，并每 ' + Math.max(2, 4 - lv) + ' 轮至少强制降临一次。',
      score: m => 1.1 + (m.dashRate >= .35 ? 3.2 : 0) + (m.damage === 0 ? 1.2 : 0) - (m.damage >= 2 ? .7 : 0),
      reason: m => m.dashRate >= .35 ? '你太依赖冲刺兜底，AI 要用全屏终焉斩逼你卡准无敌时机。'
        : m.damage === 0 ? '你几乎没有破绽，AI 提高全屏终焉斩的频率，专门考验你的冲刺节奏。'
        : '你常在混战中分心，AI 用更频繁的全屏终焉斩检验你的专注。'
    },
    {
      id: 'blades', name: '旋刃增殖', glyph: '旋', tone: 'orange', max: 3,
      effect: lv => '旋刃风暴额外增加 ' + lv + ' 道光刃，转速 +' + (lv * 15) + '%。',
      score: m => 1.2 + (m.closeRate >= .25 ? 2.4 : 0) + (m.damage >= 1 ? .9 : 0) + (m.dodges >= 8 ? .6 : 0),
      reason: m => m.closeRate >= .25 ? '你总在危险边缘讨分，多几道光刃会让你的擦边空间更小。'
        : m.damage >= 1 ? '你已经被旋刃逼出过失误，AI 决定再多转出几道光刃。'
        : '你绕圈很熟练，AI 决定给旋涡再加几道光刃。'
    },
    {
      id: 'hail', name: '飞刀骤雨', glyph: '雨', tone: 'mango', max: 3,
      effect: lv => '飞刀阵每次多掷 ' + (lv * 2) + ' 把，落点间隔 −' + Math.round((1 - Math.pow(.88, lv)) * 100) + '%。',
      score: m => 1.2 + (m.closeRate >= .2 ? 1.6 : 0) + (m.dashRate >= .25 ? 1.2 : 0) + (m.dodges >= 10 ? .7 : 0) + (m.damage >= 2 ? .6 : 0),
      reason: m => m.dashRate >= .25 ? '你的冲刺常用来脱离缠斗，AI 用更密的飞刀封锁你的落脚点。'
        : m.closeRate >= .2 ? '你擅长在刀缝里找机会，AI 决定把落点铺得更密。'
        : '你的横向走位很勤快，AI 决定加练一轮飞刀雨。'
    },
    {
      id: 'predator', name: '猎手直觉', glyph: '瞳', tone: 'lime', max: 3,
      effect: lv => '锁定圈 +' + (lv * 12) + '%、飞刀落点 +' + (lv * 10) + '%，相关预警 −' + Math.round((1 - Math.pow(.94, lv)) * 100) + '%。',
      score: m => 1.2 + (m.damage >= 2 ? 2.8 : 0) + (m.closeRate >= .3 ? 2 : 0) + (m.dodges >= 12 ? .8 : 0),
      reason: m => m.damage >= 2 ? '你连续被命中，AI 尝到了甜头，进一步扩大锁定圈与飞刀落点。'
        : m.closeRate >= .3 ? '你爱贴着红圈游走，AI 决定扩大锁定与爆炸范围。'
        : m.dodges >= 12 ? '你的走位样本足够多，AI 校准了预判范围。'
        : '你还没露出明显破绽，AI 选择稳妥地扩大火力覆盖。'
    }
  ];
  const PERK_MAP = {};
  for (const p of PERKS) PERK_MAP[p.id] = p;
  function emptyPerks() {
    const o = {};
    for (const p of PERKS) o[p.id] = 0;
    return o;
  }

  const RANKS = [
    { min: 5200, key: 'S', title: '刀口舞王', headline: '这瓜，成精了。', line: 'AI 刀客开始怀疑瓜生了。' },
    { min: 3200, key: 'A', title: '闪避大师', headline: '刀光都追不上你。', line: '这走位，建议瓜界开班授课。' },
    { min: 1700, key: 'B', title: '脆皮新星', headline: '有点东西，但不完全有。', line: '已经很有瓜样了，再来一局？' },
    { min: 700, key: 'C', title: '惊险过关', headline: '好险，差点变果盘。', line: '刀风挺凉，但你还完好无损。' },
    { min: 0, key: 'D', title: '果汁预备役', headline: '瓜，还是没躲过。', line: '差一点就变成鲜榨的了，再试一次？' }
  ];

  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const lerp = (a, b, t) => a + (b - a) * t;
  const rand = (a, b) => a + Math.random() * (b - a);
  const pick = arr => arr[(Math.random() * arr.length) | 0];
  const mod = (v, m) => ((v % m) + m) % m;
  const easeOutCubic = t => 1 - Math.pow(1 - t, 3);
  function comboMult(combo) {
    if (combo >= 6) return 3;
    if (combo >= 4) return 2.5;
    if (combo >= 3) return 2;
    if (combo >= 2) return 1.5;
    return 1;
  }
  function weightedPick(weights) {
    let total = 0;
    for (const k in weights) total += weights[k];
    let r = Math.random() * total;
    for (const k in weights) { r -= weights[k]; if (r <= 0) return k; }
    return Object.keys(weights)[0];
  }
  function roundRectPath(c, x, y, w, h, r) {
    r = Math.max(0, Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2));
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  }
  function fillRR(c, x, y, w, h, r, fill) {
    roundRectPath(c, x, y, w, h, r);
    c.fillStyle = fill;
    c.fill();
  }
  function safeGet(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }
  function safeSet(key, val) { try { localStorage.setItem(key, val); } catch (e) { /* 忽略隐私模式等限制 */ } }
  function loadBest() {
    const fallback = { score: 0, time: 0, combo: 0 };
    try {
      const raw = safeGet(BEST_KEY);
      if (!raw) return fallback;
      const b = JSON.parse(raw);
      return {
        score: Math.max(0, Number(b.score) || 0),
        time: Math.max(0, Number(b.time) || 0),
        combo: Math.max(0, Number(b.combo) || 0)
      };
    } catch (e) { return fallback; }
  }
  function saveBest() { safeSet(BEST_KEY, JSON.stringify(G.best)); }
  function getRank(score) {
    for (const r of RANKS) if (score >= r.min) return r;
    return RANKS[RANKS.length - 1];
  }
  function preferredTouch() {
    try {
      if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) return true;
      if ('ontouchstart' in window && window.matchMedia && !window.matchMedia('(hover: hover) and (pointer: fine)').matches) return true;
    } catch (e) { /* 忽略 */ }
    return false;
  }

  /* ============================================================
   *  DOM
   * ============================================================ */
  const $ = id => document.getElementById(id);
  const app = $('app');
  const worldCanvas = $('world3d');
  const canvas = $('game');
  const ctx = canvas.getContext('2d');
  const el = {
    worldCanvas: worldCanvas,
    hud: $('hud'), hearts: $('hearts'), combo: $('combo'), comboText: $('comboText'),
    perfectMeter: $('perfectMeter'), perfectPips: $('perfectPips'),
    score: $('score'), timer: $('timer'), phaseText: $('phaseText'), pauseBtn: $('pauseBtn'),
    roundRow: $('roundRow'), roundNow: $('roundNow'), roundPips: $('roundPips'), roundEvo: $('roundEvo'), evoLeft: $('evoLeft'),
    dashBtn: $('dashBtn'),
    evolveScreen: $('evolveScreen'), evolveTitle: $('evolveTitle'), evolveSub: $('evolveSub'), evoIndex: $('evoIndex'),
    evoProfile: $('evoProfile'), evoOptions: $('evoOptions'), evolveContinueBtn: $('evolveContinueBtn'),
    hint: $('controlHint'), hintText: $('hintText'), banner: $('phaseBanner'),
    startScreen: $('startScreen'), startBtn: $('startBtn'), helpBtn: $('helpBtn'),
    bestChip: $('bestChip'), bestScore: $('bestScore'), bestTime: $('bestTime'), bestCombo: $('bestCombo'),
    pauseScreen: $('pauseScreen'), resumeBtn: $('resumeBtn'), restartPauseBtn: $('restartFromPauseBtn'), homePauseBtn: $('homeFromPauseBtn'),
    overScreen: $('overScreen'), rankBadge: $('rankBadge'), rankTitle: $('rankTitle'), overTitle: $('overTitle'), overSub: $('overSub'),
    finalScore: $('finalScore'), newBest: $('newBest'), finalTime: $('finalTime'), finalDodged: $('finalDodged'), finalCombo: $('finalCombo'),
    againBtn: $('againBtn'), homeBtn: $('homeBtn'),
    helpModal: $('helpModal'), helpCloseBtn: $('helpCloseBtn'), live: $('liveRegion')
  };
  const soundButtons = Array.from(document.querySelectorAll('.js-sound'));

  /* ============================================================
   *  全局状态
   * ============================================================ */
  const G = {
    state: 'menu',
    W: 1, H: 1, dpr: 1,
    arena: { x: 0, y: 0, w: 1, h: 1 },
    clock: 0, uiTime: 0, last: 0,
    bg: null, ambient: [],
    best: loadBest(),
    soundOn: safeGet(SOUND_KEY) !== '0',
    soundKeyTracked: false,
    helpOpen: false, lastFocus: null,
    inputMode: preferredTouch() ? 'touch' : 'mouse',
    hintVisible: false, hintUntil: 0, hintMoved: false, movedDist: 0,
    keys: new Set(),
    dragId: null, dragStart: null,
    pointer: { tx: 0, ty: 0, hasTarget: false, rawX: null, rawY: null, offX: 0, offY: 0 },
    player: {
      x: 0, y: 0, tx: 0, ty: 0, r: 36, vx: 0, vy: 0, tilt: 0, sx: 1, sy: 1,
      kick: 0, invuln: 0, speed: 0,
      dashT: 0, dashLock: 0, dashElapsed: 0, dashDist: 0, dashDirX: 0, dashDirY: -1,
      dashFromX: 0, dashFromY: 0, faceX: 0, faceY: -1, dashStartedAt: -1
    },
    hunter: { x: 0, y: 0, size: 50, nextIn: 1.65, power: 0, lastType: null },
    attacks: [], attackSeq: 0, attackCount: 0,
    stormArmed: false, stormAtRound: 0,
    round: 0, roundsSinceEvo: 0, evoCount: 0, evoDue: false, lastNovaRound: -99,
    perks: emptyPerks(), lastEvolution: null, evoOffer: [], evoChosen: null,
    block: { damage: 0, dodges: 0, closeCalls: 0, dashes: 0, perfect: 0 },
    dashCount: 0,
    particles: [], popups: [], trail: [], lastTrailT: -1,
    heartMax: START_HEART_MAX, hearts: START_HEART_MAX,
    perfectDodges: 0, perfectStreak: 0, hpUps: 0,
    score: 0, combo: 0, maxCombo: 0, dodges: 0, closeCalls: 0,
    timeAlive: 0, phase: 0, lastTenth: -1,
    hitFlash: 0, shake: 0, deathT: 0, deathBurstDone: false,
    bannerUntil: 0,
    world3d: null, world3dError: null, use3D: false,
    debugInvincible: false, debugHoldSpawn: false
  };

  /* ============================================================
   *  WebAudio 合成音效（无外部音频文件）
   * ============================================================ */
  const Sound = {
    enabled: G.soundOn, ctx: null, master: null, noiseBuf: null,
    ensure() {
      if (!this.enabled) return null;
      try {
        if (!this.ctx) {
          const AC = window.AudioContext || window.webkitAudioContext;
          if (!AC) return null;
          this.ctx = new AC();
          this.master = this.ctx.createGain();
          this.master.gain.value = 0.5;
          this.master.connect(this.ctx.destination);
        }
        if (this.ctx.state === 'suspended') {
          const pr = this.ctx.resume();
          if (pr && pr.catch) pr.catch(() => {});
        }
        return this.ctx;
      } catch (e) { return null; }
    },
    tone(o) {
      const c = this.ensure();
      if (!c) return;
      try {
        const t0 = c.currentTime + (o.delay || 0);
        const dur = Math.max(0.03, o.dur || 0.15);
        const osc = c.createOscillator();
        const g = c.createGain();
        osc.type = o.type || 'sine';
        osc.frequency.setValueAtTime(Math.max(20, o.freq || 440), t0);
        if (o.to) osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.to), t0 + dur);
        const peak = Math.max(0.0005, o.vol || 0.08);
        const attack = Math.min(dur * 0.45, o.attack || 0.008);
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(peak, t0 + attack);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        if (o.lowpass) {
          const f = c.createBiquadFilter();
          f.type = 'lowpass';
          f.frequency.setValueAtTime(o.lowpass, t0);
          osc.connect(f); f.connect(g);
        } else {
          osc.connect(g);
        }
        g.connect(this.master);
        osc.start(t0);
        osc.stop(t0 + dur + 0.05);
      } catch (e) { /* 忽略 */ }
    },
    noise(o) {
      const c = this.ensure();
      if (!c) return;
      try {
        if (!this.noiseBuf) {
          const len = Math.floor(c.sampleRate * 1.0);
          const buf = c.createBuffer(1, len, c.sampleRate);
          const d = buf.getChannelData(0);
          for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
          this.noiseBuf = buf;
        }
        const t0 = c.currentTime + (o.delay || 0);
        const dur = Math.max(0.03, o.dur || 0.15);
        const src = c.createBufferSource();
        src.buffer = this.noiseBuf;
        src.loop = true;
        const f = c.createBiquadFilter();
        f.type = o.filter || 'bandpass';
        f.frequency.setValueAtTime(Math.max(30, o.freq || 1200), t0);
        if (o.to) f.frequency.exponentialRampToValueAtTime(Math.max(30, o.to), t0 + dur);
        f.Q.value = o.q || 0.8;
        const g = c.createGain();
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(Math.max(0.0005, o.vol || 0.08), t0 + (o.attack || 0.012));
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        src.connect(f); f.connect(g); g.connect(this.master);
        src.start(t0);
        src.stop(t0 + dur + 0.05);
      } catch (e) { /* 忽略 */ }
    },
    click() { this.tone({ freq: 520, to: 760, type: 'triangle', dur: 0.07, vol: 0.05 }); },
    start() {
      this.tone({ freq: 392, to: 523, type: 'triangle', dur: 0.12, vol: 0.06 });
      this.tone({ freq: 523, to: 784, type: 'triangle', dur: 0.17, vol: 0.06, delay: 0.11 });
    },
    warning(type) {
      const base = type === 'lock' ? 460 : type === 'cross' ? 400 : type === 'spin' ? 250 : type === 'knives' ? 330 : type === 'storm' ? 200 : type === 'nova' ? 170 : 300;
      this.tone({ freq: base, to: base * 0.78, type: 'triangle', dur: 0.13, vol: 0.055 });
      this.tone({ freq: base * 1.5, to: base * 1.25, type: 'sine', dur: 0.1, vol: 0.028, delay: 0.1 });
      if (type === 'storm') {
        this.tone({ freq: base * 0.66, to: base * 0.55, type: 'sawtooth', dur: 0.28, vol: 0.045, delay: 0.02, lowpass: 700 });
        this.tone({ freq: base * 0.66, to: base * 0.55, type: 'sawtooth', dur: 0.28, vol: 0.045, delay: 0.3, lowpass: 700 });
      }
    },
    slash() {
      this.noise({ dur: 0.24, freq: 2800, to: 650, vol: 0.11, q: 0.8 });
      this.tone({ freq: 520, to: 160, type: 'triangle', dur: 0.16, vol: 0.055 });
    },
    storm() {
      this.noise({ dur: 0.4, freq: 3200, to: 500, vol: 0.12, q: 0.9 });
      this.tone({ freq: 430, to: 110, type: 'sawtooth', dur: 0.26, vol: 0.06, lowpass: 1100 });
      this.tone({ freq: 300, to: 90, type: 'triangle', dur: 0.22, vol: 0.055, delay: 0.08 });
    },
    lockBlast() {
      this.noise({ dur: 0.28, freq: 900, to: 160, vol: 0.16, filter: 'lowpass', q: 0.7 });
      this.tone({ freq: 150, to: 40, type: 'sine', dur: 0.32, vol: 0.2 });
      this.tone({ freq: 82, to: 36, type: 'triangle', dur: 0.35, vol: 0.12 });
    },
    crossLine(i) {
      const base = i ? 150 : 190;
      this.noise({ dur: 0.2, freq: 1500, to: 450, vol: 0.085, q: 0.8 });
      this.tone({ freq: base, to: base * 0.35, type: 'sawtooth', dur: 0.22, vol: 0.08, lowpass: 900 });
    },
    spinStart() {
      this.noise({ dur: 0.5, freq: 420, to: 1400, vol: 0.075, q: 1.3 });
      this.tone({ freq: 180, to: 320, type: 'sawtooth', dur: 0.35, vol: 0.035, lowpass: 900 });
    },
    knivesThrow() {
      this.noise({ dur: 0.22, freq: 400, to: 2200, vol: 0.075, q: 1.4 });
      for (let i = 0; i < 3; i++) this.tone({ freq: 880 + i * 160, to: 1300 + i * 120, type: 'triangle', dur: 0.08, vol: 0.025, delay: i * 0.09 });
    },
    knifeLand() {
      this.tone({ freq: 260, to: 90, type: 'triangle', dur: 0.07, vol: 0.035 });
    },
    hit() {
      this.noise({ dur: 0.3, freq: 700, to: 170, vol: 0.22, filter: 'lowpass', q: 0.6 });
      this.tone({ freq: 120, to: 45, type: 'sine', dur: 0.3, vol: 0.24 });
      this.tone({ freq: 310, to: 90, type: 'triangle', dur: 0.18, vol: 0.07 });
    },
    death() {
      this.hit();
      this.tone({ freq: 440, to: 70, type: 'sawtooth', dur: 0.7, vol: 0.1, delay: 0.06, lowpass: 1100 });
      this.noise({ dur: 0.4, freq: 3200, to: 500, vol: 0.1, q: 0.8, delay: 0.05 });
    },
    dodge(combo) {
      const f = 480 * Math.pow(1.055, Math.min(combo, 14));
      this.tone({ freq: f, to: f * 1.22, type: 'triangle', dur: 0.09, vol: 0.032 });
    },
    close() {
      this.tone({ freq: 1320, type: 'sine', dur: 0.1, vol: 0.055 });
      this.tone({ freq: 1760, type: 'sine', dur: 0.14, vol: 0.05, delay: 0.07 });
      this.tone({ freq: 2637, type: 'sine', dur: 0.14, vol: 0.02, delay: 0.07 });
    },
    perfect(up) {
      // 清脆的薄荷音色：完美闪避回复体力；触发上限提升时再叠一层金色上行音
      this.tone({ freq: 880, to: 1320, type: 'triangle', dur: 0.13, vol: 0.065 });
      this.tone({ freq: 1320, to: 1760, type: 'sine', dur: 0.16, vol: 0.052, delay: 0.06 });
      this.tone({ freq: 1760, to: 2637, type: 'sine', dur: 0.2, vol: 0.026, delay: 0.12 });
      if (up) {
        this.tone({ freq: 660, to: 990, type: 'triangle', dur: 0.24, vol: 0.055, delay: 0.18 });
        this.tone({ freq: 990, to: 1485, type: 'sine', dur: 0.3, vol: 0.045, delay: 0.25 });
      }
    },
    phaseUp() {
      this.tone({ freq: 330, to: 440, type: 'triangle', dur: 0.14, vol: 0.06 });
      this.tone({ freq: 440, to: 660, type: 'triangle', dur: 0.18, vol: 0.06, delay: 0.12 });
    },
    dash() {
      this.noise({ dur: 0.16, freq: 520, to: 3200, vol: 0.085, q: 1.3, attack: 0.006 });
      this.tone({ freq: 280, to: 920, type: 'sawtooth', dur: 0.14, vol: 0.045, lowpass: 2200 });
      this.tone({ freq: 880, to: 1320, type: 'triangle', dur: 0.1, vol: 0.03, delay: 0.03 });
    },
    novaCharge() {
      this.tone({ freq: 95, to: 260, type: 'sawtooth', dur: 0.7, vol: 0.055, lowpass: 720 });
      this.tone({ freq: 190, to: 420, type: 'sine', dur: 0.78, vol: 0.04, delay: 0.06 });
    },
    novaBlast() {
      this.noise({ dur: 0.62, freq: 1800, to: 90, vol: 0.19, filter: 'lowpass', q: 0.9 });
      this.tone({ freq: 110, to: 30, type: 'sine', dur: 0.65, vol: 0.26 });
      this.tone({ freq: 420, to: 58, type: 'sawtooth', dur: 0.5, vol: 0.09, lowpass: 1200 });
    },
    evolveReveal() {
      [330, 440, 554, 740].forEach((f, i) => this.tone({ freq: f, to: f * 1.08, type: 'triangle', dur: 0.2, vol: 0.05, delay: i * 0.085 }));
      this.noise({ dur: 0.3, freq: 2400, to: 700, vol: 0.03, q: 1.1, delay: 0.03 });
    },
    result(rankKey) {
      const seq = rankKey === 'S' ? [523, 659, 784, 1047] : rankKey === 'A' ? [523, 659, 784] : [440, 392, 330];
      seq.forEach((f, i) => this.tone({ freq: f, type: 'triangle', dur: 0.22, vol: 0.055, delay: i * 0.11 }));
    }
  };

  /* ============================================================
   *  DOM UI 辅助
   * ============================================================ */
  function announce(text) {
    if (!el.live) return;
    el.live.textContent = '';
    window.setTimeout(() => { el.live.textContent = text; }, 30);
  }
  function initHearts() {
    el.hearts.innerHTML = '';
    for (let i = 0; i < G.heartMax; i++) {
      const s = document.createElement('span');
      s.className = 'heart';
      s.setAttribute('aria-hidden', 'true');
      el.hearts.appendChild(s);
    }
    updateHeartsUI();
  }
  function updateHeartsUI(popFrom) {
    const kids = el.hearts.children;
    while (kids.length < G.heartMax) {
      const fresh = document.createElement('span');
      fresh.className = 'heart fresh';
      fresh.setAttribute('aria-hidden', 'true');
      el.hearts.appendChild(fresh);
    }
    for (let i = 0; i < kids.length; i++) {
      kids[i].classList.toggle('lost', i >= G.hearts);
    }
    if (typeof popFrom === 'number') {
      for (let i = Math.max(0, popFrom); i < Math.min(G.hearts, kids.length); i++) {
        const node = kids[i];
        node.classList.remove('pop');
        void node.offsetWidth;
        node.classList.add('pop');
      }
    }
    el.hearts.setAttribute('aria-label', '剩余体力 ' + G.hearts + ' / ' + G.heartMax);
  }
  function updatePerfectUI(effect) {
    if (!el.perfectMeter || !el.perfectPips) return;
    const pips = el.perfectPips.children;
    const rem = G.perfectStreak % PERFECTS_PER_UP;
    const lit = G.perfectStreak > 0 && rem === 0 ? PERFECTS_PER_UP : rem;
    for (let i = 0; i < pips.length; i++) pips[i].classList.toggle('is-on', i < lit);
    const maxed = G.heartMax >= MAX_HEART_MAX;
    el.perfectMeter.classList.toggle('is-lit', lit > 0);
    el.perfectMeter.classList.toggle('is-max', maxed);
    el.perfectMeter.classList.remove('bump', 'is-up', 'is-break');
    const state = maxed
      ? '完美闪避连击 ' + G.perfectStreak + ' 次，体力上限已满 ' + G.heartMax + ' 点'
      : '完美闪避连击 ' + G.perfectStreak + ' 次，本轮进度 ' + lit + ' / ' + PERFECTS_PER_UP + '，每连续完美闪避三次提升一点体力上限';
    el.perfectMeter.setAttribute('aria-label', state);
    if (effect) {
      void el.perfectMeter.offsetWidth;
      if (effect === 'break') el.perfectMeter.classList.add('is-break');
      else {
        el.perfectMeter.classList.add('bump');
        if (effect === 'up') el.perfectMeter.classList.add('is-up');
      }
    }
  }
  function breakPerfectStreak() {
    if (G.perfectStreak <= 0) return;
    G.perfectStreak = 0;
    updatePerfectUI('break');
  }
  function updateComboUI(reason) {
    const mult = comboMult(G.combo);
    if (G.combo <= 0) {
      el.combo.classList.remove('active');
      el.comboText.textContent = reason === 'hit' ? '连闪归零' : '连闪待命';
    } else {
      el.combo.classList.add('active');
      el.comboText.textContent = '连闪 ×' + G.combo + ' · 倍率 ×' + mult.toFixed(1);
      el.combo.setAttribute('aria-label', '连闪 ' + G.combo + ' 次，得分倍率 ' + mult.toFixed(1));
    }
  }
  function updateScoreUI() {
    el.score.textContent = String(G.score).padStart(4, '0');
  }
  function updatePhaseUI() {
    el.phaseText.textContent = PHASE_NAMES[G.phase];
    el.phaseText.className = 'phase-' + G.phase;
  }
  function initRoundUI() {
    if (!el.roundPips) return;
    el.roundPips.innerHTML = '';
    for (let i = 0; i < ROUNDS_PER_EVO; i++) {
      const dot = document.createElement('i');
      el.roundPips.appendChild(dot);
    }
  }
  function updateRoundUI() {
    if (!el.roundNow) return;
    const shown = Math.max(1, G.round);
    const done = clamp(G.roundsSinceEvo, 0, ROUNDS_PER_EVO);
    const left = Math.max(0, ROUNDS_PER_EVO - done);
    el.roundNow.textContent = String(shown);
    el.evoLeft.textContent = String(left);
    const kids = el.roundPips ? el.roundPips.children : [];
    for (let i = 0; i < kids.length; i++) {
      kids[i].classList.toggle('is-on', i < done);
      kids[i].classList.toggle('is-next', i === done && done < ROUNDS_PER_EVO);
    }
    el.roundRow.setAttribute('aria-label', '第 ' + shown + ' 轮，距 AI 进化还有 ' + left + ' 轮');
  }
  function updateHudTimer(force) {
    if (G.state === 'gameover' || G.state === 'dying') return;
    const tenth = Math.floor(G.timeAlive * 10);
    if (force || tenth !== G.lastTenth) {
      G.lastTenth = tenth;
      el.timer.textContent = (tenth / 10).toFixed(1) + 's';
    }
  }
  function updateBestChip() {
    const b = G.best;
    if (b && b.score > 0) {
      el.bestChip.hidden = false;
      el.bestScore.textContent = String(b.score);
      el.bestTime.textContent = b.time.toFixed(1) + 's';
      el.bestCombo.textContent = String(b.combo);
    } else {
      el.bestChip.hidden = true;
    }
  }
  function updateSoundUI() {
    for (const b of soundButtons) {
      b.classList.toggle('is-muted', !G.soundOn);
      b.setAttribute('aria-label', G.soundOn ? '关闭音效' : '开启音效');
      b.setAttribute('aria-pressed', G.soundOn ? 'true' : 'false');
      b.title = G.soundOn ? '音效：开' : '音效：关';
    }
  }
  function toggleSound() {
    G.soundOn = !G.soundOn;
    Sound.enabled = G.soundOn;
    safeSet(SOUND_KEY, G.soundOn ? '1' : '0');
    updateSoundUI();
    if (G.soundOn) {
      Sound.ensure();
      Sound.click();
      announce('音效已开启');
    } else {
      announce('音效已关闭');
    }
  }

  function applyHintMode() {
    const touch = G.inputMode === 'touch';
    el.hint.classList.toggle('touch', touch);
    app.dataset.input = G.inputMode;
    el.hintText.textContent = touch ? '按住拖动走位 · 点按冲刺' : '移动鼠标走位 · 空格 / 右键冲刺';
  }
  function setInputMode(mode) {
    if (mode !== 'touch' && mode !== 'mouse') return;
    if (G.inputMode === mode) return;
    G.inputMode = mode;
    // 触屏与鼠标之间切换时恢复直接跟随，避免沿用上一次冲刺留下的相对偏移
    resetMouseFollow();
    applyHintMode();
  }
  function resetMouseFollow() {
    const q = G.pointer;
    q.rawX = null; q.rawY = null; q.offX = 0; q.offY = 0;
  }
  function syncMouseFollowToTarget() {
    const q = G.pointer;
    if (q.rawX === null || q.rawY === null) return;
    q.offX = q.tx - q.rawX;
    q.offY = q.ty - q.rawY;
  }
  function applyMouseFollow(raw) {
    const q = G.pointer;
    q.rawX = raw.x; q.rawY = raw.y;
    // 冲刺途中鼠标物理坐标照常记录，但落点由冲刺决定，不能被旧光标位置拉回去
    if (G.player.dashLock > 0) return;
    q.tx = raw.x + q.offX;
    q.ty = raw.y + q.offY;
    q.hasTarget = true;
    clampPlayerTarget();
  }
  function rebaseMouseFollowAfterDash() {
    const q = G.pointer, p = G.player;
    if (G.inputMode !== 'mouse' || q.rawX === null || q.rawY === null) return;
    // 右键冲刺后光标仍在原地：把落点记为新的跟随原点，之后按鼠标位移相对跟手
    q.tx = p.x; q.ty = p.y; q.hasTarget = true;
    q.offX = p.x - q.rawX;
    q.offY = p.y - q.rawY;
  }
  function showHint(seconds) {
    G.hintVisible = true;
    G.hintUntil = G.clock + seconds;
    applyHintMode();
    el.hint.classList.add('show');
  }
  function hideHint() {
    G.hintVisible = false;
    el.hint.classList.remove('show');
  }
  function showBanner(text, sub, cls, dur) {
    el.banner.className = 'announce ' + (cls || 'lime');
    el.banner.textContent = '';
    const t = document.createElement('span');
    t.className = 'a-title';
    t.textContent = text;
    el.banner.appendChild(t);
    if (sub) {
      const s = document.createElement('span');
      s.className = 'a-sub';
      s.textContent = sub;
      el.banner.appendChild(s);
    }
    G.bannerUntil = G.clock + (dur || 1.6);
    void el.banner.offsetWidth;
    el.banner.classList.add('show');
  }
  function hideBanner() {
    G.bannerUntil = 0;
    el.banner.classList.remove('show');
  }
  function vibrate(pattern) {
    try { if (navigator.vibrate) navigator.vibrate(pattern); } catch (e) { /* 忽略 */ }
  }
  function focusSoon(node, delay) {
    window.setTimeout(() => {
      if (!node || !document.body.contains(node)) return;
      try { node.focus({ preventScroll: true }); } catch (e) { /* 忽略 */ }
    }, delay || 40);
  }

  /* ============================================================
   *  输入模式：鼠标跟随 / 触摸相对拖动 / 键盘
   * ============================================================ */
  function playerBounds() {
    const r = G.player.r, a = G.arena;
    return { minX: a.x + r, maxX: a.x + a.w - r, minY: a.y + r, maxY: a.y + a.h - r };
  }
  function clampPlayerTarget() {
    const b = playerBounds();
    G.pointer.tx = clamp(G.pointer.tx, b.minX, b.maxX);
    G.pointer.ty = clamp(G.pointer.ty, b.minY, b.maxY);
  }
  function resetDrag() {
    if (G.dragId !== null) {
      try { canvas.releasePointerCapture(G.dragId); } catch (e) { /* 忽略 */ }
    }
    G.dragId = null;
    G.dragStart = null;
  }
  function eventPoint(e) {
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }
  function onPointerDown(e) {
    if (G.state !== 'playing') return;
    if (e.pointerType === 'mouse') {
      const p = eventPoint(e);
      if (e.button === 2) {
        e.preventDefault();
        setInputMode('mouse');
        // 记录右键时的真实光标位置；落点跟随偏移在冲刺结束时重设
        G.pointer.rawX = p.x; G.pointer.rawY = p.y;
        tryDash();
        return;
      }
      if (e.button !== 0) return;
      setInputMode('mouse');
      applyMouseFollow(p);
      return;
    }
    if (G.dragId !== null) return;
    const p = eventPoint(e);
    G.dragId = e.pointerId;
    G.dragStart = { px: p.x, py: p.y, fx: G.player.x, fy: G.player.y };
    G.pointer.hasTarget = true;
    G.pointer.tx = G.player.x;
    G.pointer.ty = G.player.y;
    setInputMode('touch');
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* 忽略 */ }
    e.preventDefault();
  }
  function onPointerMove(e) {
    if (G.state !== 'playing') return;
    // 鼠标只在自己的游戏画布上接管走位；移到 HUD 按钮上时不要误把西瓜拽走
    if (e.pointerType === 'mouse' && e.target !== canvas) return;
    const p = eventPoint(e);
    if (e.pointerType === 'mouse') {
      setInputMode('mouse');
      applyMouseFollow(p);
      return;
    }
    if (G.dragId === null || e.pointerId !== G.dragId || !G.dragStart) return;
    const b = playerBounds();
    G.pointer.tx = clamp(G.dragStart.fx + (p.x - G.dragStart.px), b.minX, b.maxX);
    G.pointer.ty = clamp(G.dragStart.fy + (p.y - G.dragStart.py), b.minY, b.maxY);
    G.pointer.hasTarget = true;
    e.preventDefault();
  }
  function onPointerEnd(e) {
    if (e.pointerType === 'mouse') return;
    if (G.dragId !== null && e.pointerId === G.dragId) {
      G.dragId = null;
      G.dragStart = null;
    }
  }
  function onKeyDown(e) {
    if (G.helpOpen) {
      if (e.key === 'Escape' || e.key === 'Esc') { e.preventDefault(); closeHelp(); }
      else if (e.key === 'Tab') { e.preventDefault(); el.helpCloseBtn.focus({ preventScroll: true }); }
      return;
    }
    if (G.state === 'evolving') {
      if (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space') {
        e.preventDefault();
        if (!e.repeat) resumeFromEvolution();
      }
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === 'Space' && G.state === 'playing') {
      e.preventDefault();
      if (!e.repeat) tryDash();
      return;
    }
    if (e.code === 'KeyP' || e.key === 'Escape' || e.key === 'Esc') {
      if (G.state === 'playing') { e.preventDefault(); pauseGame(); return; }
      if (G.state === 'paused') { e.preventDefault(); resumeGame(); return; }
    }
    if (e.code === 'KeyR' && G.state === 'gameover') { e.preventDefault(); startGame(); return; }
    if ((e.code === 'Enter' || e.code === 'NumpadEnter') && G.state === 'menu' && document.activeElement === document.body) {
      e.preventDefault(); startGame(); return;
    }
    if (MOVE_CODES.has(e.code) && G.state === 'playing') {
      // 从西瓜当前位置开始累计键盘位移，避免上一次鼠标目标把瓜“拽”过去
      if (G.keys.size === 0) {
        G.pointer.tx = G.player.x;
        G.pointer.ty = G.player.y;
        G.pointer.hasTarget = true;
        syncMouseFollowToTarget();
      }
      G.keys.add(e.code);
      e.preventDefault();
    }
  }
  function onKeyUp(e) {
    G.keys.delete(e.code);
  }

  /* ============================================================
   *  玩法说明弹层
   * ============================================================ */
  function openHelp() {
    if (G.helpOpen) return;
    G.helpOpen = true;
    G.lastFocus = document.activeElement;
    el.helpModal.classList.remove('hidden');
    // 每次打开都从「活命指南」开头读起
    const scroller = el.helpModal.querySelector('.help-scroll');
    if (scroller) scroller.scrollTop = 0;
    // 等弹层从 visibility:hidden 切换为可见后再聚焦，否则部分浏览器会忽略这次聚焦
    focusSoon(el.helpCloseBtn, 40);
  }
  function closeHelp() {
    if (!G.helpOpen) return;
    G.helpOpen = false;
    el.helpModal.classList.add('hidden');
    Sound.click();
    const target = G.lastFocus && document.body.contains(G.lastFocus) ? G.lastFocus : el.helpBtn;
    G.lastFocus = null;
    try { target.focus({ preventScroll: true }); } catch (e) { /* 忽略 */ }
  }

  /* ============================================================
   *  生命周期：开始 / 暂停 / 结束 / 回首页
   * ============================================================ */
  function centerPlayer() {
    const p = G.player, a = G.arena;
    p.x = a.x + a.w / 2;
    p.y = a.y + a.h * 0.5;
    p.tx = p.x; p.ty = p.y;
  }
  function resetRoundState() {
    resetDrag();
    G.keys.clear();
    G.heartMax = START_HEART_MAX;
    G.hearts = G.heartMax;
    G.perfectDodges = 0; G.perfectStreak = 0; G.hpUps = 0;
    G.score = 0; G.combo = 0; G.maxCombo = 0; G.dodges = 0; G.closeCalls = 0;
    G.timeAlive = 0; G.phase = 0; G.lastTenth = -1;
    G.attacks = []; G.attackSeq = 0; G.attackCount = 0;
    G.stormArmed = false; G.stormAtRound = 0;
    G.round = 0; G.roundsSinceEvo = 0; G.evoCount = 0; G.evoDue = false; G.lastNovaRound = -99;
    G.perks = emptyPerks(); G.lastEvolution = null; G.evoOffer = []; G.evoChosen = null;
    G.block = { damage: 0, dodges: 0, closeCalls: 0, dashes: 0, perfect: 0 };
    G.dashCount = 0;
    G.particles = []; G.popups = []; G.trail = []; G.lastTrailT = -1;
    G.hunter.nextIn = 0.95; G.hunter.power = 0; G.hunter.lastType = null;
    G.hitFlash = 0; G.shake = 0; G.deathT = 0; G.deathBurstDone = false;
    G.hintMoved = false; G.movedDist = 0; G.hintVisible = false;
    G.debugHoldSpawn = false; G.debugInvincible = false;
    G.bannerUntil = 0;
    const p = G.player;
    p.invuln = 0; p.kick = 0; p.vx = 0; p.vy = 0; p.speed = 0; p.tilt = 0; p.sx = 1; p.sy = 1;
    p.dashT = 0; p.dashLock = 0; p.dashElapsed = DASH_DURATION; p.dashDist = 0; p.dashDirX = 0; p.dashDirY = -1; p.dashFromX = p.x; p.dashFromY = p.y; p.dashStartedAt = -1;
    p.faceX = 0; p.faceY = -1;
    if (G.world3d) {
      try { G.world3d.clearAllVisuals(); G.world3d.lastGhostAt = -1; } catch (e) { /* 3D 清理失败不影响开局 */ }
    }
    centerPlayer();
    G.pointer.tx = p.x; G.pointer.ty = p.y; G.pointer.hasTarget = false;
    resetMouseFollow();
    G.dragId = null; G.dragStart = null;
    G.inputMode = preferredTouch() ? 'touch' : 'mouse';
    applyHintMode();
    initHearts();
    updatePerfectUI();
    updateRoundUI();
  }
  function startGame() {
    if (G.helpOpen) closeHelp();
    resetRoundState();
    if (el.startScreen) el.startScreen.classList.add('hidden');
    el.pauseScreen.classList.add('hidden');
    el.overScreen.classList.add('hidden');
    if (el.evolveScreen) el.evolveScreen.classList.add('hidden');
    G.state = 'playing';
    app.dataset.state = 'playing';
    updateHunterHome();
    updateHeartsUI(); updateComboUI('idle'); updateScoreUI(); updatePhaseUI(); updateHudTimer(true); updateBestChip();
    hideBanner();
    showHint(3.4);
    showBanner('猎杀开始', '移动走位 · 缩圈合拢时冲刺', 'lime', 1.7);
    Sound.start();
    if (document.activeElement && document.activeElement !== document.body && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur();
    }
    announce('游戏开始。移动鼠标或按住拖动来操控西瓜；空格、鼠标右键或触屏冲刺按钮可冲刺，冲刺没有冷却。每十轮 AI 会自主进化一次。');
  }
  function pauseGame() {
    if (G.state !== 'playing' || G.helpOpen) return;
    G.state = 'paused';
    app.dataset.state = 'paused';
    resetDrag();
    G.keys.clear();
    cancelDash();
    resetMouseFollow();
    hideHint();
    el.pauseScreen.classList.remove('hidden');
    announce('游戏已暂停。');
    focusSoon(el.resumeBtn, 30);
  }
  function resumeGame() {
    if (G.state !== 'paused') return;
    el.pauseScreen.classList.add('hidden');
    if (el.evolveScreen) el.evolveScreen.classList.add('hidden');
    G.state = 'playing';
    app.dataset.state = 'playing';
    resetDrag();
    G.keys.clear();
    Sound.click();
    if (document.activeElement && typeof document.activeElement.blur === 'function') document.activeElement.blur();
    announce('游戏继续。');
  }
  function quitToMenu() {
    resetDrag();
    G.keys.clear();
    G.state = 'menu';
    app.dataset.state = 'menu';
    el.pauseScreen.classList.add('hidden');
    el.overScreen.classList.add('hidden');
    el.startScreen.classList.remove('hidden');
    G.attacks = []; G.particles = []; G.popups = []; G.trail = [];
    G.hitFlash = 0; G.shake = 0; G.deathT = 0;
    G.hunter.power = 0; G.hunter.nextIn = 0.95;
    G.player.invuln = 0; G.player.kick = 0; G.player.vx = 0; G.player.vy = 0; G.player.speed = 0; G.player.tilt = 0; G.player.sx = 1; G.player.sy = 1;
    G.player.dashT = 0; G.player.dashLock = 0; G.player.dashElapsed = DASH_DURATION;
    G.evoDue = false;
    centerPlayer();
    G.pointer.tx = G.player.x; G.pointer.ty = G.player.y; G.pointer.hasTarget = false;
    resetMouseFollow();
    hideHint(); hideBanner();
    updateBestChip();
    G.lastTenth = -1;
    if (el.evolveScreen) el.evolveScreen.classList.add('hidden');
    announce('已返回首页。');
    focusSoon(el.startBtn, 80);
  }
  function beginDying() {
    if (G.state !== 'playing') return;
    G.state = 'dying';
    app.dataset.state = 'dying';
    G.deathT = 0;
    G.deathBurstDone = false;
    G.player.invuln = 0;
    G.player.kick = 0.12;
    resetDrag();
    G.keys.clear();
    hideHint();
    G.hearts = 0;
    updateHeartsUI();
    spawnDeathBurst(G.player.x, G.player.y, G.player.r);
    Sound.death();
    vibrate([70, 50, 120]);
    G.shake = Math.max(G.shake, 22);
    announce('西瓜被切开了，正在结算。');
  }
  function finishGame() {
    if (G.state !== 'dying') return;
    G.state = 'gameover';
    app.dataset.state = 'gameover';
    G.deathT = Math.max(G.deathT, 1.02);
    G.player.invuln = 0;
    resetDrag();
    G.keys.clear();
    hideHint();
    const rank = getRank(G.score);
    const prev = G.best;
    const isNew = G.score > 0 && G.score > prev.score;
    if (isNew) {
      G.best = {
        score: G.score,
        time: Math.max(prev.time, G.timeAlive),
        combo: Math.max(prev.combo, G.maxCombo)
      };
      saveBest();
    }
    updateBestChip();
    el.rankBadge.textContent = rank.key;
    el.rankTitle.textContent = rank.title;
    el.overTitle.textContent = rank.headline;
    el.overSub.textContent = rank.line;
    el.finalScore.textContent = String(G.score);
    el.finalTime.textContent = G.timeAlive.toFixed(1) + 's';
    el.finalDodged.innerHTML = G.dodges + '<small> 次</small>';
    el.finalCombo.innerHTML = G.maxCombo + '<small> 连</small>';
    el.newBest.hidden = !isNew;
    el.overScreen.classList.remove('hidden');
    updateHudTimer(true);
    Sound.result(rank.key);
    vibrate(40);
    announce('本局结束。得分 ' + G.score + '，评定 ' + rank.key + ' 级，' + rank.title + '。存活 ' + G.timeAlive.toFixed(1) + ' 秒，成功闪避 ' + G.dodges + ' 次。');
    focusSoon(el.againBtn, 360);
  }

  /* ============================================================
   *  回合更新：玩家移动 / 阶段 / 出招
   * ============================================================ */
  function updateHunterHome() {
    const a = G.arena, small = isCompact();
    G.hunter.x = a.x + a.w - (small ? 48 : 72);
    G.hunter.y = a.y + (small ? 50 : 56);
    G.hunter.size = clamp(G.player.r * 1.32, 38, 58);
  }

  /* ============================================================
   * 无冷却冲刺：瞬间位移 + 短暂无敌帧
   * 空格 / 鼠标右键 / 触屏按钮触发；朝向当前走位方向，静止时沿用上次朝向。
   * 无冷却；位移结束（0.22s）后即可立刻再次冲刺。
   * ============================================================ */
  function cancelDash() {
    const p = G.player;
    p.dashT = 0;
    p.dashLock = 0;
    p.dashElapsed = DASH_DURATION;
    p.dashStartedAt = -1;
    p.tx = p.x; p.ty = p.y;
    G.pointer.tx = p.x; G.pointer.ty = p.y;
    if (el.dashBtn) el.dashBtn.classList.remove('is-pressed');
  }
  function dashDirection() {
    const p = G.player;
    let dx = 0, dy = 0;
    if (G.keys.has('KeyA') || G.keys.has('ArrowLeft')) dx -= 1;
    if (G.keys.has('KeyD') || G.keys.has('ArrowRight')) dx += 1;
    if (G.keys.has('KeyW') || G.keys.has('ArrowUp')) dy -= 1;
    if (G.keys.has('KeyS') || G.keys.has('ArrowDown')) dy += 1;
    if (!dx && !dy && G.pointer.hasTarget) {
      dx = G.pointer.tx - p.x;
      dy = G.pointer.ty - p.y;
    }
    const len = Math.hypot(dx, dy);
    if (len > 8) return { x: dx / len, y: dy / len };
    return { x: p.faceX || 0, y: p.faceY || -1 };
  }
  function tryDash() {
    const p = G.player;
    if (G.state !== 'playing' || G.helpOpen || p.dashLock > 0) return false;
    const d = dashDirection();
    p.dashDirX = d.x; p.dashDirY = d.y;
    p.faceX = d.x; p.faceY = d.y;
    p.dashFromX = p.x; p.dashFromY = p.y;
    p.dashElapsed = 0;
    p.dashDist = clamp(Math.min(G.W, G.H) * 0.34, 150, 244);
    p.dashT = DASH_DURATION;
    p.dashLock = DASH_LOCK;
    p.dashStartedAt = G.clock;
    p.invuln = Math.max(p.invuln, DASH_DURATION);
    p.kick = 0.12;
    G.dashCount++;
    G.block.dashes++;
    G.shake = Math.max(G.shake, 2.5);
    spawnSparkBurst(p.x, p.y, 12, [LIME, CREAM, MINT], 260, 0);
    Sound.dash();
    vibrate(14);
    if (el.dashBtn) {
      el.dashBtn.classList.add('is-pressed');
      window.clearTimeout(G.dashPressTimer);
      G.dashPressTimer = window.setTimeout(() => el.dashBtn.classList.remove('is-pressed'), 140);
    }
    return true;
  }

  function updatePlayer(dt) {
    const p = G.player;
    let kx = 0, ky = 0;
    if (G.keys.has('KeyA') || G.keys.has('ArrowLeft')) kx -= 1;
    if (G.keys.has('KeyD') || G.keys.has('ArrowRight')) kx += 1;
    if (G.keys.has('KeyW') || G.keys.has('ArrowUp')) ky -= 1;
    if (G.keys.has('KeyS') || G.keys.has('ArrowDown')) ky += 1;
    if (kx || ky) {
      const n = Math.hypot(kx, ky);
      const speed = clamp(Math.min(G.W, G.H) * 0.95, 420, 760);
      const b = playerBounds();
      G.pointer.hasTarget = true;
      G.pointer.tx = clamp(G.pointer.tx + (kx / n) * speed * dt, b.minX, b.maxX);
      G.pointer.ty = clamp(G.pointer.ty + (ky / n) * speed * dt, b.minY, b.maxY);
    }
    if (!G.pointer.hasTarget) { G.pointer.tx = p.x; G.pointer.ty = p.y; }
    const b = playerBounds();
    p.tx = clamp(G.pointer.tx, b.minX, b.maxX);
    p.ty = clamp(G.pointer.ty, b.minY, b.maxY);
    const ox = p.x, oy = p.y;
    p.dashT = Math.max(0, p.dashT - dt);
    const dashingNow = p.dashT > 0;
    const wasDashing = p.dashLock > 0;
    if (p.dashLock > 0) {
      // 位移与无敌帧同步持续 0.22s；结束时 dashT 与 dashLock 同时归零，可立即再冲
      p.dashElapsed = Math.min(DASH_DURATION, p.dashElapsed + dt);
      const k = easeOutCubic(clamp(p.dashElapsed / DASH_DURATION, 0, 1));
      p.x = clamp(p.dashFromX + p.dashDirX * p.dashDist * k, b.minX, b.maxX);
      p.y = clamp(p.dashFromY + p.dashDirY * p.dashDist * k, b.minY, b.maxY);
      p.tx = p.x; p.ty = p.y;
      G.pointer.tx = p.x; G.pointer.ty = p.y;
      p.dashLock = Math.max(0, p.dashLock - dt);
    } else {
      const follow = 1 - Math.exp(-dt * 19);
      p.x += (p.tx - p.x) * follow;
      p.y += (p.ty - p.y) * follow;
    }
    if (wasDashing && p.dashLock <= 0) rebaseMouseFollowAfterDash();
    p.x = clamp(p.x, b.minX, b.maxX);
    p.y = clamp(p.y, b.minY, b.maxY);
    const step = Math.max(dt, 0.001);
    const ivx = (p.x - ox) / step, ivy = (p.y - oy) / step;
    const vf = 1 - Math.exp(-dt * 14);
    p.vx += (ivx - p.vx) * vf;
    p.vy += (ivy - p.vy) * vf;
    p.speed = Math.hypot(p.vx, p.vy);
    if (!dashingNow && p.speed > 60) {
      p.faceX = p.vx / p.speed; p.faceY = p.vy / p.speed;
    }
    const targetTilt = clamp(p.vx / 1250, -0.28, 0.28);
    p.tilt += (targetTilt - p.tilt) * (1 - Math.exp(-dt * 12));
    p.kick *= Math.exp(-dt * 9);
    const stretch = Math.min(0.085, p.speed / 6200) + (dashingNow ? 0.06 : 0);
    p.sx = 1 + stretch + p.kick;
    p.sy = 1 - stretch - p.kick;
    G.movedDist += Math.hypot(p.x - ox, p.y - oy);
    if (!G.hintMoved && G.movedDist > 24) {
      G.hintMoved = true;
      G.hintUntil = Math.min(G.hintUntil, G.clock + 0.65);
    }
  }

  function updateTrail() {
    const p = G.player;
    if (G.lastTrailT < 0 || G.clock - G.lastTrailT >= 0.022) {
      G.trail.push({ x: p.x, y: p.y, t: G.clock });
      G.lastTrailT = G.clock;
    }
    while (G.trail.length && G.trail[0].t < G.clock - 0.24) G.trail.shift();
  }

  function updatePhase() {
    const np = G.timeAlive >= PHASE_AT[1] ? 2 : G.timeAlive >= PHASE_AT[0] ? 1 : 0;
    if (np > G.phase) {
      G.phase = np;
      updatePhaseUI();
      onPhaseChange(np);
    }
  }
  function onPhaseChange(phase) {
    if (phase === 1) {
      showBanner('它认真了', '节奏渐快 · 新招式陆续加入', 'mango', 1.8);
      Sound.phaseUp();
      announce('AI 刀客进入第二阶段，节奏会逐渐加快，十字斩、旋刃与飞刀将依次加入战场。');
    } else if (phase === 2) {
      G.stormArmed = false;
      G.stormAtRound = G.round + STORM_FIRST_DELAY;
      showBanner('猎杀时刻', STORM_FIRST_DELAY + ' 轮后：三重斩齐发！', 'red', 1.9);
      Sound.phaseUp();
      announce('AI 刀客进入狂暴阶段，压力会继续平缓上升。' + STORM_FIRST_DELAY + ' 轮后将是三重斩，注意三条红色预警带。');
    }
  }
  function smooth01(t) {
    t = clamp(t, 0, 1);
    return t * t * (3 - 2 * t);
  }
  // 随时间平滑上升的压力值 0→1；不再在阶段边界瞬间跳变
  function difficultyPressure() {
    const t = G.timeAlive;
    if (t <= PHASE_AT[0]) return lerp(0, 0.38, smooth01(t / PHASE_AT[0]));
    if (t <= PHASE_AT[1]) return lerp(0.38, 0.74, smooth01((t - PHASE_AT[0]) / (PHASE_AT[1] - PHASE_AT[0])));
    return lerp(0.74, 1, smooth01((t - PHASE_AT[1]) / 36));
  }
  function baseGapForTime(t) {
    // 出刀间隔连续缩短：0.90s → 0.77s → 0.63s → 0.52s（长局），不再按阶段硬切
    if (t <= PHASE_AT[0]) return lerp(0.90, 0.77, smooth01(t / PHASE_AT[0]));
    if (t <= PHASE_AT[1]) return lerp(0.77, 0.63, smooth01((t - PHASE_AT[0]) / (PHASE_AT[1] - PHASE_AT[0])));
    return lerp(0.63, 0.52, smooth01((t - PHASE_AT[1]) / 36));
  }
  function gapForPhase() {
    // v0.4：保持每波多刀的密度，用连续曲线拉长出刀间隔与预警的过渡
    let base = baseGapForTime(G.timeAlive);
    base *= Math.pow(0.85, perkLv('tempo'));
    return Math.max(0.28, base + rand(-0.05, 0.09));
  }
  function perkLv(id) {
    return G.perks && G.perks[id] ? G.perks[id] : 0;
  }
  function teleMul() {
    return Math.pow(0.92, perkLv('tempo'));
  }
  function teleTime(base, reduction) {
    return base * (1 - reduction * difficultyPressure()) * teleMul();
  }
  function updateSpawner(dt) {
    if (G.debugHoldSpawn || G.state !== 'playing') return;
    if (G.evoDue) {
      if (G.attacks.length === 0) beginEvolution();
      return;
    }
    G.hunter.nextIn -= dt;
    if (G.hunter.nextIn <= 0) {
      G.hunter.nextIn = 0;
      spawnNextWave();
      if (G.state === 'playing' && !G.evoDue) G.hunter.nextIn = gapForPhase();
    }
  }
  function waveWeights() {
    return G.phase === 0 ? { slash: 42, lock: 34, nova: 24 }
      : G.phase === 1 ? { slash: 26, lock: 20, cross: 20, spin: 12, knives: 15, nova: 7 }
      : { slash: 20, lock: 17, cross: 20, spin: 14, knives: 22, nova: 7 };
  }
  function pickWaveType(used, allowNova) {
    const w = {};
    const all = waveWeights();
    const last = used.length ? used[used.length - 1] : G.hunter.lastType;
    for (const k in all) {
      if (k === 'nova' && !allowNova) continue;
      if (ATTACK_UNLOCK_AT[k] && G.timeAlive + 1e-6 < ATTACK_UNLOCK_AT[k]) continue;
      if (k !== 'slash' && used.indexOf(k) >= 0) continue;
      if (k === 'slash' && used.filter(t => t === 'slash').length >= 2) continue;
      w[k] = all[k];
    }
    const keys = Object.keys(w);
    if (!keys.length) return 'slash';
    if (keys.length > 1 && w[last] !== undefined) delete w[last];
    return weightedPick(w);
  }
  function spawnNextWave() {
    G.round++;
    G.roundsSinceEvo++;
    // 第一轮只出一道直线斩作为起手教学，第二轮起恢复 v0.2 的双刀密度
    const count = Math.max(1, BASE_WAVE_DENSITY + perkLv('double') - (G.round === 1 ? 1 : 0));
    const types = [];
    if (G.stormArmed) {
      G.stormArmed = false;
      types.push('storm');
    } else if (G.phase === 2 && G.stormAtRound > 0 && G.round >= G.stormAtRound) {
      types.push('storm');
      G.stormAtRound = G.round + STORM_EVERY_ROUNDS;
    } else if (G.round === 1) {
      types.push('slash');
    }
    const novaLv = perkLv('nova');
    const forceEvery = Math.max(2, 4 - novaLv);
    const forcedNova = novaLv > 0 && G.round > 1 && G.round % forceEvery === 0;
    if (forcedNova) {
      const i = types.indexOf('slash');
      if (i >= 0 && types.length < count) types.splice(i, 1, 'nova');
      else if (i >= 0) types[i] = 'nova';
      else if (types.indexOf('nova') < 0 && types.length < count) types.push('nova');
    }
    let guard = 0;
    while (types.length < count && guard++ < 12) {
      const allowNova = !forcedNova && G.round > 2 && (G.round - G.lastNovaRound) >= 2 && types.indexOf('nova') < 0;
      types.push(pickWaveType(types, allowNova));
    }
    if (!types.length) types.push('slash');
    for (const t of types) spawnAttackByType(t);
    if (G.round % ROUNDS_PER_EVO === 0) G.evoDue = true;
    updateRoundUI();
    return types.slice();
  }

  function createSlash() {
    const p = G.player, a = G.arena;
    const cx = a.x + a.w / 2;
    const tele = teleTime(1.26, 0.2);
    const angle = (10 + Math.random() * 18) * (Math.random() < 0.5 ? -1 : 1) * Math.PI / 180;
    const ox = p.x + rand(-0.2, 0.2) * p.r;
    const oy = p.y + rand(-0.2, 0.2) * p.r;
    const cy = oy + Math.tan(angle) * (cx - ox);
    const halfWidth = Math.max(9, p.r * 0.26);
    const hitHalf = halfWidth + p.r * 0.58;
    const dur = 0.46, fade = 0.15;
    return {
      id: ++G.attackSeq, type: 'slash', t: 0, tele, dur, fade, total: tele + dur + fade,
      cx, lines: [{ cy, angle, dir: Math.random() < 0.5 ? -1 : 1 }],
      len: Math.hypot(a.w, a.h) + 260, halfWidth, hitHalf,
      hit: false, touched: false, margin: Infinity, seed: Math.random() * TAU
    };
  }
  function createStorm() {
    const p = G.player, a = G.arena, cx = a.x + a.w / 2;
    const tele = 1.25 * teleMul(), dur = 0.64, fade = 0.16;
    const spacing = clamp(p.r * 3.55, 104, 142);
    const low = a.y + spacing + p.r * 0.8, high = a.y + a.h - spacing - p.r * 0.8;
    const centerY = low <= high ? clamp(p.y, low, high) : a.y + a.h / 2;
    const lines = [-1, 0, 1].map((k, i) => ({ cy: centerY + k * spacing, angle: 0, dir: i % 2 === 0 ? 1 : -1 }));
    const halfWidth = Math.max(8, p.r * 0.24);
    const hitHalf = halfWidth + p.r * 0.58;
    return {
      id: ++G.attackSeq, type: 'storm', t: 0, tele, dur, fade, total: tele + dur + fade,
      cx, lines, len: Math.hypot(a.w, a.h) + 280, halfWidth, hitHalf,
      hit: false, touched: false, margin: Infinity, seed: Math.random() * TAU
    };
  }
  function createLock() {
    const p = G.player;
    const pred = perkLv('predator');
    const tele = teleTime(1.34, 0.2) * Math.pow(0.94, pred);
    const dur = 0.46, fade = 0.12;
    return {
      id: ++G.attackSeq, type: 'lock', t: 0, tele, dur, fade, total: tele + dur + fade,
      cx: p.x, cy: p.y, radius: p.r * 2.2 * (1 + 0.12 * pred),
      hit: false, touched: false, margin: Infinity, seed: Math.random() * TAU
    };
  }
  function createCross() {
    const p = G.player, a = G.arena;
    const tele = teleTime(1.24, 0.2);
    const gap = lerp(0.18, 0.14, difficultyPressure());
    const dur = 0.34, fade = 0.1;
    const hitHalf = Math.max(10, p.r * 0.27) + p.r * 0.58;
    const cx = clamp(p.x, a.x + p.r * 0.35, a.x + a.w - p.r * 0.35);
    const cy = clamp(p.y, a.y + p.r * 0.35, a.y + a.h - p.r * 0.35);
    return {
      id: ++G.attackSeq, type: 'cross', t: 0, tele, gap, dur, fade, total: tele + gap + dur + fade,
      cx, cy, hitHalf, margins: [],
      hit: false, touched: false, margin: Infinity, line1Done: false, line2Done: false, seed: Math.random() * TAU
    };
  }
  function createSpin() {
    const p = G.player, a = G.arena;
    const pace = difficultyPressure();
    const tele = teleTime(1.17, 0.2);
    const dur = lerp(2.15, 2.4, pace);
    const dir = Math.random() < 0.5 ? -1 : 1;
    const bladesLv = perkLv('blades');
    const blades = 2 + bladesLv;
    const omega = lerp(4.0, 4.7, pace) * (1 + 0.15 * bladesLv);
    const radius = p.r * 1.7;
    const toCenter = Math.atan2(a.y + a.h / 2 - p.y, a.x + a.w / 2 - p.x);
    const phi = toCenter + rand(-0.5, 0.5);
    let cx = p.x + Math.cos(phi) * radius * 0.68;
    let cy = p.y + Math.sin(phi) * radius * 0.68;
    const padX = Math.min(radius * 0.7, a.w * 0.25), padY = Math.min(radius * 0.7, a.h * 0.25);
    cx = clamp(cx, a.x + padX, a.x + a.w - padX);
    cy = clamp(cy, a.y + padY, a.y + a.h - padY);
    const playerAng = Math.atan2(p.y - cy, p.x - cx);
    const bladeHalf = Math.max(9, p.r * 0.24);
    return {
      id: ++G.attackSeq, type: 'spin', t: 0, tele, dur, fade: 0.2, total: tele + dur + 0.2,
      cx, cy, radius, start: playerAng - dir * Math.PI / 2, dir, omega, bladeHalf, blades,
      hitDist: p.r * 0.54 + bladeHalf * 0.85,
      hit: false, touched: false, margin: Infinity, seed: Math.random() * TAU
    };
  }
  function createKnives() {
    const p = G.player, a = G.arena;
    const pred = perkLv('predator'), hailLv = perkLv('hail');
    const pace = difficultyPressure();
    const tele = teleTime(1.16, 0.2) * Math.pow(0.94, pred);
    const n = 4 + (pace >= 0.86 ? 1 : 0) + hailLv * 2;
    const flight = 0.42, linger = 0.3;
    const delayStep = lerp(0.115, 0.085, clamp((pace - 0.2) / 0.8, 0, 1)) * Math.pow(0.88, hailLv);
    const hitR = p.r * 0.78 * (1 + 0.10 * pred);
    const ins = Math.max(32, p.r * 0.9);
    const minX = a.x + ins, maxX = a.x + a.w - ins, minY = a.y + ins, maxY = a.y + a.h - ins;
    const targets = [];
    let maxDelay = 0;
    for (let i = 0; i < n; i++) {
      let tx, ty;
      if (i === 0) {
        tx = p.x; ty = p.y;
      } else if (i === 1) {
        const ang = rand(0, TAU), rad = rand(0.35, 0.75) * p.r;
        tx = p.x + Math.cos(ang) * rad; ty = p.y + Math.sin(ang) * rad;
      } else {
        tx = rand(minX, Math.max(minX, maxX)); ty = rand(minY, Math.max(minY, maxY));
      }
      tx = clamp(tx, minX, maxX);
      ty = clamp(ty, minY, maxY);
      const delay = i * delayStep + rand(0, 0.045);
      maxDelay = Math.max(maxDelay, delay);
      targets.push({
        tx, ty, delay, flight,
        launchT: tele + delay, landT: tele + delay + flight,
        launched: false, landed: false
      });
    }
    return {
      id: ++G.attackSeq, type: 'knives', t: 0, tele, flight, linger, hitR,
      total: tele + maxDelay + flight + linger + 0.08,
      knives: targets, ox: G.hunter.x + rand(-6, 6), oy: G.hunter.y + rand(-4, 4),
      hit: false, touched: false, margin: Infinity, seed: Math.random() * TAU
    };
  }
  function createNova() {
    const a = G.arena;
    const lv = perkLv('nova');
    const tele = 1.35 * teleMul() * Math.pow(0.9, lv);
    const dur = 0.5, fade = 0.3;
    G.lastNovaRound = G.round;
    return {
      id: ++G.attackSeq, type: 'nova', t: 0, tele, dur, fade, total: tele + dur + fade,
      cx: a.x + a.w / 2, cy: a.y + a.h / 2, hit: false, touched: false, margin: Infinity, seed: Math.random() * TAU
    };
  }
  function spawnAttackByType(type) {
    let a = null;
    if (type === 'slash') a = createSlash();
    else if (type === 'storm') a = createStorm();
    else if (type === 'lock') a = createLock();
    else if (type === 'cross') a = createCross();
    else if (type === 'spin') a = createSpin();
    else if (type === 'knives') a = createKnives();
    else if (type === 'nova') a = createNova();
    if (!a) return null;
    G.attacks.push(a);
    G.attackCount++;
    G.hunter.lastType = type;
    G.hunter.power = 1;
    Sound.warning(type);
    return a;
  }

  /* ============================================================
   * AI 肉鸽进化：每 10 轮，AI 根据玩家这十轮的行为数据自主选择词条
   * ============================================================ */
  function renderEvolutionUI() {
    const evo = G.lastEvolution;
    if (!evo || !el.evoOptions) return;
    const chosen = PERK_MAP[evo.chosen];
    const m = evo.metrics;
    if (el.evoIndex) el.evoIndex.textContent = String(evo.index).padStart(2, '0');
    if (el.evolveTitle) el.evolveTitle.textContent = chosen.name;
    if (el.evolveSub) el.evolveSub.textContent = 'AI 从三项候选中自主选择了「' + chosen.name + '」—— 第 ' + evo.index + ' 次进化，你被分型为「' + evo.profile + '」。';
    if (el.evoProfile) {
      const items = [
        ['承伤', m.damage + ' 次'], ['闪避', m.dodges + ' 次'], ['擦边', m.closeCalls + ' 次'], ['冲刺', m.dashes + ' 次']
      ];
      el.evoProfile.innerHTML = '<span class="profile-label">' + evo.profile + '</span>' +
        items.map(it => '<span class="evo-stat">' + it[0] + ' <b>' + it[1] + '</b></span>').join('');
    }
    el.evoOptions.innerHTML = '';
    for (const id of evo.offer) {
      const p = PERK_MAP[id];
      if (!p) continue;
      const lv = G.perks[id] || 1;
      const isPick = id === evo.chosen;
      const card = document.createElement('article');
      card.className = 'evo-option' + (isPick ? ' is-chosen' : '');
      card.dataset.tone = p.tone;
      const scores = evo.scores || {};
      card.innerHTML =
        '<div class="evo-option-top"><span class="evo-icon">' + p.glyph + '</span><span class="evo-option-name">' + p.name +
        '</span><span class="evo-level">Lv.' + lv + ' / ' + p.max + '</span></div>' +
        (isPick ? '<span class="evo-picked">AI 已选择</span>' : '') +
        '<p class="evo-effect">' + p.effect(lv) + '</p>' +
        (isPick ? '<p class="evo-why">“' + evo.reason + '”</p>' : '');
      if (!isPick) card.setAttribute('aria-hidden', 'false');
      el.evoOptions.appendChild(card);
    }
  }
  function beginEvolution() {
    if (G.state !== 'playing') return;
    const m = G.block;
    const metrics = {
      damage: m.damage, dodges: m.dodges, closeCalls: m.closeCalls, dashes: m.dashes,
      closeRate: m.dodges ? m.closeCalls / m.dodges : 0,
      dashRate: m.dashes / Math.max(1, m.dodges + m.damage),
      hitRate: m.damage / Math.max(1, m.dodges + m.damage)
    };
    const profile = metrics.damage === 0 ? '完美走位 · 零承伤'
      : metrics.closeRate >= 0.25 ? '贪刀舞者 · 爱擦边'
      : metrics.dashRate >= 0.3 ? '冲刺依赖 · 极限逃生'
      : metrics.damage >= 2 ? '负重前行 · 屡败屡战'
      : '稳健型选手 · 节奏均衡';
    let pool = PERKS.filter(p => (G.perks[p.id] || 0) < p.max).map((p, i) => {
      const score = Math.round(p.score(metrics) * 100) / 100;
      return { p, i, score };
    });
    if (!pool.length) { G.evoDue = false; G.roundsSinceEvo = 0; return; }
    pool.sort((a, b) => b.score - a.score || a.i - b.i);
    const offer = pool.slice(0, 3);
    const chosen = offer[0];
    G.perks[chosen.p.id] = (G.perks[chosen.p.id] || 0) + 1;
    G.evoCount++;
    G.evoChosen = chosen.p.id;
    G.evoOffer = offer.map(o => o.p.id);
    G.lastEvolution = {
      index: G.evoCount, chosen: chosen.p.id, offer: G.evoOffer.slice(),
      level: G.perks[chosen.p.id], reason: chosen.p.reason(metrics), profile, metrics,
      scores: Object.fromEntries(pool.map(o => [o.p.id, o.score]))
    };
    G.state = 'evolving';
    app.dataset.state = 'evolving';
    cancelDash();
    resetDrag();
    G.keys.clear();
    G.pointer.hasTarget = false;
    G.pointer.tx = G.player.x; G.pointer.ty = G.player.y;
    resetMouseFollow();
    G.player.tx = G.player.x; G.player.ty = G.player.y;
    G.player.invuln = Math.max(G.player.invuln, 0.45);
    hideHint();
    hideBanner();
    renderEvolutionUI();
    el.evolveScreen.classList.remove('hidden');
    try { el.evolveScreen.scrollTop = 0; } catch (e) { /* 忽略 */ }
    Sound.evolveReveal();
    vibrate([30, 40, 70]);
    announce('第 ' + G.round + ' 轮结束，AI 自主进化。它选择了词条：' + chosen.p.name + '。' + chosen.p.reason(metrics));
    focusSoon(el.evolveContinueBtn, 420);
  }
  function resumeFromEvolution() {
    if (G.state !== 'evolving') return;
    el.evolveScreen.classList.add('hidden');
    G.state = 'playing';
    app.dataset.state = 'playing';
    G.evoDue = false;
    G.roundsSinceEvo = 0;
    G.block = { damage: 0, dodges: 0, closeCalls: 0, dashes: 0, perfect: 0 };
    G.player.dashT = 0; G.player.dashLock = 0; G.player.dashElapsed = DASH_DURATION; G.player.dashStartedAt = -1;
    G.player.tx = G.player.x; G.player.ty = G.player.y;
    G.pointer.tx = G.player.x; G.pointer.ty = G.player.y; G.pointer.hasTarget = false;
    resetMouseFollow();
    G.attacks = [];
    G.hunter.nextIn = Math.max(0.55, gapForPhase());
    updateRoundUI();
    Sound.click();
    hideHint();
    if (el.hud) el.hud.classList.remove('hud-bump');
    announce('AI 进化完成，获得词条 ' + PERK_MAP[G.evoChosen].name + '。继续逃命！');
  }

  /* ============================================================
   *  回合更新：招式判定
   * ============================================================ */
  function updateAttacks(dt, canHarm) {
    let anyDone = false;
    for (const a of G.attacks) {
      const prev = a.t;
      a.t += dt;
      stepAttack(a, prev, canHarm && G.state === 'playing');
      if (a.t >= a.total) {
        if (G.state === 'playing' && !a.hit && !a.touched) registerDodge(a);
        a.done = true;
        anyDone = true;
      }
    }
    if (anyDone) {
      G.attacks = G.attacks.filter(a => !a.done);
    }
    if (G.state === 'playing' && G.evoDue && G.attacks.length === 0) beginEvolution();
  }
  function resolveSlashHit(a) {
    const p = G.player;
    let min = Infinity;
    for (const l of a.lines) {
      const dx = p.x - a.cx, dy = p.y - l.cy;
      const dist = Math.abs(-Math.sin(l.angle) * dx + Math.cos(l.angle) * dy);
      const m = dist - a.hitHalf;
      if (m < min) min = m;
    }
    a.margin = min;
    if (min < 0) {
      a.touched = true;
      if (applyHit(false)) a.hit = true;
    }
  }
  function resolveCrossLine(a, horizontal) {
    const p = G.player;
    const m = horizontal ? Math.abs(p.y - a.cy) - a.hitHalf : Math.abs(p.x - a.cx) - a.hitHalf;
    a.margins.push(m);
    a.margin = Math.min.apply(null, a.margins);
    if (m < 0) {
      a.touched = true;
      if (!a.hit && applyHit(false)) a.hit = true;
    }
  }
  function stepAttack(a, prev, harm) {
    if (a.type === 'nova') {
      if (prev < a.tele && a.t >= a.tele && harm) {
        const p = G.player;
        const dashAge = p.dashT > 0 && p.dashStartedAt >= 0 ? G.clock - p.dashStartedAt : Infinity;
        // 只有合拢前最后 0.2 秒内起手的冲刺，才算完美闪避；更早冲刺仍可无敌躲过，但不回复体力。
        const perfect = p.dashT > 0 && dashAge <= PERFECT_DODGE_WINDOW + 1e-6;
        Sound.novaBlast();
        G.shake = Math.max(G.shake, 16);
        spawnNovaBurst(a);
        a.margin = Infinity;
        a.touched = false;
        a.perfect = false; a.healed = 0; a.maxUp = false;
        if (applyHit(false)) {
          a.hit = true; a.touched = true; a.margin = -1;
        } else if (perfect) {
          awardPerfectDodge(a);
        } else {
          // 缩圈合拢时没能卡在完美窗口内：仍躲过了伤害，但完美连击重新计数。
          breakPerfectStreak();
        }
      }
      return;
    }
    if (a.type === 'slash' || a.type === 'storm') {
      if (prev < a.tele && a.t >= a.tele && harm) {
        if (a.type === 'storm') Sound.storm(); else Sound.slash();
        G.shake = Math.max(G.shake, a.type === 'storm' ? 8 : 4);
        spawnSlashBurst(a);
        resolveSlashHit(a);
      }
      return;
    }
    if (a.type === 'lock') {
      if (prev < a.tele && a.t >= a.tele && harm) {
        Sound.lockBlast();
        G.shake = Math.max(G.shake, 6);
        spawnLockBurst(a);
        const dx = G.player.x - a.cx, dy = G.player.y - a.cy;
        a.margin = Math.hypot(dx, dy) - a.radius;
        if (a.margin < 0) {
          a.touched = true;
          if (applyHit(false)) a.hit = true;
        }
      }
      return;
    }
    if (a.type === 'cross') {
      if (prev < a.tele && a.t >= a.tele && harm) {
        a.line1Done = true;
        Sound.crossLine(0);
        G.shake = Math.max(G.shake, 5);
        spawnCrossBurst(a, true);
        resolveCrossLine(a, true);
      }
      const t2 = a.tele + a.gap;
      if (prev < t2 && a.t >= t2 && harm) {
        a.line2Done = true;
        Sound.crossLine(1);
        G.shake = Math.max(G.shake, 6);
        spawnCrossBurst(a, false);
        resolveCrossLine(a, false);
      }
      return;
    }
    if (a.type === 'spin') {
      if (prev < a.tele && a.t >= a.tele) {
        if (harm) { Sound.spinStart(); spawnSparkBurst(a.cx, a.cy, 6, [ORANGE, MANGO, CREAM], 180, 0); }
      }
      if (harm && !a.touched && a.t >= a.tele && a.t < a.tele + a.dur) {
        const e = a.t - a.tele;
        const bladeCount = a.blades || 2;
        for (let b = 0; b < bladeCount; b++) {
          const ang = a.start + b * TAU / bladeCount + a.dir * a.omega * e;
          const dx = G.player.x - (a.cx + Math.cos(ang) * a.radius);
          const dy = G.player.y - (a.cy + Math.sin(ang) * a.radius);
          const gap = Math.hypot(dx, dy) - a.hitDist;
          if (gap < a.margin) a.margin = gap;
          if (gap < 0) {
            a.touched = true;
            if (applyHit(false)) a.hit = true;
            break;
          }
        }
      }
      return;
    }
    if (a.type === 'knives') {
      if (prev < a.tele && a.t >= a.tele && harm) Sound.knivesThrow();
      for (const k of a.knives) {
        if (!k.launched && a.t >= k.launchT) k.launched = true;
        if (!k.landed && a.t >= k.landT) {
          k.landed = true;
          if (harm) {
            const dx = G.player.x - k.tx, dy = G.player.y - k.ty;
            const gap = Math.hypot(dx, dy) - a.hitR;
            if (gap < a.margin) a.margin = gap;
            if (gap < 0) {
              a.touched = true;
              spawnKnifeImpact(k, true);
              if (!a.hit && applyHit(false)) a.hit = true;
            } else {
              spawnKnifeImpact(k, false);
            }
            Sound.knifeLand();
            G.shake = Math.max(G.shake, gap < 0 ? 7 : 2);
          }
        }
      }
      return;
    }
  }

  function awardPerfectDodge(a) {
    const p = G.player;
    G.perfectDodges++;
    G.perfectStreak++;
    if (G.block) G.block.perfect = (G.block.perfect || 0) + 1;
    let healed = 0;
    if (G.hearts < G.heartMax) {
      G.hearts++;
      healed = 1;
    }
    let maxUp = false;
    if (G.perfectStreak % PERFECTS_PER_UP === 0 && G.heartMax < MAX_HEART_MAX) {
      G.heartMax++;
      G.hpUps++;
      maxUp = true;
    }
    a.perfect = true;
    a.healed = healed;
    a.maxUp = maxUp;
    a.perfectStreak = G.perfectStreak;
    // 完美闪避奖励：除回血与计数外，额外获得 0.5s 无敌（复用现有无敌计时，不新增动画/提示）
    p.invuln = Math.max(p.invuln, PERFECT_DODGE_INVULN);
    updateHeartsUI(healed ? G.hearts - 1 : undefined);
    updatePerfectUI(maxUp ? 'up' : 'gain');
    const rem = G.perfectStreak % PERFECTS_PER_UP;
    const progress = rem === 0 ? PERFECTS_PER_UP : rem;
    let sub;
    if (maxUp) sub = (healed ? '体力 +1 · ' : '') + '体力上限 +1（' + G.heartMax + '）';
    else if (G.heartMax >= MAX_HEART_MAX) sub = (healed ? '体力 +1 · ' : '') + '体力上限已满';
    else sub = (healed ? '体力 +1 · ' : '体力已满 · ') + '完美 ' + progress + '/' + PERFECTS_PER_UP;
    addPopup(p.x, p.y - p.r - 14, '完美闪避！', MINT, sub);
    spawnSparkBurst(p.x, p.y, 24, [MINT, CREAM, LIME, MANGO], 300, -36);
    Sound.perfect(maxUp);
    vibrate(maxUp ? [18, 28, 36] : 18);
  }

  function registerDodge(a) {
    if (G.state !== 'playing') return;
    const p = G.player, r = p.r;
    const base = BASE_SCORE[a.type] || 60;
    const perfect = a.type === 'nova' && !!a.perfect;
    G.dodges++;
    if (G.block) G.block.dodges++;
    G.combo++;
    G.maxCombo = Math.max(G.maxCombo, G.combo);
    const mult = comboMult(G.combo);
    const margin = typeof a.margin === 'number' ? a.margin : Infinity;
    const close = margin < r * 0.5;
    const gain = Math.round(base * mult);
    let bonus = 0;
    if (close) { bonus = Math.round(20 * mult); G.closeCalls++; if (G.block) G.block.closeCalls++; }
    G.score += gain + bonus;
    let sub;
    if (perfect) sub = a.maxUp ? '完美闪避 · 上限 +1' : (a.healed ? '完美闪避 · 体力 +1' : (G.heartMax >= MAX_HEART_MAX ? '完美闪避 · 上限已满' : '完美闪避'));
    else sub = close ? '好险！擦边加分' : (G.combo >= 2 ? '连闪 ×' + G.combo + ' · 倍率 ×' + mult.toFixed(1) : '');
    addPopup(p.x, p.y - r - 14, '+' + (gain + bonus), perfect ? MINT : (close ? MANGO : LIME), sub);
    spawnDodgeBurst(p.x, p.y, r, close);
    updateComboUI();
    updateScoreUI();
    if (!perfect) {
      if (close) Sound.close(); else Sound.dodge(G.combo);
    }
  }
  function applyHit(force) {
    if (G.state !== 'playing') return false;
    if (!force && (G.player.dashT > 0 || G.player.invuln > 0 || G.debugInvincible)) return false;
    const p = G.player;
    breakPerfectStreak();
    G.hearts = Math.max(0, G.hearts - 1);
    if (G.block) G.block.damage++;
    G.combo = 0;
    G.hitFlash = 1;
    G.shake = Math.max(G.shake, 17);
    G.player.kick = 0.2;
    spawnHitBurst(p.x, p.y, p.r);
    addPopup(p.x, p.y - p.r - 14, '被切到了！', '#ff806a', '体力 -1');
    updateHeartsUI();
    updateComboUI('hit');
    if (G.hearts <= 0) {
      G.player.invuln = 0;
      beginDying();
    } else {
      G.player.invuln = 0.95;
      Sound.hit();
      vibrate(60);
    }
    return true;
  }

  /* ============================================================
   *  粒子 / 飘字
   * ============================================================ */
  function addParticle(p) {
    if (G.particles.length >= 440) return;
    G.particles.push(p);
  }
  function addPopup(x, y, text, color, sub) {
    const a = G.arena;
    const narrow = Math.min(120, G.W * 0.3);
    const px = clamp(x, narrow, G.W - narrow);
    const py = clamp(y, a.y + 44, a.y + a.h - 78);
    G.popups.push({
      x: px, y: py, text, color: color || LIME, sub: sub || '',
      age: 0, life: 1.1, vy: -60,
      size: Math.max(21, Math.min(30, G.W * 0.022)),
      subSize: G.W <= 920 ? 12 : 13
    });
    if (G.popups.length > 10) G.popups.shift();
  }
  function spawnJuiceBurst(x, y, r, n, power) {
    for (let i = 0; i < n; i++) {
      const ang = rand(0, TAU);
      const kindRoll = i % 6;
      const kind = kindRoll === 0 ? 'seed' : kindRoll === 1 || kindRoll === 2 ? 'shard' : 'circle';
      const sp = rand(90, 440) * power;
      const life = rand(0.5, 1.05);
      addParticle({
        x: x + rand(-r * 0.55, r * 0.55), y: y + rand(-r * 0.55, r * 0.55),
        vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - rand(30, 140),
        gravity: 920, drag: 1.25, life, maxLife: life,
        rot: rand(0, TAU), vr: rand(-12, 12),
        size: kind === 'seed' ? rand(2.8, 4.8) : kind === 'shard' ? rand(4, 8) : rand(2.4, 6),
        color: kind === 'seed' ? '#16271a' : kind === 'shard' ? (Math.random() < 0.5 ? LIME : '#2f8c4a')
          : (Math.random() < 0.5 ? RED : '#ff8b75'),
        shape: kind
      });
    }
  }
  function spawnHitBurst(x, y, r) { spawnJuiceBurst(x, y, r, 30, 1); }
  function spawnDeathBurst(x, y, r) {
    spawnJuiceBurst(x, y, r, 54, 1.35);
    spawnSparkBurst(x, y, 18, [LIME, MANGO, CREAM, RED], 320, 260);
  }
  function spawnSparkBurst(x, y, n, colors, power, gravity) {
    for (let i = 0; i < n; i++) {
      const ang = rand(0, TAU);
      const sp = power * rand(0.35, 1);
      const life = rand(0.24, 0.6);
      addParticle({
        x, y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp,
        gravity: gravity || 0, drag: 1.8, life, maxLife: life,
        rot: 0, vr: 0, size: rand(1.8, 4.2),
        color: pick(colors), shape: Math.random() < 0.6 ? 'spark' : 'circle'
      });
    }
  }
  function spawnDodgeBurst(x, y, r, close) {
    spawnSparkBurst(x, y, close ? 14 : 8, close ? [LIME, MANGO, CREAM] : [LIME, CREAM], close ? 190 : 140, -60);
  }
  function spawnSlashBurst(a) {
    const isStorm = a.type === 'storm';
    for (const l of a.lines) {
      const pieces = isStorm ? 3 : 4;
      for (let k = 0; k < pieces; k++) {
        const along = rand(-0.34, 0.34) * G.arena.w;
        const px = a.cx + Math.cos(l.angle) * along;
        const py = l.cy + Math.sin(l.angle) * along;
        spawnSparkBurst(px, py, isStorm ? 3 : 4, ['#ff8b6e', '#ffc69a', CREAM], 230, 180);
      }
    }
  }
  function spawnLockBurst(a) {
    for (let i = 0; i < 18; i++) {
      const ang = i / 18 * TAU + rand(-0.1, 0.1);
      const from = a.radius * rand(0.55, 0.95);
      const life = rand(0.34, 0.58);
      addParticle({
        x: a.cx + Math.cos(ang) * from, y: a.cy + Math.sin(ang) * from,
        vx: Math.cos(ang) * rand(140, 340), vy: Math.sin(ang) * rand(140, 340),
        gravity: 80, drag: 2.2, life, maxLife: life,
        rot: 0, vr: 0, size: rand(2, 4.6),
        color: pick([ORANGE, MANGO, CREAM, RED]), shape: i % 2 ? 'spark' : 'circle'
      });
    }
  }
  function spawnCrossBurst(a, horizontal) {
    for (let k = 0; k < 4; k++) {
      let px, py;
      if (horizontal) { px = a.cx + rand(-0.4, 0.4) * G.arena.w; py = a.cy; }
      else { px = a.cx; py = a.cy + rand(-0.4, 0.4) * G.arena.h; }
      spawnSparkBurst(px, py, 5, horizontal ? [ORANGE, MANGO, CREAM] : [RED, '#ff8b6e', CREAM], 220, 140);
    }
  }
  function spawnKnifeImpact(k, hit) {
    spawnSparkBurst(k.tx, k.ty, hit ? 12 : 5, hit ? [ORANGE, MANGO, CREAM, RED] : [MANGO, ORANGE, CREAM], hit ? 240 : 130, 160);
  }
  function spawnNovaBurst(a) {
    const cx = a.cx, cy = a.cy;
    const radius = Math.min(G.arena.w, G.arena.h) * 0.37;
    for (let i = 0; i < 34; i++) {
      const ang = i / 34 * TAU;
      const px = cx + Math.cos(ang) * radius;
      const py = cy + Math.sin(ang) * radius;
      spawnSparkBurst(px, py, 2, [RED, ORANGE, MANGO, CREAM], 250, 40);
    }
    spawnSparkBurst(cx, cy, 26, [RED, MANGO, CREAM, ORANGE], 420, 60);
  }

  function updateEffects(dt) {
    G.hitFlash = Math.max(0, G.hitFlash - dt * 2.8);
    G.shake *= Math.exp(-dt * 7.5);
    if (G.shake < 0.05) G.shake = 0;
    const targetPower = G.attacks.length > 0 ? 1 : 0;
    G.hunter.power += (targetPower - G.hunter.power) * (1 - Math.exp(-dt * 7));
    const keptParticles = [];
    for (const p of G.particles) {
      p.life -= dt;
      if (p.life <= 0) continue;
      p.vy += (p.gravity || 0) * dt;
      const damp = Math.exp(-(p.drag || 0) * dt);
      p.vx *= damp; p.vy *= damp;
      p.x += p.vx * dt; p.y += p.vy * dt;
      p.rot += (p.vr || 0) * dt;
      keptParticles.push(p);
    }
    G.particles = keptParticles;
    const keptPopups = [];
    for (const p of G.popups) {
      p.age += dt;
      p.life -= dt;
      if (p.life <= 0) continue;
      p.y += p.vy * dt;
      p.vy *= Math.exp(-dt * 2.4);
      keptPopups.push(p);
    }
    G.popups = keptPopups;
  }

  /* ============================================================
   *  绘制：通用图形 / 主角西瓜 / AI 刀客
   * ============================================================ */
  function drawShadow(c, x, y, r, alpha) {
    c.save();
    c.translate(x, y + r * 0.92);
    c.scale(1, 0.3);
    const g = c.createRadialGradient(0, 0, r * 0.1, 0, 0, r);
    g.addColorStop(0, 'rgba(0,0,0,' + (0.42 * alpha) + ')');
    g.addColorStop(0.65, 'rgba(0,0,0,' + (0.24 * alpha) + ')');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = g;
    c.beginPath();
    c.arc(0, 0, r, 0, TAU);
    c.fill();
    c.restore();
  }
  function drawDrop(c, x, y, s) {
    c.save();
    c.translate(x, y);
    c.rotate(0.12);
    c.beginPath();
    c.moveTo(0, -s * 1.6);
    c.bezierCurveTo(s * 0.35, -s * 0.7, s * 0.95, -s * 0.15, s * 0.9, s * 0.35);
    c.bezierCurveTo(s * 0.8, s * 1.1, -s * 0.8, s * 1.1, -s * 0.9, s * 0.35);
    c.bezierCurveTo(-s * 0.95, -s * 0.15, -s * 0.35, -s * 0.7, 0, -s * 1.6);
    c.closePath();
    c.fillStyle = '#8ef3eb';
    c.fill();
    c.lineJoin = 'round';
    c.lineWidth = Math.max(1.4, s * 0.5);
    c.strokeStyle = INK;
    c.stroke();
    c.beginPath();
    c.arc(-s * 0.25, s * 0.3, s * 0.25, -Math.PI * 0.3, Math.PI * 0.4);
    c.strokeStyle = 'rgba(255,255,255,.78)';
    c.lineWidth = Math.max(1, s * 0.26);
    c.lineCap = 'round';
    c.stroke();
    c.restore();
  }

  function drawMelonShape(c, x, y, r, opt) {
    opt = opt || {};
    c.save();
    c.translate(x, y);
    c.globalAlpha *= opt.alpha == null ? 1 : opt.alpha;
    const t = opt.time == null ? G.clock : opt.time;
    const lw = Math.max(2, r * 0.075);
    c.lineJoin = 'round';
    c.lineCap = 'round';

    /* 叶子与瓜蒂（先画，让瓜身盖住根部） */
    c.save();
    c.translate(0, -r * 0.9);
    c.rotate(Math.sin(t * 2.2) * (opt.scared ? 0.09 : 0.055));
    c.strokeStyle = INK;
    c.fillStyle = '#2f8c4a';
    c.lineWidth = lw * 0.9;
    roundRectPath(c, -r * 0.065, -r * 0.08, r * 0.13, r * 0.26, r * 0.06);
    c.fill();
    c.stroke();
    c.beginPath();
    c.moveTo(0, 0);
    c.bezierCurveTo(-r * 0.08, -r * 0.24, -r * 0.27, -r * 0.36, -r * 0.52, -r * 0.3);
    c.bezierCurveTo(-r * 0.36, -r * 0.19, -r * 0.25, -r * 0.08, -r * 0.11, 0);
    c.closePath();
    c.fillStyle = '#c8f261';
    c.fill();
    c.stroke();
    c.beginPath();
    c.moveTo(r * 0.02, -r * 0.02);
    c.bezierCurveTo(r * 0.07, -r * 0.27, r * 0.22, -r * 0.4, r * 0.48, -r * 0.35);
    c.bezierCurveTo(r * 0.34, -r * 0.22, r * 0.25, -r * 0.09, r * 0.13, 0);
    c.closePath();
    c.fillStyle = '#9edd4a';
    c.fill();
    c.stroke();
    c.strokeStyle = 'rgba(12,20,16,.45)';
    c.lineWidth = Math.max(1.2, r * 0.035);
    c.beginPath();
    c.moveTo(-r * 0.1, -r * 0.06);
    c.quadraticCurveTo(-r * 0.25, -r * 0.16, -r * 0.38, -r * 0.26);
    c.moveTo(r * 0.14, -r * 0.07);
    c.quadraticCurveTo(r * 0.26, -r * 0.17, r * 0.36, -r * 0.29);
    c.stroke();
    c.restore();

    /* 瓜皮 */
    let g = c.createRadialGradient(-r * 0.32, -r * 0.36, r * 0.08, 0, 0, r * 1.02);
    g.addColorStop(0, '#5cbc72');
    g.addColorStop(0.55, '#2f8c4a');
    g.addColorStop(1, '#175c34');
    c.beginPath();
    c.arc(0, 0, r, 0, TAU);
    c.fillStyle = g;
    c.fill();
    c.lineWidth = Math.max(2.4, r * 0.1);
    c.strokeStyle = INK;
    c.stroke();
    /* 浅色瓜白 */
    g = c.createRadialGradient(-r * 0.3, -r * 0.34, r * 0.05, 0, 0, r * 0.88);
    g.addColorStop(0, '#dbfa96');
    g.addColorStop(0.6, '#a9e85d');
    g.addColorStop(1, '#7dca43');
    c.beginPath();
    c.arc(0, 0, r * 0.865, 0, TAU);
    c.fillStyle = g;
    c.fill();
    c.lineWidth = Math.max(1.6, r * 0.06);
    c.strokeStyle = INK;
    c.stroke();
    /* 红瓤 */
    g = c.createRadialGradient(-r * 0.26, -r * 0.3, r * 0.04, 0, 0, r * 0.78);
    g.addColorStop(0, '#ff9c88');
    g.addColorStop(0.5, '#ff6660');
    g.addColorStop(1, '#ea4350');
    c.beginPath();
    c.arc(0, 0, r * 0.75, 0, TAU);
    c.fillStyle = g;
    c.fill();
    c.lineWidth = Math.max(1.6, r * 0.055);
    c.strokeStyle = INK;
    c.stroke();
    /* 高光弧 */
    c.beginPath();
    c.arc(0, 0, r * 0.64, Math.PI * 1.08, Math.PI * 1.44);
    c.strokeStyle = 'rgba(255,247,235,.28)';
    c.lineWidth = r * 0.075;
    c.lineCap = 'round';
    c.stroke();

    /* 瓜子 */
    const seed = (sx, sy, rot, rx, ry) => {
      c.save();
      c.translate(sx * r, sy * r);
      c.rotate(rot);
      c.beginPath();
      c.ellipse(0, 0, rx * r, ry * r, 0, 0, TAU);
      c.fillStyle = INK;
      c.fill();
      c.restore();
    };
    seed(-0.575, -0.03, 0.22, 0.035, 0.062);
    seed(0.575, -0.03, -0.22, 0.035, 0.062);
    seed(-0.44, -0.43, 0.65, 0.03, 0.052);
    seed(0.44, -0.43, -0.65, 0.03, 0.052);
    seed(-0.52, 0.36, -0.55, 0.028, 0.05);
    seed(0.52, 0.36, 0.55, 0.028, 0.05);

    /* 腮红 */
    c.fillStyle = 'rgba(255,212,90,.8)';
    c.beginPath();
    c.ellipse(-r * 0.47, r * 0.185, r * 0.105, r * 0.052, 0, 0, TAU);
    c.fill();
    c.beginPath();
    c.ellipse(r * 0.47, r * 0.185, r * 0.105, r * 0.052, 0, 0, TAU);
    c.fill();

    /* 眼睛：看向 AI 刀客 */
    const lx = clamp(opt.lookX || 0, -1, 1), ly = clamp(opt.lookY || 0, -1, 1);
    const ey = -r * 0.065;
    const px = lx * r * 0.052, py = ly * r * 0.045 + r * 0.02;
    c.lineWidth = Math.max(1.8, r * 0.052);
    c.strokeStyle = INK;
    c.fillStyle = '#fff8ea';
    c.beginPath();
    c.ellipse(-r * 0.275, ey, r * 0.172, r * 0.205, 0, 0, TAU);
    c.fill();
    c.stroke();
    c.beginPath();
    c.ellipse(r * 0.275, ey, r * 0.172, r * 0.205, 0, 0, TAU);
    c.fill();
    c.stroke();
    c.fillStyle = INK;
    c.beginPath();
    c.ellipse(-r * 0.275 + px, ey + py, r * 0.075, r * 0.092, 0, 0, TAU);
    c.fill();
    c.beginPath();
    c.ellipse(r * 0.275 + px, ey + py, r * 0.075, r * 0.092, 0, 0, TAU);
    c.fill();
    c.fillStyle = '#ffffff';
    c.beginPath();
    c.arc(-r * 0.275 + px - r * 0.026, ey + py - r * 0.032, r * 0.026, 0, TAU);
    c.fill();
    c.beginPath();
    c.arc(r * 0.275 + px - r * 0.026, ey + py - r * 0.032, r * 0.026, 0, TAU);
    c.fill();
    /* 紧张的眉毛 */
    c.strokeStyle = INK;
    c.lineWidth = Math.max(2.2, r * 0.06);
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(-r * 0.45, -r * 0.31);
    c.lineTo(-r * 0.17, -r * 0.225);
    c.moveTo(r * 0.45, -r * 0.31);
    c.lineTo(r * 0.17, -r * 0.225);
    c.stroke();
    /* 嘴巴 */
    if (opt.scared) {
      c.fillStyle = INK;
      c.beginPath();
      c.ellipse(0, r * 0.29, r * 0.078, r * 0.098, 0, 0, TAU);
      c.fill();
      c.fillStyle = '#ff8b86';
      c.beginPath();
      c.ellipse(0, r * 0.323, r * 0.038, r * 0.03, 0, 0, TAU);
      c.fill();
    } else {
      c.beginPath();
      c.moveTo(-r * 0.085, r * 0.26);
      c.quadraticCurveTo(0, r * 0.345, r * 0.085, r * 0.26);
      c.strokeStyle = INK;
      c.lineWidth = Math.max(2.2, r * 0.055);
      c.lineCap = 'round';
      c.stroke();
    }
    /* 汗滴 */
    const bob = Math.sin(t * 3.1 + (opt.phase || 0)) * r * 0.022;
    drawDrop(c, r * 0.84, -r * 0.68 + bob, r * 0.105);
    c.restore();
  }

  function drawPlayer(c) {
    const p = G.player;
    if (!p.r) return;
    if (G.state === 'dying' || G.state === 'gameover') {
      const r = p.r;
      const prog = clamp(G.deathT / 0.82, 0, 1);
      const ease = 1 - Math.pow(1 - prog, 2.2);
      drawShadow(c, p.x, p.y + ease * ease * r * 1.8, r * 1.15, 0.26 * (1 - ease * 0.55));
      for (const sign of [-1, 1]) {
        const dx = sign * ease * r * 1.12, dy = ease * ease * r * 2.25, rot = sign * ease * 0.72;
        c.save();
        c.translate(p.x + dx, p.y + dy);
        c.rotate(rot);
        c.beginPath();
        if (sign < 0) c.rect(-r * 2.05, -r * 2.1, r * 2.05, r * 4.2);
        else c.rect(0, -r * 2.1, r * 2.05, r * 4.2);
        c.clip();
        drawMelonShape(c, 0, 0, r, { scared: true, lookX: -sign * 0.35, lookY: 0, time: G.clock });
        c.restore();
        if (ease < 0.93) {
          c.save();
          c.translate(p.x + dx, p.y + dy);
          c.rotate(rot);
          c.strokeStyle = 'rgba(255,247,230,' + (0.92 - ease * 0.85) + ')';
          c.lineWidth = Math.max(2, r * 0.075);
          c.lineCap = 'round';
          c.beginPath();
          c.moveTo(0, -r * 0.84);
          c.lineTo(0, r * 0.84);
          c.stroke();
          c.restore();
        }
      }
      return;
    }
    const inv = p.invuln > 0;
    const alpha = inv ? 0.54 + 0.46 * Math.abs(Math.sin(G.clock * 30)) : 1;
    drawShadow(c, p.x, p.y, p.r, 0.36 * alpha);
    const dx = G.hunter.x - p.x, dy = G.hunter.y - p.y;
    const d = Math.hypot(dx, dy) || 1;
    const scared = G.attacks.length > 0 || G.hearts <= 1;
    c.save();
    c.translate(p.x, p.y);
    c.rotate(p.tilt);
    c.scale(p.sx, p.sy);
    drawMelonShape(c, 0, 0, p.r, {
      alpha, lookX: dx / d, lookY: dy / d, scared, time: G.clock
    });
    c.restore();
    if (inv && G.state === 'playing') {
      c.save();
      c.strokeStyle = 'rgba(200,242,97,' + (0.24 + 0.22 * Math.abs(Math.sin(G.clock * 24))) + ')';
      c.lineWidth = 2;
      c.setLineDash([4, 7]);
      c.beginPath();
      c.arc(p.x, p.y, p.r * 1.42, 0, TAU);
      c.stroke();
      c.restore();
    }
  }

  function drawTrail(c) {
    if (G.trail.length < 2) return;
    c.save();
    for (const t of G.trail) {
      const age = G.clock - t.t;
      const u = clamp(1 - age / 0.24, 0, 1);
      if (u <= 0) continue;
      c.globalAlpha = u * 0.11;
      c.fillStyle = LIME;
      c.beginPath();
      c.arc(t.x, t.y, G.player.r * (0.86 + 0.1 * u), 0, TAU);
      c.fill();
    }
    c.restore();
  }

  function drawPill(c, text, x, y, o) {
    o = o || {};
    const size = o.size || 11;
    c.save();
    c.font = (o.weight || 700) + ' ' + size + 'px ' + FONT_UI;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    const w = c.measureText(text).width + (o.padX == null ? 12 : o.padX) * 2;
    const h = size + (o.padY == null ? 6 : o.padY) * 2;
    roundRectPath(c, x - w / 2, y - h / 2, w, h, h / 2);
    c.fillStyle = o.bg || 'rgba(9,17,13,.84)';
    c.fill();
    if (o.stroke) {
      c.strokeStyle = o.stroke;
      c.lineWidth = 1;
      c.stroke();
    }
    c.fillStyle = o.color || CREAM;
    c.fillText(text, x, y + size * 0.04);
    c.restore();
  }

  function drawHunter(c) {
    const h = G.hunter;
    const size = h.size || 48;
    const s = size / 58;
    const small = isCompact();
    const bob = Math.sin(G.clock * 2.2) * 2.4;
    const power = clamp(h.power, 0, 1);
    const hx = h.x, hy = h.y + bob;
    const p = G.player;
    const lx = clamp((p.x - hx) / 150, -1, 1), ly = clamp((p.y - (hy + 4)) / 150, -1, 1);
    c.save();
    c.translate(hx, hy);
    c.scale(s, s);
    /* 背后红光 */
    let g = c.createRadialGradient(0, 0, 4, 0, 0, 56);
    g.addColorStop(0, 'rgba(255,93,71,' + (0.13 + 0.1 * power) + ')');
    g.addColorStop(1, 'rgba(255,93,71,0)');
    c.fillStyle = g;
    c.beginPath();
    c.arc(0, 0, 56, 0, TAU);
    c.fill();
    /* 旋转的锁定环 */
    c.save();
    c.rotate(G.clock * (0.45 + power * 1.6));
    c.strokeStyle = 'rgba(255,' + Math.round(125 + power * 40) + ',' + Math.round(95 + power * 30) + ',' + (0.32 + 0.42 * power) + ')';
    c.lineWidth = 1.6;
    c.setLineDash([5, 7]);
    c.beginPath();
    c.arc(0, 0, 38, 0, TAU);
    c.stroke();
    c.restore();
    /* 两侧小刀耳 */
    for (const sign of [-1, 1]) {
      c.save();
      c.translate(sign * 27, -2);
      c.rotate(sign * (0.28 + (sign > 0 ? Math.sin(G.clock * 3.2) * 0.05 + power * 0.2 : 0)));
      roundRectPath(c, -3.5, -13, 7, 25, 3.2);
      c.fillStyle = '#e1ece6';
      c.fill();
      c.strokeStyle = INK;
      c.lineWidth = 3;
      c.stroke();
      c.beginPath();
      c.moveTo(0, 4);
      c.lineTo(0, 7);
      c.strokeStyle = RED;
      c.lineWidth = 2;
      c.stroke();
      c.restore();
    }
    /* 天线 */
    c.strokeStyle = INK;
    c.lineWidth = 4;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(0, -23);
    c.quadraticCurveTo(2, -32, 7, -35);
    c.stroke();
    if (power > 0.05) {
      c.fillStyle = 'rgba(255,93,71,' + (0.25 + 0.2 * Math.sin(G.clock * 10)) + ')';
      c.beginPath();
      c.arc(7, -36, 10, 0, TAU);
      c.fill();
    }
    c.beginPath();
    c.arc(7, -36, 4.2, 0, TAU);
    c.fillStyle = power > 0.05 ? '#ff5d47' : '#ffd45a';
    c.fill();
    c.strokeStyle = INK;
    c.lineWidth = 2.5;
    c.stroke();
    /* 机身 */
    g = c.createLinearGradient(-26, -25, 20, 28);
    g.addColorStop(0, '#3a594b');
    g.addColorStop(0.5, '#213a2e');
    g.addColorStop(1, '#11241b');
    roundRectPath(c, -25, -24, 50, 48, 17);
    c.fillStyle = g;
    c.fill();
    c.strokeStyle = INK;
    c.lineWidth = 3;
    c.stroke();
    c.strokeStyle = 'rgba(255,243,214,.2)';
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(-15, -18);
    c.quadraticCurveTo(0, -21, 15, -18);
    c.stroke();
    /* 面罩 */
    roundRectPath(c, -18, -10, 36, 19, 9);
    c.fillStyle = '#07110b';
    c.fill();
    c.strokeStyle = 'rgba(255,93,71,' + (0.35 + 0.35 * power) + ')';
    c.lineWidth = 1.5;
    c.stroke();
    c.save();
    roundRectPath(c, -18, -10, 36, 19, 9);
    c.clip();
    g = c.createLinearGradient(-18, 0, 18, 0);
    g.addColorStop(0, 'rgba(255,93,71,.04)');
    g.addColorStop(0.5, 'rgba(255,93,71,' + (0.16 + 0.16 * power) + ')');
    g.addColorStop(1, 'rgba(255,93,71,.04)');
    c.fillStyle = g;
    c.fillRect(-18, -10, 36, 19);
    const ex = lx * 4.5, ey = ly * 2.2;
    c.shadowColor = '#ff5d47';
    c.shadowBlur = 8 + 6 * power;
    c.fillStyle = '#ff6a55';
    c.beginPath();
    c.ellipse(-8 + ex, ey, 4.4, 5, 0, 0, TAU);
    c.fill();
    c.beginPath();
    c.ellipse(8 + ex, ey, 4.4, 5, 0, 0, TAU);
    c.fill();
    c.shadowBlur = 0;
    c.fillStyle = '#ffe7d9';
    c.beginPath();
    c.arc(-8 + ex - 1.4, ey - 1.6, 1.4, 0, TAU);
    c.fill();
    c.beginPath();
    c.arc(8 + ex - 1.4, ey - 1.6, 1.4, 0, TAU);
    c.fill();
    c.restore();
    /* 出音孔 */
    c.fillStyle = 'rgba(255,243,214,.28)';
    for (let i = -1; i <= 1; i++) {
      c.beginPath();
      c.arc(i * 5, 20, 1.5, 0, TAU);
      c.fill();
    }
    c.restore();
    drawPill(c, 'AI 刀客', hx, hy + size * 0.68 + 15, {
      size: small ? 9.5 : 11, padX: 8, padY: 4, bg: 'rgba(8,15,11,.8)',
      stroke: 'rgba(255,93,71,' + (0.22 + 0.32 * power) + ')', color: '#ffe4d4'
    });
  }

  /* ============================================================
   *  绘制：招式预警与刀光特效
   * ============================================================ */
  function drawHazardBand(c, x, y, w, h, r, rgb, prog, t) {
    c.save();
    roundRectPath(c, x, y, w, h, r);
    c.fillStyle = 'rgba(' + rgb + ',' + (0.055 + 0.07 * prog) + ')';
    c.fill();
    c.save();
    roundRectPath(c, x, y, w, h, r);
    c.clip();
    c.strokeStyle = 'rgba(' + rgb + ',' + (0.105 + 0.06 * prog) + ')';
    c.lineWidth = Math.min(11, h * 0.3);
    const step = 36;
    const off = mod(t * 46, step);
    for (let sx = x - h - step + off; sx < x + w + h; sx += step) {
      c.beginPath();
      c.moveTo(sx, y + h + 6);
      c.lineTo(sx + h + 14, y - 6);
      c.stroke();
    }
    c.restore();
    const lw = 1.5;
    c.strokeStyle = 'rgba(' + rgb + ',' + (0.42 + 0.3 * prog) + ')';
    c.lineWidth = lw;
    c.setLineDash([12, 8]);
    c.lineDashOffset = -t * 48;
    c.beginPath();
    c.moveTo(x + 5, y + lw * 0.5 + 0.5);
    c.lineTo(x + w - 5, y + lw * 0.5 + 0.5);
    c.moveTo(x + 5, y + h - lw * 0.5 - 0.5);
    c.lineTo(x + w - 5, y + h - lw * 0.5 - 0.5);
    c.stroke();
    c.setLineDash([]);
    const pulse = prog > 0.8 ? Math.sin((prog - 0.8) / 0.2 * Math.PI) * 0.55 : 0;
    c.strokeStyle = 'rgba(255,238,222,' + (0.36 + 0.3 * prog + pulse * 0.25) + ')';
    c.lineWidth = 1.6 + pulse * 1.8;
    if (pulse > 0) {
      c.shadowColor = 'rgba(' + rgb + ',.95)';
      c.shadowBlur = 16 * pulse;
    }
    c.beginPath();
    c.moveTo(x + 10, y + h / 2);
    c.lineTo(x + w - 10, y + h / 2);
    c.stroke();
    c.shadowBlur = 0;
    c.restore();
  }

  function drawSlashWarn(c, atk) {
    const prog = clamp(atk.t / atk.tele, 0, 1);
    for (const l of atk.lines) {
      c.save();
      c.translate(atk.cx, l.cy);
      c.rotate(l.angle);
      drawHazardBand(c, -atk.len / 2, -atk.hitHalf, atk.len, atk.hitHalf * 2,
        Math.min(atk.hitHalf, 20), '255,93,71', prog, atk.t);
      c.restore();
    }
    if (atk.type === 'storm') {
      const top = Math.min.apply(null, atk.lines.map(l => l.cy - atk.hitHalf));
      drawPill(c, '三重斩', clamp(atk.cx, 64, G.W - 64),
        clamp(top - 21, G.arena.y + 18, G.arena.y + G.arena.h - 22), {
          size: 11, padX: 13, bg: 'rgba(255,93,71,.93)', color: '#1d0f0b',
          stroke: 'rgba(255,243,214,.28)'
        });
    }
  }

  function drawLockWarn(c, atk) {
    const R = atk.radius;
    const prog = clamp(atk.t / atk.tele, 0, 1);
    const pul = prog > 0.8 ? Math.sin((prog - 0.8) / 0.2 * Math.PI * 0.5) : 0;
    c.save();
    c.translate(atk.cx, atk.cy);
    let g = c.createRadialGradient(0, 0, R * 0.1, 0, 0, R);
    g.addColorStop(0, 'rgba(255,93,71,' + (0.025 + 0.035 * prog) + ')');
    g.addColorStop(0.78, 'rgba(255,93,71,' + (0.06 + 0.05 * prog) + ')');
    g.addColorStop(1, 'rgba(255,93,71,' + (0.13 + 0.1 * prog) + ')');
    c.fillStyle = g;
    c.beginPath();
    c.arc(0, 0, R, 0, TAU);
    c.fill();
    c.fillStyle = 'rgba(255,93,71,' + (0.055 + 0.055 * prog) + ')';
    c.beginPath();
    c.arc(0, 0, R * prog, 0, TAU);
    c.fill();
    c.strokeStyle = 'rgba(255,190,165,' + (0.45 + 0.3 * prog) + ')';
    c.lineWidth = 1.6;
    c.setLineDash([7, 7]);
    c.lineDashOffset = atk.t * 30;
    c.beginPath();
    c.arc(0, 0, R, 0, TAU);
    c.stroke();
    c.setLineDash([]);
    c.strokeStyle = RED;
    c.lineWidth = 4;
    c.lineCap = 'round';
    c.shadowColor = 'rgba(255,93,71,.85)';
    c.shadowBlur = 10 + 12 * pul;
    c.beginPath();
    c.arc(0, 0, R, -Math.PI / 2, -Math.PI / 2 + TAU * prog);
    c.stroke();
    c.shadowBlur = 0;
    c.save();
    c.rotate((1 - prog) * 1.1);
    const s = R * 0.42, arm = s * 0.34;
    c.strokeStyle = 'rgba(255,243,214,' + (0.5 + 0.3 * prog) + ')';
    c.lineWidth = 2.2;
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
      c.beginPath();
      c.moveTo(sx * s, sy * (s - arm));
      c.lineTo(sx * s, sy * s);
      c.lineTo(sx * (s - arm), sy * s);
      c.stroke();
    }
    c.restore();
    c.strokeStyle = 'rgba(255,243,214,.72)';
    c.lineWidth = 1.5;
    c.beginPath();
    c.moveTo(-7, 0); c.lineTo(7, 0);
    c.moveTo(0, -7); c.lineTo(0, 7);
    c.stroke();
    c.beginPath();
    c.arc(0, 0, 3, 0, TAU);
    c.fillStyle = RED;
    c.fill();
    c.restore();
    drawPill(c, '锁定斩', clamp(atk.cx, 60, G.W - 60),
      clamp(atk.cy - R - 19, G.arena.y + 16, G.arena.y + G.arena.h - 18), {
        size: 11, bg: 'rgba(9,17,13,.86)', stroke: 'rgba(255,93,71,.55)', color: '#ffb6a5'
      });
  }

  function drawCrossWarn(c, atk) {
    const ar = G.arena;
    let any = false;
    if (atk.t < atk.tele) {
      any = true;
      const prog = clamp(atk.t / atk.tele, 0, 1);
      drawHazardBand(c, ar.x, atk.cy - atk.hitHalf, ar.w, atk.hitHalf * 2, Math.min(atk.hitHalf, 16),
        '255,173,77', prog, atk.t);
    }
    const t2 = atk.tele + atk.gap;
    if (atk.t < t2) {
      any = true;
      const prog = clamp(atk.t / t2, 0, 1);
      drawHazardBand(c, atk.cx - atk.hitHalf, ar.y, atk.hitHalf * 2, ar.h, Math.min(atk.hitHalf, 16),
        '255,93,71', prog, atk.t);
    }
    if (any) {
      drawPill(c, '十字斩', clamp(atk.cx, 62, G.W - 62),
        clamp(atk.cy - atk.hitHalf - 21, ar.y + 18, ar.y + ar.h - 20), {
          size: 11, bg: 'rgba(9,17,13,.86)', stroke: 'rgba(255,212,90,.42)', color: '#ffe0a0'
        });
    }
  }

  function drawSpinBlade(c, x, y, angle, size, dir, alpha, glow) {
    if (alpha <= 0.002) return;
    c.save();
    c.translate(x, y);
    c.rotate(angle + dir * Math.PI / 2);
    c.globalAlpha *= clamp(alpha, 0, 1);
    const L = size * 1.75, W = size * 0.78;
    if (glow) {
      c.shadowColor = 'rgba(255,140,70,.9)';
      c.shadowBlur = 14;
    }
    c.beginPath();
    c.moveTo(L, 0);
    c.quadraticCurveTo(L * 0.25, -W, -L * 0.85, -W * 0.55);
    c.quadraticCurveTo(-L * 0.35, -W * 0.15, -L * 0.55, 0);
    c.quadraticCurveTo(-L * 0.35, W * 0.15, -L * 0.85, W * 0.55);
    c.quadraticCurveTo(L * 0.25, W, L, 0);
    c.closePath();
    const g = c.createLinearGradient(-L, 0, L, 0);
    g.addColorStop(0, '#ff5a3d');
    g.addColorStop(0.5, '#ffb44d');
    g.addColorStop(1, '#fff6dd');
    c.fillStyle = g;
    c.fill();
    c.shadowBlur = 0;
    c.strokeStyle = '#2b110b';
    c.lineWidth = 2;
    c.lineJoin = 'round';
    c.stroke();
    c.beginPath();
    c.moveTo(L * 0.55, 0);
    c.lineTo(-L * 0.45, 0);
    c.strokeStyle = 'rgba(255,255,255,.65)';
    c.lineWidth = Math.max(1, size * 0.15);
    c.lineCap = 'round';
    c.stroke();
    c.restore();
  }

  function drawSpinWarn(c, atk) {
    const prog = clamp(atk.t / atk.tele, 0, 1);
    const R = atk.radius, hd = atk.hitDist;
    c.save();
    c.translate(atk.cx, atk.cy);
    c.beginPath();
    c.arc(0, 0, R + hd, 0, TAU);
    c.arc(0, 0, Math.max(0, R - hd), 0, TAU, true);
    c.fillStyle = 'rgba(255,173,77,' + (0.055 + 0.045 * prog) + ')';
    c.fill('evenodd');
    c.strokeStyle = 'rgba(255,212,90,' + (0.42 + 0.32 * prog) + ')';
    c.lineWidth = 1.7;
    c.setLineDash([9, 9]);
    c.lineDashOffset = -atk.t * 48 * atk.dir;
    c.beginPath();
    c.arc(0, 0, R, 0, TAU);
    c.stroke();
    c.setLineDash([]);
    const hubR = Math.max(8, G.player.r * 0.25);
    c.fillStyle = 'rgba(13,24,18,.9)';
    c.beginPath();
    c.arc(0, 0, hubR + 6, 0, TAU);
    c.fill();
    c.strokeStyle = 'rgba(255,173,77,.45)';
    c.lineWidth = 1.6;
    c.stroke();
    c.strokeStyle = ORANGE;
    c.lineWidth = 3.4;
    c.lineCap = 'round';
    c.shadowColor = ORANGE;
    c.shadowBlur = 10;
    c.beginPath();
    c.arc(0, 0, hubR + 6, -Math.PI / 2, -Math.PI / 2 + TAU * prog);
    c.stroke();
    c.shadowBlur = 0;
    for (let b = 0; b < 2; b++) {
      const ang = atk.start + b * Math.PI;
      drawSpinBlade(c, Math.cos(ang) * R, Math.sin(ang) * R, ang, atk.bladeHalf, atk.dir,
        0.58 + 0.36 * prog, true);
    }
    c.restore();
    drawPill(c, '旋刃风暴', clamp(atk.cx, 68, G.W - 68),
      clamp(atk.cy - R - 23, G.arena.y + 18, G.arena.y + G.arena.h - 20), {
        size: 11, bg: 'rgba(9,17,13,.86)', stroke: 'rgba(255,173,77,.5)', color: '#ffdca4'
      });
  }

  function drawKnifeGround(c, atk) {
    const R = atk.hitR;
    for (const k of atk.knives) {
      if (!k.landed) {
        const prog = clamp(atk.t / k.landT, 0, 1);
        c.save();
        c.translate(k.tx, k.ty);
        const g = c.createRadialGradient(0, 0, 0, 0, 0, R);
        g.addColorStop(0, 'rgba(255,173,77,' + (0.035 + 0.03 * prog) + ')');
        g.addColorStop(0.72, 'rgba(255,173,77,' + (0.06 + 0.05 * prog) + ')');
        g.addColorStop(1, 'rgba(255,93,71,' + (0.14 + 0.08 * prog) + ')');
        c.fillStyle = g;
        c.beginPath();
        c.arc(0, 0, R, 0, TAU);
        c.fill();
        c.strokeStyle = 'rgba(255,212,150,' + (0.38 + 0.3 * prog) + ')';
        c.lineWidth = 1.5;
        c.setLineDash([5, 6]);
        c.lineDashOffset = -atk.t * 36;
        c.beginPath();
        c.arc(0, 0, R, 0, TAU);
        c.stroke();
        c.setLineDash([]);
        c.strokeStyle = 'rgba(255,173,77,.95)';
        c.lineWidth = 3;
        c.lineCap = 'round';
        c.shadowColor = 'rgba(255,173,77,.8)';
        c.shadowBlur = 8;
        c.beginPath();
        c.arc(0, 0, R, -Math.PI / 2, -Math.PI / 2 + TAU * prog);
        c.stroke();
        c.shadowBlur = 0;
        c.strokeStyle = 'rgba(255,243,214,' + (0.48 + 0.35 * prog) + ')';
        c.lineWidth = 2;
        c.beginPath();
        c.moveTo(-4.5, 0); c.lineTo(4.5, 0);
        c.moveTo(0, -4.5); c.lineTo(0, 4.5);
        c.stroke();
        c.restore();
      } else {
        const e = atk.t - k.landT;
        if (e >= 0 && e < atk.linger) {
          const u = clamp(e / atk.linger, 0, 1);
          c.save();
          c.strokeStyle = 'rgba(255,200,140,' + ((1 - u) * 0.55) + ')';
          c.lineWidth = 2.5 * (1 - u) + 1;
          c.beginPath();
          c.arc(k.tx, k.ty, R * (1 + 0.45 * u), 0, TAU);
          c.stroke();
          c.fillStyle = 'rgba(255,173,77,' + ((1 - u) * 0.09) + ')';
          c.beginPath();
          c.arc(k.tx, k.ty, R * (1 + 0.25 * u), 0, TAU);
          c.fill();
          c.restore();
        }
      }
    }
  }

  function drawTelegraphs(c) {
    for (const atk of G.attacks) {
      if (atk.type === 'slash' || atk.type === 'storm') {
        if (atk.t < atk.tele) drawSlashWarn(c, atk);
      } else if (atk.type === 'lock') {
        if (atk.t < atk.tele) drawLockWarn(c, atk);
      } else if (atk.type === 'cross') {
        drawCrossWarn(c, atk);
      } else if (atk.type === 'spin') {
        if (atk.t < atk.tele) drawSpinWarn(c, atk);
      } else if (atk.type === 'knives') {
        drawKnifeGround(c, atk);
      }
    }
  }

  function drawSlashFx(c, atk) {
    const e = atk.t - atk.tele;
    if (e < 0 || e > atk.dur + atk.fade) return;
    const p = clamp(e / atk.dur, 0, 1);
    const pe = 1 - Math.pow(1 - p, 2.2);
    const fade = e > atk.dur ? clamp(1 - (e - atk.dur) / atk.fade, 0, 1) : 1;
    if (fade <= 0) return;
    for (const l of atk.lines) {
      c.save();
      c.translate(atk.cx, l.cy);
      c.rotate(l.angle);
      c.globalAlpha = fade;
      const len = atk.len, half = atk.hitHalf, dir = l.dir;
      const startX = -dir * len / 2;
      const front = startX + dir * len * pe;
      const trail = len * 0.34;
      const tail = front - dir * trail;
      const x0 = Math.min(tail, front), w = Math.max(1, Math.abs(front - tail));
      const g = c.createLinearGradient(tail, 0, front, 0);
      g.addColorStop(0, 'rgba(255,93,71,0)');
      g.addColorStop(0.5, 'rgba(255,93,71,.52)');
      g.addColorStop(0.86, 'rgba(255,190,130,.92)');
      g.addColorStop(1, 'rgba(255,248,232,1)');
      roundRectPath(c, x0, -half * 1.08, w, half * 2.16, Math.min(half, 16));
      c.fillStyle = g;
      c.fill();
      c.shadowColor = 'rgba(255,93,71,.9)';
      c.shadowBlur = 22 * fade;
      c.strokeStyle = 'rgba(255,225,208,' + (0.5 * fade) + ')';
      c.lineWidth = 2.2;
      c.beginPath();
      c.moveTo(-len / 2, 0);
      c.lineTo(len / 2, 0);
      c.stroke();
      if (p < 1) {
        c.shadowColor = 'rgba(255,150,100,.95)';
        c.shadowBlur = 28;
        c.fillStyle = 'rgba(255,128,88,.38)';
        c.beginPath();
        c.ellipse(front, 0, half * 1.05, half * 1.65, 0, 0, TAU);
        c.fill();
        c.shadowColor = 'rgba(255,240,215,1)';
        c.shadowBlur = 24;
        c.fillStyle = '#fff8ec';
        c.beginPath();
        c.ellipse(front, 0, half * 0.38, half * 0.92, 0, 0, TAU);
        c.fill();
      }
      c.shadowBlur = 0;
      c.restore();
    }
  }

  function drawLockFx(c, atk) {
    const e = atk.t - atk.tele;
    if (e < 0 || e > atk.dur) return;
    const u = clamp(e / atk.dur, 0, 1);
    const fade = Math.pow(1 - u, 1.2);
    const R = atk.radius;
    c.save();
    c.translate(atk.cx, atk.cy);
    const rr0 = R * (1 + 0.28 * u);
    let g = c.createRadialGradient(0, 0, 0, 0, 0, rr0);
    g.addColorStop(0, 'rgba(255,246,228,' + (0.55 * fade) + ')');
    g.addColorStop(0.42, 'rgba(255,142,95,' + (0.42 * fade) + ')');
    g.addColorStop(1, 'rgba(255,93,71,0)');
    c.fillStyle = g;
    c.beginPath();
    c.arc(0, 0, rr0, 0, TAU);
    c.fill();
    c.save();
    c.rotate(atk.seed);
    c.lineCap = 'round';
    for (let i = 0; i < 12; i++) {
      const ang = i * TAU / 12 + (i % 2 ? 0.11 : -0.04);
      const inner = R * (0.16 + 0.12 * u);
      const outer = R * (0.66 + ((i * 7) % 5) * 0.085) * (1 + 0.25 * u);
      c.strokeStyle = 'rgba(255,' + (i % 2 ? 206 : 150) + ',' + (i % 2 ? 130 : 90) + ',' + (fade * 0.75) + ')';
      c.lineWidth = Math.max(1.5, R * 0.055 * fade);
      c.beginPath();
      c.moveTo(Math.cos(ang) * inner, Math.sin(ang) * inner);
      c.lineTo(Math.cos(ang) * outer, Math.sin(ang) * outer);
      c.stroke();
    }
    c.restore();
    c.strokeStyle = 'rgba(255,238,214,' + (fade * 0.85) + ')';
    c.lineWidth = Math.max(1.5, R * 0.09 * fade);
    c.shadowColor = 'rgba(255,93,71,.9)';
    c.shadowBlur = 22 * fade;
    c.beginPath();
    c.arc(0, 0, R * (1 + 0.32 * easeOutCubic(u)), 0, TAU);
    c.stroke();
    c.shadowBlur = 0;
    c.strokeStyle = 'rgba(255,93,71,' + (fade * 0.6) + ')';
    c.lineWidth = 2;
    c.beginPath();
    c.arc(0, 0, R * (1 + 0.52 * easeOutCubic(u)), 0, TAU);
    c.stroke();
    c.restore();
  }

  function drawCrossLineFx(c, atk, horizontal, T) {
    const e = atk.t - T;
    if (e < 0 || e > atk.dur) return;
    const u = clamp(e / atk.dur, 0, 1);
    const fade = 1 - u;
    if (fade <= 0) return;
    const thick = atk.hitHalf * (1 + 0.16 * easeOutCubic(u));
    const rgb = horizontal ? '255,173,77' : '255,93,71';
    const ar = G.arena;
    c.save();
    if (horizontal) {
      const x0 = ar.x - 24, x1 = ar.x + ar.w + 24, yc = atk.cy;
      const g = c.createLinearGradient(0, yc - thick, 0, yc + thick);
      g.addColorStop(0, 'rgba(' + rgb + ',0)');
      g.addColorStop(0.28, 'rgba(' + rgb + ',' + (0.38 * fade) + ')');
      g.addColorStop(0.5, 'rgba(255,246,230,' + (0.84 * fade) + ')');
      g.addColorStop(0.72, 'rgba(' + rgb + ',' + (0.38 * fade) + ')');
      g.addColorStop(1, 'rgba(' + rgb + ',0)');
      c.fillStyle = g;
      c.fillRect(x0, yc - thick, x1 - x0, thick * 2);
      c.strokeStyle = 'rgba(255,250,240,' + (0.92 * fade) + ')';
      c.lineWidth = 1.5 + 5 * fade;
      c.shadowColor = 'rgba(' + rgb + ',.95)';
      c.shadowBlur = 28 * fade;
      c.beginPath();
      c.moveTo(x0, yc);
      c.lineTo(x1, yc);
      c.stroke();
    } else {
      const y0 = ar.y - 24, y1 = ar.y + ar.h + 24, xc = atk.cx;
      const g = c.createLinearGradient(xc - thick, 0, xc + thick, 0);
      g.addColorStop(0, 'rgba(' + rgb + ',0)');
      g.addColorStop(0.28, 'rgba(' + rgb + ',' + (0.38 * fade) + ')');
      g.addColorStop(0.5, 'rgba(255,246,230,' + (0.84 * fade) + ')');
      g.addColorStop(0.72, 'rgba(' + rgb + ',' + (0.38 * fade) + ')');
      g.addColorStop(1, 'rgba(' + rgb + ',0)');
      c.fillStyle = g;
      c.fillRect(xc - thick, y0, thick * 2, y1 - y0);
      c.strokeStyle = 'rgba(255,250,240,' + (0.92 * fade) + ')';
      c.lineWidth = 1.5 + 5 * fade;
      c.shadowColor = 'rgba(' + rgb + ',.95)';
      c.shadowBlur = 28 * fade;
      c.beginPath();
      c.moveTo(xc, y0);
      c.lineTo(xc, y1);
      c.stroke();
    }
    c.restore();
  }
  function drawCrossFx(c, atk) {
    drawCrossLineFx(c, atk, true, atk.tele);
    drawCrossLineFx(c, atk, false, atk.tele + atk.gap);
  }

  function drawSpinFx(c, atk) {
    const e = atk.t - atk.tele;
    if (e < 0 || e > atk.dur + 0.2) return;
    const fadeIn = clamp(e / 0.07, 0, 1);
    const fadeOut = e > atk.dur ? clamp(1 - (e - atk.dur) / 0.2, 0, 1) : 1;
    const alpha = fadeIn * fadeOut;
    if (alpha <= 0) return;
    const t = Math.min(e, atk.dur);
    c.save();
    c.translate(atk.cx, atk.cy);
    c.strokeStyle = 'rgba(255,173,77,' + (0.16 * alpha) + ')';
    c.lineWidth = 1.4;
    c.setLineDash([5, 9]);
    c.lineDashOffset = -e * 40 * atk.dir;
    c.beginPath();
    c.arc(0, 0, atk.radius, 0, TAU);
    c.stroke();
    c.setLineDash([]);
    const hubR = Math.max(8, G.player.r * 0.25);
    c.save();
    c.globalAlpha = alpha;
    c.fillStyle = 'rgba(18,31,24,.94)';
    c.strokeStyle = 'rgba(255,173,77,.72)';
    c.lineWidth = 2;
    c.beginPath();
    c.arc(0, 0, hubR, 0, TAU);
    c.fill();
    c.stroke();
    c.rotate(t * 4 * atk.dir);
    c.fillStyle = ORANGE;
    for (let k = 0; k < 3; k++) {
      c.rotate(TAU / 3);
      c.beginPath();
      c.arc(hubR * 0.45, 0, hubR * 0.17, 0, TAU);
      c.fill();
    }
    c.restore();
    for (let b = 0; b < 2; b++) {
      const ang = atk.start + b * Math.PI + atk.dir * atk.omega * t;
      for (let k = 5; k >= 1; k--) {
        const ga = ang - atk.dir * atk.omega * 0.05 * k;
        drawSpinBlade(c, Math.cos(ga) * atk.radius, Math.sin(ga) * atk.radius, ga,
          atk.bladeHalf, atk.dir, alpha * 0.14 * (6 - k) / 5, false);
      }
      drawSpinBlade(c, Math.cos(ang) * atk.radius, Math.sin(ang) * atk.radius, ang,
        atk.bladeHalf, atk.dir, alpha, true);
    }
    c.restore();
  }

  function drawFlyingKnife(c, x, y, angle, size, alpha) {
    c.save();
    c.translate(x, y);
    c.rotate(angle);
    c.globalAlpha *= alpha;
    const s = size;
    c.shadowColor = 'rgba(255,160,80,.75)';
    c.shadowBlur = 10;
    roundRectPath(c, -s * 0.78, -s * 0.15, s * 0.6, s * 0.3, s * 0.12);
    c.fillStyle = '#ffc65a';
    c.fill();
    c.shadowBlur = 0;
    c.strokeStyle = '#2a140d';
    c.lineWidth = Math.max(1.4, s * 0.075);
    c.stroke();
    c.beginPath();
    c.moveTo(s * 1.18, 0);
    c.quadraticCurveTo(s * 0.6, -s * 0.36, -s * 0.15, -s * 0.3);
    c.lineTo(-s * 0.15, s * 0.3);
    c.quadraticCurveTo(s * 0.6, s * 0.36, s * 1.18, 0);
    c.closePath();
    const g = c.createLinearGradient(0, -s * 0.3, 0, s * 0.3);
    g.addColorStop(0, '#fff8ea');
    g.addColorStop(0.5, '#dbe7e1');
    g.addColorStop(1, '#8fa69c');
    c.fillStyle = g;
    c.fill();
    c.strokeStyle = '#2a140d';
    c.lineWidth = Math.max(1.4, s * 0.075);
    c.lineJoin = 'round';
    c.stroke();
    c.beginPath();
    c.moveTo(s * 0.9, 0);
    c.lineTo(-s * 0.02, 0);
    c.strokeStyle = 'rgba(255,255,255,.8)';
    c.lineWidth = Math.max(1, s * 0.055);
    c.lineCap = 'round';
    c.stroke();
    c.beginPath();
    c.arc(-s * 0.52, 0, s * 0.065, 0, TAU);
    c.fillStyle = '#2a140d';
    c.fill();
    c.restore();
  }

  function drawKnivesFx(c, atk) {
    if (atk.t < atk.tele) return;
    for (const k of atk.knives) {
      if (!k.launched || k.landed) continue;
      const p = clamp((atk.t - k.launchT) / k.flight, 0, 1);
      if (p >= 1) continue;
      const sx = atk.ox, sy = atk.oy;
      const x = lerp(sx, k.tx, p), y = lerp(sy, k.ty, p);
      const ang = Math.atan2(k.ty - sy, k.tx - sx);
      const tx = x - Math.cos(ang) * 48, ty = y - Math.sin(ang) * 48;
      const g = c.createLinearGradient(tx, ty, x, y);
      g.addColorStop(0, 'rgba(255,173,77,0)');
      g.addColorStop(1, 'rgba(255,212,140,.62)');
      c.save();
      c.strokeStyle = g;
      c.lineWidth = Math.max(3, G.player.r * 0.11);
      c.lineCap = 'round';
      c.beginPath();
      c.moveTo(tx, ty);
      c.lineTo(x, y);
      c.stroke();
      c.restore();
      drawFlyingKnife(c, x, y, ang + Math.sin(p * Math.PI * 3) * 0.12,
        Math.max(17, G.player.r * 0.66), 1);
    }
  }

  function drawActiveFx(c) {
    for (const atk of G.attacks) {
      if (atk.type === 'slash' || atk.type === 'storm') drawSlashFx(c, atk);
      else if (atk.type === 'lock') drawLockFx(c, atk);
      else if (atk.type === 'cross') drawCrossFx(c, atk);
      else if (atk.type === 'spin') drawSpinFx(c, atk);
      else if (atk.type === 'knives') drawKnivesFx(c, atk);
    }
  }

  function drawParticles(c) {
    for (const p of G.particles) {
      const a = clamp(p.life / p.maxLife, 0, 1);
      const fade = Math.min(1, a * 2.2);
      if (p.shape === 'spark') {
        c.save();
        c.globalAlpha = fade;
        c.strokeStyle = p.color;
        c.lineWidth = Math.max(1.3, p.size * 0.65);
        c.lineCap = 'round';
        c.beginPath();
        c.moveTo(p.x, p.y);
        c.lineTo(p.x - p.vx * 0.032, p.y - p.vy * 0.032);
        c.stroke();
        c.restore();
      } else if (p.shape === 'seed') {
        c.save();
        c.globalAlpha = fade;
        c.translate(p.x, p.y);
        c.rotate(p.rot);
        c.fillStyle = p.color;
        c.beginPath();
        c.ellipse(0, 0, p.size * 0.58, p.size * 1.12, 0, 0, TAU);
        c.fill();
        c.restore();
      } else if (p.shape === 'shard') {
        c.save();
        c.globalAlpha = fade;
        c.translate(p.x, p.y);
        c.rotate(p.rot);
        roundRectPath(c, -p.size * 0.62, -p.size * 0.34, p.size * 1.24, p.size * 0.68, p.size * 0.25);
        c.fillStyle = p.color;
        c.fill();
        c.strokeStyle = 'rgba(12,20,16,.55)';
        c.lineWidth = 1;
        c.stroke();
        c.restore();
      } else {
        c.save();
        c.globalAlpha = fade;
        c.fillStyle = p.color;
        c.beginPath();
        c.arc(p.x, p.y, p.size * (0.55 + 0.45 * a), 0, TAU);
        c.fill();
        c.restore();
      }
    }
  }

  function drawPopups(c) {
    for (const p of G.popups) {
      const fade = clamp(p.life / 0.28, 0, 1) * clamp(p.age / 0.1, 0, 1);
      if (fade <= 0) continue;
      c.save();
      c.globalAlpha = fade;
      c.translate(p.x, p.y);
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.lineJoin = 'round';
      c.font = '900 ' + p.size + 'px ' + FONT_DISPLAY;
      c.strokeStyle = 'rgba(6,13,9,.82)';
      c.lineWidth = p.size * 0.2;
      c.strokeText(p.text, 0, 0);
      c.fillStyle = p.color;
      c.fillText(p.text, 0, 0);
      if (p.sub) {
        c.font = '800 ' + p.subSize + 'px ' + FONT_UI;
        c.strokeStyle = 'rgba(6,13,9,.86)';
        c.lineWidth = 3.5;
        c.strokeText(p.sub, 0, p.size * 0.95);
        c.fillStyle = CREAM;
        c.fillText(p.sub, 0, p.size * 0.95);
      }
      c.restore();
    }
  }

  function drawEdge(c, alpha, rgb, inner) {
    if (alpha <= 0.002) return;
    const W = G.W, H = G.H;
    const g = c.createRadialGradient(W / 2, H / 2, Math.min(W, H) * inner * 0.72, W / 2, H / 2, Math.hypot(W, H) * 0.56);
    g.addColorStop(0, 'rgba(' + rgb + ',0)');
    g.addColorStop(0.6, 'rgba(' + rgb + ',' + (alpha * 0.45) + ')');
    g.addColorStop(1, 'rgba(' + rgb + ',' + alpha + ')');
    c.save();
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);
    c.restore();
  }
  function drawVignette(c) {
    if (G.state === 'playing' && G.hearts === 1) {
      drawEdge(c, 0.1 + 0.04 * (0.5 + 0.5 * Math.sin(G.clock * 5)), '255,80,60', 0.58);
    }
    if (G.hitFlash > 0) drawEdge(c, 0.4 * G.hitFlash, '255,82,60', 0.5);
  }

  /* ============================================================
   *  背景 / 自适应布局
   * ============================================================ */
  function isCompact() { return G.W <= 920 || G.H <= 560; }

  function buildBackground() {
    const W = G.W, H = G.H, dpr = G.dpr;
    const bg = document.createElement('canvas');
    bg.width = Math.round(W * dpr);
    bg.height = Math.round(H * dpr);
    const b = bg.getContext('2d');
    b.setTransform(dpr, 0, 0, dpr, 0, 0);
    let g = b.createLinearGradient(W * 0.15, 0, W * 0.85, H);
    g.addColorStop(0, '#14271e');
    g.addColorStop(0.48, '#0e1c15');
    g.addColorStop(1, '#09130f');
    b.fillStyle = g;
    b.fillRect(0, 0, W, H);
    let rg = b.createRadialGradient(W * 0.16, H * 0.06, 0, W * 0.16, H * 0.06, Math.max(W, H) * 0.82);
    rg.addColorStop(0, 'rgba(100,170,112,.2)');
    rg.addColorStop(0.45, 'rgba(60,120,80,.06)');
    rg.addColorStop(1, 'rgba(60,120,80,0)');
    b.fillStyle = rg;
    b.fillRect(0, 0, W, H);
    rg = b.createRadialGradient(W * 0.9, H * 0.92, 0, W * 0.9, H * 0.92, Math.max(W, H) * 0.72);
    rg.addColorStop(0, 'rgba(255,93,71,.1)');
    rg.addColorStop(0.5, 'rgba(255,93,71,.03)');
    rg.addColorStop(1, 'rgba(255,93,71,0)');
    b.fillStyle = rg;
    b.fillRect(0, 0, W, H);
    /* 点阵 */
    const step = isCompact() ? 26 : 34;
    b.fillStyle = 'rgba(255,243,214,.055)';
    for (let y = step * 0.55; y < H; y += step) {
      for (let x = step * 0.45; x < W; x += step) {
        b.beginPath();
        b.arc(x, y, 1.05, 0, TAU);
        b.fill();
      }
    }
    /* 低对比度细屑，打破纯色 */
    let seed = 20261225;
    const rnd = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < 80; i++) {
      const x = rnd() * W, y = rnd() * H, r = 0.6 + rnd() * 1.3;
      b.fillStyle = rnd() < 0.5 ? 'rgba(200,242,97,.07)' : 'rgba(255,243,214,.05)';
      b.beginPath();
      b.arc(x, y, r, 0, TAU);
      b.fill();
    }
    /* 环形装饰线 */
    const ar = G.arena;
    const cx = ar.x + ar.w / 2, cy = ar.y + ar.h / 2;
    const base = Math.min(ar.w, ar.h);
    const rings = [[0.36, 0.06, [4, 10]], [0.6, 0.048, []], [0.87, 0.05, [2, 14]]];
    for (const ring of rings) {
      b.save();
      b.strokeStyle = 'rgba(200,242,97,' + ring[1] + ')';
      b.lineWidth = 1.2;
      if (ring[2].length) b.setLineDash(ring[2]);
      b.beginPath();
      b.arc(cx, cy, base * ring[0], 0, TAU);
      b.stroke();
      b.restore();
    }
    /* 场地边界 */
    b.save();
    roundRectPath(b, ar.x + 3, ar.y + 3, ar.w - 6, ar.h - 6, Math.min(30, ar.h * 0.08));
    b.strokeStyle = 'rgba(255,243,214,.065)';
    b.lineWidth = 1.2;
    b.stroke();
    const inset = 14, arm = Math.min(22, ar.w * 0.06);
    b.strokeStyle = 'rgba(200,242,97,.3)';
    b.lineWidth = 2.2;
    b.lineCap = 'round';
    const corners = [
      [ar.x + inset, ar.y + inset, 1, 1],
      [ar.x + ar.w - inset, ar.y + inset, -1, 1],
      [ar.x + inset, ar.y + ar.h - inset, 1, -1],
      [ar.x + ar.w - inset, ar.y + ar.h - inset, -1, -1]
    ];
    for (const q of corners) {
      b.beginPath();
      b.moveTo(q[0] + q[2] * arm, q[1]);
      b.lineTo(q[0], q[1]);
      b.lineTo(q[0], q[1] + q[3] * arm);
      b.stroke();
    }
    b.restore();
    G.bg = bg;
  }

  function initAmbient() {
    const count = isCompact() ? 10 : 16;
    const pal = ['200,242,97', '255,212,90', '255,243,214'];
    G.ambient = [];
    for (let i = 0; i < count; i++) {
      G.ambient.push({
        x: rand(0, G.W), y: rand(0, G.H), vx: rand(-7, 7), vy: rand(-15, -4),
        r: rand(0.8, 2.1), ph: rand(0, TAU), tw: rand(0.6, 1.6), rgb: pick(pal)
      });
    }
  }
  function drawAmbient(c) {
    for (const a of G.ambient) {
      const x = mod(a.x + G.clock * a.vx, G.W + 30) - 15;
      const y = mod(a.y + G.clock * a.vy, G.H + 30) - 15;
      const al = 0.1 + 0.15 * (0.5 + 0.5 * Math.sin(G.clock * a.tw + a.ph));
      c.fillStyle = 'rgba(' + a.rgb + ',' + al + ')';
      c.beginPath();
      c.arc(x, y, a.r, 0, TAU);
      c.fill();
      if (a.r > 1.5) {
        c.fillStyle = 'rgba(' + a.rgb + ',' + (al * 0.17) + ')';
        c.beginPath();
        c.arc(x, y, a.r * 3, 0, TAU);
        c.fill();
      }
    }
  }

  function layoutArena() {
    const hudRect = el.hud.getBoundingClientRect();
    const compact = isCompact();
    const side = compact ? 10 : 22;
    const bottom = compact ? 12 : 22;
    let top = Math.round(hudRect.height - 6);
    if (!isFinite(top) || top <= 0) top = compact ? 76 : 94;
    top = clamp(top, 54, Math.max(54, G.H * 0.34));
    const w = Math.max(120, G.W - side * 2);
    const h = Math.max(120, G.H - top - bottom);
    G.arena = { x: side, y: top, w, h };
  }

  /* ============================================================
   * Three.js 3D 场景初始化（加载或 WebGL 失败时无感回退 Canvas 2D）
   * ============================================================ */
  function disable3D(err) {
    G.use3D = false;
    G.world3dError = String((err && err.message) || err || '3D disabled');
    app.classList.remove('use-3d');
    app.classList.add('fallback-2d');
    if (worldCanvas) worldCanvas.style.display = 'none';
    try { console.warn('3D disabled, using Canvas 2D fallback:', err); } catch (e) { /* 忽略 */ }
  }
  function initWorld3D() {
    if (typeof window.THREE === 'undefined' || typeof window.FruitWorld3D !== 'function' || !worldCanvas) {
      disable3D('Three.js or FruitWorld3D unavailable');
      return;
    }
    try {
      G.world3d = new window.FruitWorld3D(worldCanvas);
      G.use3D = true;
      app.classList.add('use-3d');
      app.classList.remove('fallback-2d');
    } catch (err) {
      G.world3d = null;
      disable3D(err);
    }
  }

  function resize() {
    const rect = app.getBoundingClientRect();
    const w = Math.max(1, rect.width || window.innerWidth || 390);
    const h = Math.max(1, rect.height || window.innerHeight || 844);
    const changed = Math.abs(w - G.W) > 1 || Math.abs(h - G.H) > 1 || !G.bg;
    G.W = w; G.H = h;
    G.dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
    canvas.width = Math.round(G.W * G.dpr);
    canvas.height = Math.round(G.H * G.dpr);
    ctx.setTransform(G.dpr, 0, 0, G.dpr, 0, 0);
    layoutArena();
    G.player.r = clamp(Math.min(G.W, G.H) * 0.055, 28, 42);
    updateHunterHome();
    const p = G.player;
    if (G.state === 'menu') {
      centerPlayer();
      G.pointer.tx = p.x; G.pointer.ty = p.y; G.pointer.hasTarget = false;
      G.trail = [];
    } else {
      if (changed && (G.state === 'playing' || G.state === 'paused')) {
        G.attacks = [];
        G.trail = [];
        G.hunter.power = 0;
        resetDrag();
        G.pointer.hasTarget = false;
        resetMouseFollow();
        const ni = G.hunter.nextIn > 0 ? G.hunter.nextIn : 1.25;
        G.hunter.nextIn = Math.max(1.25, Math.min(ni, 1.25));
      }
      const b = playerBounds();
      p.x = clamp(p.x, b.minX, Math.max(b.minX, b.maxX));
      p.y = clamp(p.y, b.minY, Math.max(b.minY, b.maxY));
      p.tx = p.x; p.ty = p.y;
      if (!G.pointer.hasTarget) { G.pointer.tx = p.x; G.pointer.ty = p.y; }
      else clampPlayerTarget();
    }
    G.shake = 0;
    buildBackground();
    initAmbient();
    if (G.use3D && G.world3d) {
      try { G.world3d.resize(G); } catch (err) { disable3D(err); }
    }
  }

  /* ============================================================
   *  主循环
   * ============================================================ */
  function update(dt) {
    if (G.state === 'paused') return;
    G.clock += dt;
    G.uiTime += dt;
    if (G.state === 'menu') return;
    if (G.state === 'playing') {
      G.timeAlive += dt;
      G.player.invuln = Math.max(0, G.player.invuln - dt);
      updatePlayer(dt);
      updateTrail();
      updatePhase();
      updateSpawner(dt);
      updateAttacks(dt, true);
      updateEffects(dt);
      updateHudTimer(false);
      if (G.hintVisible && G.clock >= G.hintUntil) hideHint();
    } else if (G.state === 'dying') {
      G.player.invuln = 0;
      G.deathT += dt;
      updateAttacks(dt, false);
      updateEffects(dt);
      if (G.deathT >= 1.02) finishGame();
    } else if (G.state === 'gameover') {
      updateAttacks(dt, false);
      updateEffects(dt);
    }
    if (G.bannerUntil && G.clock >= G.bannerUntil) {
      G.bannerUntil = 0;
      el.banner.classList.remove('show');
    }
  }

  function drawNovaOverlay(c) {
    const nova = G.attacks.find(a => a.type === 'nova');
    if (!nova) return;
    const a = G.arena, cx = a.x + a.w / 2, cy = a.y + a.h / 2;
    const short = Math.min(a.w, a.h);
    const reach = Math.hypot(a.w, a.h) / 2;
    const coreR = clamp(short * 0.105, 24, 62);
    const startR = Math.max(coreR + 80, Math.min(reach * 0.98, short * 0.72));
    const p = clamp(nova.t / nova.tele, 0, 1);
    const remaining = Math.max(0, nova.tele - nova.t);
    const finalWindow = nova.t < nova.tele && remaining <= PERFECT_DODGE_WINDOW + 1e-6;
    const blink = 0.5 + 0.5 * Math.sin(G.clock * 42);
    c.save();
    c.beginPath(); c.rect(a.x, a.y, a.w, a.h); c.clip();
    if (nova.t < nova.tele) {
      const pulse = 0.5 + 0.5 * Math.sin(G.clock * 19);
      const r = coreR + (startR - coreR) * (1 - p);
      // 圈外染上警示色：外圈一路收拢，安全区域越来越小，直到只剩中心目标圈。
      const halo = c.createRadialGradient(cx, cy, r, cx, cy, Math.max(reach, r + 40));
      halo.addColorStop(0, 'rgba(255,102,64,' + (0.13 + 0.17 * p + (finalWindow ? 0.07 : 0)).toFixed(3) + ')');
      halo.addColorStop(0.55, 'rgba(255,70,48,' + (0.07 + 0.1 * p).toFixed(3) + ')');
      halo.addColorStop(1, 'rgba(255,70,48,' + (0.04 + 0.05 * p).toFixed(3) + ')');
      c.beginPath(); c.rect(a.x, a.y, a.w, a.h); c.arc(cx, cy, r, 0, TAU, true);
      c.fillStyle = halo; c.fill('evenodd');
      // 中央目标圈：从缩圈开始就固定在那里，是合拢与爆发的唯一参照。
      if (finalWindow) {
        const inner = c.createRadialGradient(cx, cy, 0, cx, cy, r + 2);
        inner.addColorStop(0, 'rgba(255,233,160,' + (0.1 + 0.12 * blink).toFixed(3) + ')');
        inner.addColorStop(1, 'rgba(255,233,160,0)');
        c.fillStyle = inner; c.beginPath(); c.arc(cx, cy, r + 2, 0, TAU); c.fill();
      }
      c.save();
      c.setLineDash([6, 7]); c.lineDashOffset = -G.clock * 26;
      c.strokeStyle = 'rgba(255,228,158,' + (0.6 + 0.25 * p).toFixed(2) + ')';
      c.lineWidth = 1.8;
      c.beginPath(); c.arc(cx, cy, coreR, 0, TAU); c.stroke();
      c.setLineDash([]);
      c.strokeStyle = 'rgba(255,228,158,' + (0.45 + 0.3 * p).toFixed(2) + ')';
      c.lineWidth = 1.5;
      for (let k = 0; k < 4; k++) {
        const ang = k * Math.PI / 2;
        c.beginPath();
        c.moveTo(cx + Math.cos(ang) * (coreR - 7), cy + Math.sin(ang) * (coreR - 7));
        c.lineTo(cx + Math.cos(ang) * (coreR + 5), cy + Math.sin(ang) * (coreR + 5));
        c.stroke();
      }
      if (finalWindow) {
        c.strokeStyle = 'rgba(255,230,138,' + (0.35 + 0.4 * blink).toFixed(3) + ')';
        c.lineWidth = 3.2;
        c.shadowColor = 'rgba(255,206,86,.95)'; c.shadowBlur = 22;
        c.beginPath(); c.arc(cx, cy, coreR + 5 + blink * 3, 0, TAU); c.stroke();
        c.shadowBlur = 0;
      }
      c.restore();
      // 正在收拢的主环：越接近目标圈越亮，最后 0.2 秒切为金色。
      c.save();
      c.shadowColor = finalWindow ? 'rgba(255,212,90,.98)' : 'rgba(255,80,52,.85)';
      c.shadowBlur = finalWindow ? 24 + 10 * blink : 14;
      c.strokeStyle = finalWindow ? '#ffe27a' : 'rgba(255,' + Math.round(128 + 70 * p) + ',88,' + (0.74 + 0.22 * p).toFixed(2) + ')';
      c.lineWidth = 2.6 + 3.2 * p + (finalWindow ? 1.3 * blink : 0);
      c.beginPath(); c.arc(cx, cy, r, 0, TAU); c.stroke();
      c.shadowBlur = 0;
      c.strokeStyle = finalWindow ? 'rgba(255,226,127,.32)' : 'rgba(255,156,110,.2)';
      c.lineWidth = 1.2;
      c.beginPath(); c.arc(cx, cy, r + 9, 0, TAU); c.stroke();
      c.strokeStyle = finalWindow ? 'rgba(255,240,180,.86)' : 'rgba(255,206,140,' + (0.42 + 0.2 * p).toFixed(2) + ')';
      c.lineWidth = 2; c.lineCap = 'round';
      const ticks = 12, tickLen = finalWindow ? 9 + 5 * blink : 8;
      for (let k = 0; k < ticks; k++) {
        const ang = k * TAU / ticks + G.clock * 0.38;
        const ux = Math.cos(ang), uy = Math.sin(ang);
        c.beginPath();
        c.moveTo(cx + ux * (r + 7), cy + uy * (r + 7));
        c.lineTo(cx + ux * (r + 7 - tickLen), cy + uy * (r + 7 - tickLen));
        c.stroke();
      }
      c.restore();
    } else {
      const e = nova.t - nova.tele;
      const flash = Math.min(0.56, 0.46 * Math.exp(-e * 9));
      c.fillStyle = 'rgba(255,230,190,' + flash.toFixed(3) + ')';
      c.fillRect(a.x, a.y, a.w, a.h);
      c.fillStyle = 'rgba(255,107,79,' + Math.max(0, 0.16 * Math.exp(-e * 3.2)).toFixed(3) + ')';
      c.fillRect(a.x, a.y, a.w, a.h);
      // 合拢后的冲击波向场地外缘扩散，让“在中心圈触发”的因果更直观。
      const k = clamp(e / Math.max(0.05, nova.dur), 0, 1);
      const shockR = coreR + (reach - coreR) * (1 - Math.pow(1 - k, 2));
      c.strokeStyle = 'rgba(255,235,180,' + (0.68 * Math.pow(1 - k, 1.3)).toFixed(3) + ')';
      c.lineWidth = 3.5 * (1 - k) + 0.6;
      c.beginPath(); c.arc(cx, cy, shockR, 0, TAU); c.stroke();
    }
    c.restore();
    if (nova.t < nova.tele + 0.12) {
      const fs = clamp(short * 0.058, 22, 40);
      const labelY = clamp(cy - a.h * 0.23, a.y + 82, cy - 24);
      const fade = nova.t < nova.tele ? 1 : clamp(1 - (nova.t - nova.tele) / 0.12, 0, 1);
      c.save();
      c.globalAlpha = fade;
      c.textAlign = 'center'; c.textBaseline = 'middle';
      c.font = '800 ' + fs + 'px "Microsoft YaHei", "PingFang SC", sans-serif';
      c.shadowColor = finalWindow ? 'rgba(255,212,90,.98)' : 'rgba(255,66,45,.95)';
      c.shadowBlur = finalWindow ? 24 : 18;
      c.fillStyle = finalWindow ? '#fff7df' : (p > 0.68 ? '#fff3d6' : MANGO);
      c.fillText('全屏终焉斩', cx, labelY);
      c.shadowBlur = 0;
      if (nova.t < nova.tele) {
        const touch = G.inputMode === 'touch';
        const sub = finalWindow
          ? (touch ? '就是现在！点按冲刺 · 完美闪避回体力' : '就是现在！空格 / 右键冲刺 · 完美闪避')
          : (touch ? '金圈变亮时冲刺 · 最后 0.2 秒算完美' : '金圈变亮时按 空格 / 右键 · 最后 0.2 秒算完美');
        let subFs = Math.max(11.5, fs * 0.35);
        c.font = '700 ' + subFs + 'px "Microsoft YaHei", "PingFang SC", sans-serif';
        let tw = c.measureText(sub).width + 26;
        const maxW = a.w - 20;
        if (tw > maxW) {
          subFs *= maxW / tw;
          c.font = '700 ' + subFs + 'px "Microsoft YaHei", "PingFang SC", sans-serif';
          tw = c.measureText(sub).width + 26;
        }
        const subH = subFs * 1.78;
        const subTop = labelY + fs * 0.66;
        fillRR(c, cx - tw / 2, subTop, tw, subH, 999, finalWindow ? 'rgba(48,29,8,.9)' : 'rgba(10,20,15,.8)');
        c.fillStyle = finalWindow ? '#fff7df' : CREAM;
        c.fillText(sub, cx, subTop + subH / 2 + 0.5);
      }
      c.restore();
    }
  }

  function render() {
    const c = ctx, W = G.W, H = G.H;
    c.setTransform(G.dpr, 0, 0, G.dpr, 0, 0);
    c.globalAlpha = 1;
    c.clearRect(0, 0, W, H);
    const has3D = !!(G.use3D && G.world3d);
    if (has3D) {
      try {
        G.world3d.render(G, G.lastDt || 0.016);
      } catch (err) {
        disable3D(err);
      }
    }
    if (has3D && G.use3D && G.world3d && G.state !== 'menu') {
      drawNovaOverlay(c);
      drawParticles(c);
      drawPopups(c);
      drawVignette(c);
      return;
    }
    // 菜单（2D 插画）或 3D 不可用时的完整 Canvas 2D 回退
    if (G.bg) c.drawImage(G.bg, 0, 0, W, H);
    else { c.fillStyle = '#0c1711'; c.fillRect(0, 0, W, H); }
    drawAmbient(c);
    if (G.state === 'menu') return;
    c.save();
    if (G.shake > 0.05) c.translate(rand(-1, 1) * G.shake, rand(-1, 1) * G.shake);
    drawHunter(c);
    drawTelegraphs(c);
    if (G.state === 'playing' || G.state === 'paused') drawTrail(c);
    drawPlayer(c);
    drawActiveFx(c);
    c.restore();
    drawNovaOverlay(c);
    c.save();
    if (G.shake > 0.05) c.translate(rand(-1, 1) * G.shake, rand(-1, 1) * G.shake);
    drawParticles(c);
    drawPopups(c);
    c.restore();
    drawVignette(c);
  }

  function frame(now) {
    window.requestAnimationFrame(frame);
    if (!G.last) G.last = now;
    let dt = (now - G.last) / 1000;
    G.last = now;
    if (!isFinite(dt) || dt < 0) dt = 0;
    if (dt > 0.05) dt = 0.05;
    G.lastDt = dt;
    update(dt);
    render();
  }

  /* ============================================================
   *  事件绑定与启动
   * ============================================================ */
  function bindEvents() {
    el.startBtn.addEventListener('click', () => { Sound.click(); startGame(); });
    el.helpBtn.addEventListener('click', () => { Sound.click(); openHelp(); });
    el.pauseBtn.addEventListener('click', () => { if (G.state === 'playing') pauseGame(); });
    el.resumeBtn.addEventListener('click', () => { resumeGame(); });
    el.restartPauseBtn.addEventListener('click', () => { Sound.click(); startGame(); });
    el.homePauseBtn.addEventListener('click', () => { Sound.click(); quitToMenu(); });
    el.againBtn.addEventListener('click', () => { Sound.click(); startGame(); });
    el.homeBtn.addEventListener('click', () => { Sound.click(); quitToMenu(); });
    if (el.evolveContinueBtn) el.evolveContinueBtn.addEventListener('click', () => resumeFromEvolution());
    if (el.dashBtn) {
      el.dashBtn.addEventListener('pointerdown', e => {
        e.preventDefault();
        e.stopPropagation();
        tryDash();
      });
      el.dashBtn.addEventListener('click', e => {
        if (e.detail === 0) tryDash();
      });
      el.dashBtn.addEventListener('contextmenu', e => e.preventDefault());
    }
    el.helpCloseBtn.addEventListener('click', closeHelp);
    const closers = el.helpModal.querySelectorAll('[data-close-help]');
    for (const node of closers) node.addEventListener('click', closeHelp);
    for (const b of soundButtons) b.addEventListener('click', toggleSound);
    canvas.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove, { passive: false });
    window.addEventListener('pointerup', onPointerEnd);
    window.addEventListener('pointercancel', onPointerEnd);
    canvas.addEventListener('lostpointercapture', e => {
      if (G.dragId === e.pointerId) { G.dragId = null; G.dragStart = null; }
    });
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', () => {
      G.keys.clear();
      if (G.state === 'playing') pauseGame();
      else resetDrag();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && G.state === 'playing') pauseGame();
    });
    window.addEventListener('resize', resize);
    window.addEventListener('orientationchange', () => { window.setTimeout(resize, 80); });
    if (window.visualViewport) window.visualViewport.addEventListener('resize', resize);
    canvas.addEventListener('contextmenu', e => e.preventDefault());
  }

  function init() {
    initHearts();
    updatePerfectUI();
    initRoundUI();
    initWorld3D();
    Sound.enabled = G.soundOn;
    updateSoundUI();
    updateBestChip();
    updateComboUI('idle');
    updateScoreUI();
    updatePhaseUI();
    updateRoundUI();
    el.timer.textContent = '0.0s';
    G.state = 'menu';
    app.dataset.state = 'menu';
    applyHintMode();
    bindEvents();
    resize();
    G.last = 0;
    window.requestAnimationFrame(frame);
  }

  init();

  /* 仅在地址栏加 ?test=1 时暴露测试接口，不影响正常玩家 */
  if (new URLSearchParams(window.location.search).has('test')) {
    window.__gameDebug = {
      snapshot() {
        return {
          state: G.state, w: G.W, h: G.H, dpr: G.dpr, radius: G.player.r,
          arena: { x: G.arena.x, y: G.arena.y, w: G.arena.w, h: G.arena.h },
          player: {
            x: G.player.x, y: G.player.y, invuln: G.player.invuln,
            dashT: G.player.dashT, dashLock: G.player.dashLock, dashElapsed: G.player.dashElapsed,
            dashDist: G.player.dashDist, dashDirX: G.player.dashDirX, dashDirY: G.player.dashDirY,
            faceX: G.player.faceX, faceY: G.player.faceY,
            dashStartedAt: G.player.dashStartedAt,
            dashAge: G.player.dashStartedAt >= 0 ? G.clock - G.player.dashStartedAt : null
          },
          dash: { t: G.player.dashT, lock: G.player.dashLock, elapsed: G.player.dashElapsed, count: G.dashCount },
          round: G.round, roundsSinceEvo: G.roundsSinceEvo, evoCount: G.evoCount, evoDue: G.evoDue, lastNovaRound: G.lastNovaRound,
          perks: Object.assign({}, G.perks), block: Object.assign({}, G.block),
          lastEvolution: G.lastEvolution ? JSON.parse(JSON.stringify(G.lastEvolution)) : null,
          use3D: G.use3D, world3dError: G.world3dError,
          world3d: (G.use3D && G.world3d) ? {
            visuals: G.world3d.visuals.size,
            triangles: G.world3d.renderer.info.render.triangles,
            calls: G.world3d.renderer.info.render.calls,
            canvas: { left: G.world3d.canvas.style.left, top: G.world3d.canvas.style.top, width: G.world3d.canvas.style.width, height: G.world3d.canvas.style.height }
          } : null,
          hearts: G.hearts, heartMax: G.heartMax, hpUps: G.hpUps,
          perfectDodges: G.perfectDodges, perfectStreak: G.perfectStreak,
          score: G.score, combo: G.combo, maxCombo: G.maxCombo,
          dodges: G.dodges, timeAlive: G.timeAlive, phase: G.phase, nextIn: G.hunter.nextIn, stormArmed: G.stormArmed, stormAtRound: G.stormAtRound,
          pace: difficultyPressure(), baseGap: baseGapForTime(G.timeAlive), phaseAt: PHASE_AT.slice(), attackUnlockAt: Object.assign({}, ATTACK_UNLOCK_AT),
          hunter: { x: G.hunter.x, y: G.hunter.y },
          attacks: G.attacks.map(a => ({
            type: a.type, t: Math.round(a.t * 1000) / 1000, tele: a.tele, total: a.total,
            hit: !!a.hit, touched: !!a.touched, margin: a.margin,
            cx: a.cx, cy: a.cy, radius: a.radius, hitR: a.hitR, hitHalf: a.hitHalf,
            lines: a.lines, knives: a.knives, line1Done: !!a.line1Done, line2Done: !!a.line2Done,
            blades: a.blades, gap: a.gap, dur: a.dur, fade: a.fade,
            perfect: !!a.perfect, healed: a.healed || 0, maxUp: !!a.maxUp, perfectStreak: a.perfectStreak || 0
          })),
          hintVisible: G.hintVisible, hintText: el.hintText.textContent,
          inputMode: G.inputMode, dragId: G.dragId, pointer: {
            tx: G.pointer.tx, ty: G.pointer.ty, hasTarget: G.pointer.hasTarget,
            rawX: G.pointer.rawX, rawY: G.pointer.rawY, offX: G.pointer.offX, offY: G.pointer.offY
          },
          particleCount: G.particles.length, popupCount: G.popups.length,
          popupTexts: G.popups.map(p => p.text + '|' + p.sub),
          best: { score: G.best.score, time: G.best.time, combo: G.best.combo },
          soundOn: G.soundOn, helpOpen: G.helpOpen,
          banner: { text: el.banner.textContent, shown: el.banner.classList.contains('show') },
          overlay: {
            start: !el.startScreen.classList.contains('hidden'),
            pause: !el.pauseScreen.classList.contains('hidden'),
            over: !el.overScreen.classList.contains('hidden'),
            help: !el.helpModal.classList.contains('hidden'),
            evolve: !el.evolveScreen.classList.contains('hidden')
          },
          result: {
            rank: el.rankBadge.textContent, title: el.rankTitle.textContent, headline: el.overTitle.textContent,
            score: el.finalScore.textContent, time: el.finalTime.textContent,
            dodged: el.finalDodged.textContent, combo: el.finalCombo.textContent, newBest: !el.newBest.hidden
          },
          hud: {
            score: el.score.textContent, timer: el.timer.textContent, phase: el.phaseText.textContent,
            combo: el.comboText.textContent,
            round: el.roundNow ? el.roundNow.textContent : '', evoLeft: el.evoLeft ? el.evoLeft.textContent : '',
            evoChosen: el.evoOptions ? (el.evoOptions.querySelector('.is-chosen .evo-option-name') || {}).textContent || '' : '',
            evoReason: el.evoOptions ? (el.evoOptions.querySelector('.is-chosen .evo-why') || {}).textContent || '' : '',
            evoOffer: el.evoOptions ? Array.from(el.evoOptions.querySelectorAll('.evo-option-name')).map(n => n.textContent) : [],
            evolveContinueText: el.evolveContinueBtn ? el.evolveContinueBtn.textContent : '',
            dashPressed: el.dashBtn ? el.dashBtn.classList.contains('is-pressed') : false,
            hearts: Array.from(el.hearts.children).filter(x => !x.classList.contains('lost')).length,
            heartNodes: el.hearts.children.length,
            heartMax: G.heartMax,
            perfectLit: el.perfectPips ? Array.from(el.perfectPips.children).filter(x => x.classList.contains('is-on')).length : 0,
            perfectClass: el.perfectMeter ? el.perfectMeter.className : '',
            perfectAria: el.perfectMeter ? el.perfectMeter.getAttribute('aria-label') : ''
          }
        };
      },
      world() { return G.world3d || null; },
      start() { startGame(); },
      pause() { pauseGame(); },
      resume() { resumeGame(); },
      home() { quitToMenu(); },
      spawn(type) { return !!spawnAttackByType(type); },
      setPlayer(x, y) {
        const b = playerBounds(), p = G.player;
        p.x = clamp(x, b.minX, b.maxX); p.y = clamp(y, b.minY, b.maxY);
        p.tx = p.x; p.ty = p.y;
        G.pointer.tx = p.x; G.pointer.ty = p.y; G.pointer.hasTarget = true;
      },
      damage(force) { return applyHit(force !== false); },
      setInvincible(v) { G.debugInvincible = !!v; },
      holdSpawn(v) { G.debugHoldSpawn = !!v; },
      setTime(sec) { G.timeAlive = Math.max(0, Number(sec) || 0); updatePhase(); updateHudTimer(false); return G.timeAlive; },
      setScore(v) { G.score = Math.max(0, Number(v) || 0); updateScoreUI(); },
      dash() { return tryDash(); },
      spawnWave() {
        if (G.state !== 'playing') return null;
        const types = spawnNextWave();
        if (G.state === 'playing' && !G.evoDue) G.hunter.nextIn = gapForPhase();
        return types;
      },
      forceEvolution() {
        if (G.state !== 'playing') return false;
        G.evoDue = true;
        if (!G.attacks.length) beginEvolution();
        return G.state === 'evolving';
      },
      resumeEvolution() { resumeFromEvolution(); return G.state; },
      setHealth(hp, max) {
        if (G.state === 'menu' || G.state === 'evolving') return null;
        if (typeof max === 'number' && isFinite(max)) G.heartMax = clamp(Math.round(max), 1, MAX_HEART_MAX);
        G.hearts = clamp(Math.round(Number(hp)), 0, G.heartMax);
        if (G.hearts <= 0 && G.state === 'playing') { updateHeartsUI(); beginDying(); return this.snapshot(); }
        updateHeartsUI();
        return { hearts: G.hearts, heartMax: G.heartMax };
      },
      setPerfectStreak(n) {
        G.perfectStreak = Math.max(0, Math.floor(Number(n) || 0));
        updatePerfectUI();
        return G.perfectStreak;
      },
      setPerk(id, lv) {
        if (!PERK_MAP[id]) return null;
        G.perks[id] = clamp(Number(lv) || 0, 0, PERK_MAP[id].max);
        return Object.assign({}, G.perks);
      },
      setBlock(patch) { Object.assign(G.block, patch || {}); return Object.assign({}, G.block); },
      setNextIn(sec) { G.hunter.nextIn = Math.max(0, Number(sec) || 0); return G.hunter.nextIn; }
    };
  }
})();
