/* ============================================================================
 *  刀下留果 · 3D 追猎舞台
 *  A hand-built procedural Three.js world that consumes the game state owned by
 *  game.js.  Three.js (MIT) is vendored locally so the demo also works offline.
 *  Everything here is visual: hitboxes and AI logic stay deterministic in game.js,
 *  while the camera, watermelon, robot and attacks are real lit 3D meshes.
 * ========================================================================== */
(function () {
  'use strict';
  const T = window.THREE;
  if (!T) return;

  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const lerp = (a, b, t) => a + (b - a) * t;
  const easeOut = t => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
  const easeInOut = t => { t = clamp(t, 0, 1); return t < .5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; };

  function roundedRectShape(w, h, r) {
    const s = new T.Shape();
    const x = -w / 2, y = -h / 2;
    r = Math.min(r, w / 2, h / 2);
    s.moveTo(x + r, y);
    s.lineTo(x + w - r, y);
    s.quadraticCurveTo(x + w, y, x + w, y + r);
    s.lineTo(x + w, y + h - r);
    s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    s.lineTo(x + r, y + h);
    s.quadraticCurveTo(x, y + h, x, y + h - r);
    s.lineTo(x, y + r);
    s.quadraticCurveTo(x, y, x + r, y);
    return s;
  }

  function roundedRectPoints(w, h, r, seg = 7) {
    const pts = [];
    const hw = w / 2, hh = h / 2;
    r = Math.min(r, hw, hh);
    const corners = [
      [hw - r, hh - r, 0], [-hw + r, hh - r, Math.PI / 2],
      [-hw + r, -hh + r, Math.PI], [hw - r, -hh + r, Math.PI * 1.5]
    ];
    for (const [cx, cz, a0] of corners) {
      for (let i = 0; i <= seg; i++) {
        const a = a0 + i / seg * Math.PI / 2;
        pts.push(new T.Vector3(cx + Math.cos(a) * r, 0, cz + Math.sin(a) * r));
      }
    }
    return pts;
  }

  function makeCanvas(w, h) {
    const c = document.createElement('canvas');
    c.width = Math.round(w); c.height = Math.round(h);
    return c;
  }

  function canvasTexture(w, h, draw, opts) {
    const c = makeCanvas(w, h);
    const ctx = c.getContext('2d');
    draw(ctx, w, h);
    const tex = new T.CanvasTexture(c);
    tex.colorSpace = T.SRGBColorSpace;
    tex.anisotropy = 4;
    if (opts && opts.repeat) {
      tex.wrapS = T.RepeatWrapping; tex.wrapT = T.RepeatWrapping;
    }
    return tex;
  }

  function ellipse(ctx, x, y, rx, ry, rot) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, rot || 0, 0, TAU);
  }

  function starPath(ctx, cx, cy, outer, inner, n) {
    ctx.beginPath();
    for (let i = 0; i < n * 2; i++) {
      const r = i % 2 ? inner : outer;
      const a = -Math.PI / 2 + i * Math.PI / n;
      const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
      if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    }
    ctx.closePath();
  }

  class FruitWorld3D {
    constructor(canvas) {
      if (!T) throw new Error('Three.js 未加载');
      this.canvas = canvas;
      this.renderer = new T.WebGLRenderer({
        canvas, antialias: true, alpha: true, powerPreference: 'high-performance',
        preserveDrawingBuffer: false
      });
      this.renderer.setClearColor(0x000000, 0);
      this.renderer.outputColorSpace = T.SRGBColorSpace;
      this.renderer.toneMapping = T.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.08;
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = T.PCFSoftShadowMap;

      this.scene = new T.Scene();
      this.camera = new T.PerspectiveCamera(36, 1, 0.1, 240);
      this.root = new T.Group();
      this.scene.add(this.root);
      this.fxGroup = new T.Group();
      this.root.add(this.fxGroup);

      this.S = 1 / 50;
      this.arena = { x: 0, y: 0, w: 1, h: 1 };
      this.bw = 10; this.bd = 10; this.W = 1; this.H = 1;
      this.maxR = 6; this.rW = 0.7;
      this.clock = 0; this.dt = 0;
      this.visuals = new Map();
      this.ghosts = [];
      this.lastGhostAt = -1;
      this.lastFace = '';
      this.ambient = null;
      this.camBase = new T.Vector3();
      this.camTarget = new T.Vector3(0, 0.28, 0);
      this._tmp = new T.Vector3();
      this._tmp2 = new T.Vector3();

      this.geos = this.makeSharedGeometries();
      this.tex = this.makeSharedTextures();
      this.buildLights();
      this.buildBoard();
      this.buildPlayer();
      this.buildHunter();
      this.buildAmbient();
      this.buildNovaRig();
      this.buildGhosts();
      this.resizeArguments = null;
    }

    /* ---------------------------------------------------------------- geometry */
    makeSharedGeometries() {
      const g = {};
      g.planeFlat = new T.PlaneGeometry(1, 1); g.planeFlat.rotateX(-Math.PI / 2);
      g.circleFlat = new T.CircleGeometry(1, 48); g.circleFlat.rotateX(-Math.PI / 2);
      g.ringFlat = new T.RingGeometry(.9, 1, 72); g.ringFlat.rotateX(-Math.PI / 2);
      g.ringThin = new T.RingGeometry(.975, 1, 96); g.ringThin.rotateX(-Math.PI / 2);
      g.ringFat = new T.RingGeometry(.86, 1, 72); g.ringFat.rotateX(-Math.PI / 2);
      g.ringInner = new T.RingGeometry(.52, .57, 56); g.ringInner.rotateX(-Math.PI / 2);
      g.sphere = new T.SphereGeometry(1, 48, 32);
      g.sphereLow = new T.SphereGeometry(1, 24, 18);
      g.cylinder = new T.CylinderGeometry(1, 1, 1, 40, 1, true);
      g.cylinder.translate(0, .5, 0);
      g.cylinderSolid = new T.CylinderGeometry(1, 1, 1, 20);
      g.box = new T.BoxGeometry(1, 1, 1);
      g.torusFlat = new T.TorusGeometry(1, .028, 8, 96); g.torusFlat.rotateX(Math.PI / 2);
      g.dome = new T.SphereGeometry(1, 26, 16, 0, TAU, 0, Math.PI * .58);
      return g;
    }

    makeSharedTextures() {
      const tx = {};
      tx.glow = canvasTexture(128, 128, (c, w, h) => {
        const gr = c.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
        gr.addColorStop(0, 'rgba(255,255,255,1)');
        gr.addColorStop(.25, 'rgba(255,255,255,.82)');
        gr.addColorStop(.55, 'rgba(255,255,255,.28)');
        gr.addColorStop(1, 'rgba(255,255,255,0)');
        c.fillStyle = gr; c.fillRect(0, 0, w, h);
      });
      tx.hatch = canvasTexture(256, 128, (c, w, h) => {
        c.clearRect(0, 0, w, h);
        c.fillStyle = 'rgba(255,255,255,.13)'; c.fillRect(0, 0, w, h);
        for (let x = -h; x < w + h; x += 42) {
          c.fillStyle = 'rgba(255,255,255,.32)';
          c.beginPath(); c.moveTo(x, 0); c.lineTo(x + 19, 0);
          c.lineTo(x + 19 + h, h); c.lineTo(x + h, h); c.closePath(); c.fill();
        }
        c.fillStyle = 'rgba(255,255,255,.95)';
        c.fillRect(0, 0, w, 4); c.fillRect(0, h - 4, w, 4);
        c.fillStyle = 'rgba(255,255,255,.55)'; c.fillRect(0, h / 2 - 1.5, w, 3);
      }, { repeat: true });
      tx.reticle = canvasTexture(256, 256, (c, w, h) => {
        c.clearRect(0, 0, w, h);
        c.strokeStyle = '#fff'; c.lineCap = 'round';
        c.lineWidth = 5; c.globalAlpha = .72;
        c.beginPath(); c.arc(w / 2, h / 2, 104, 0, TAU); c.stroke();
        c.lineWidth = 3; c.globalAlpha = .95;
        c.beginPath(); c.arc(w / 2, h / 2, 76, .25, Math.PI / 2 - .25); c.stroke();
        c.beginPath(); c.arc(w / 2, h / 2, 76, Math.PI / 2 + .25, Math.PI - .25); c.stroke();
        c.beginPath(); c.arc(w / 2, h / 2, 76, Math.PI + .25, Math.PI * 1.5 - .25); c.stroke();
        c.beginPath(); c.arc(w / 2, h / 2, 76, Math.PI * 1.5 + .25, TAU - .25); c.stroke();
        c.lineWidth = 5; c.globalAlpha = .82;
        for (let i = 0; i < 4; i++) {
          c.save(); c.translate(w / 2, h / 2); c.rotate(i * Math.PI / 2);
          c.beginPath(); c.moveTo(0, -62); c.lineTo(0, -106); c.stroke();
          c.restore();
        }
        c.lineWidth = 3.5; c.globalAlpha = .9;
        c.beginPath(); c.moveTo(128, 112); c.lineTo(128, 144); c.moveTo(112, 128); c.lineTo(144, 128); c.stroke();
        c.fillStyle = '#fff'; c.globalAlpha = .95;
        starPath(c, 128, 128, 9, 3.2, 4); c.fill();
      });
      tx.novaFloor = canvasTexture(512, 512, (c, w, h) => {
        c.clearRect(0, 0, w, h);
        const gr = c.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w * .72);
        gr.addColorStop(0, 'rgba(255,255,255,.52)');
        gr.addColorStop(.36, 'rgba(255,100,70,.3)');
        gr.addColorStop(.74, 'rgba(255,60,40,.26)');
        gr.addColorStop(1, 'rgba(255,40,30,.06)');
        c.fillStyle = gr; c.fillRect(0, 0, w, h);
        c.globalCompositeOperation = 'lighter';
        for (let y = 8; y < h; y += 18) {
          c.fillStyle = 'rgba(255,255,255,.055)'; c.fillRect(0, y, w, 2);
        }
        c.strokeStyle = 'rgba(255,255,255,.26)'; c.lineWidth = 2.5;
        c.beginPath(); c.arc(w / 2, h / 2, w * .36, 0, TAU); c.stroke();
        c.strokeStyle = 'rgba(255,255,255,.14)'; c.lineWidth = 8; c.setLineDash([24, 18]);
        c.beginPath(); c.arc(w / 2, h / 2, w * .45, 0, TAU); c.stroke();
        c.setLineDash([]);
        c.strokeStyle = 'rgba(255,255,255,.2)'; c.lineWidth = 2;
        for (let i = 0; i < 8; i++) {
          const a = i * Math.PI / 4;
          c.beginPath(); c.moveTo(w / 2 + Math.cos(a) * w * .2, h / 2 + Math.sin(a) * w * .2);
          c.lineTo(w / 2 + Math.cos(a) * w * .48, h / 2 + Math.sin(a) * w * .48); c.stroke();
        }
      });
      tx.column = canvasTexture(32, 256, (c, w, h) => {
        const gr = c.createLinearGradient(0, 0, 0, h);
        gr.addColorStop(0, 'rgba(255,255,255,0)');
        gr.addColorStop(.2, 'rgba(255,255,255,.35)');
        gr.addColorStop(.54, 'rgba(255,255,255,.85)');
        gr.addColorStop(.9, 'rgba(255,255,255,.95)');
        gr.addColorStop(1, 'rgba(255,255,255,.3)');
        c.fillStyle = gr; c.fillRect(0, 0, w, h);
      });
      tx.rind = this.makeRindTexture();
      tx.faces = {
        normal: this.makeFaceTexture('normal'), scared: this.makeFaceTexture('scared'),
        dash: this.makeFaceTexture('dash'), hit: this.makeFaceTexture('hit'), happy: this.makeFaceTexture('happy')
      };
      return tx;
    }

    makeRindTexture() {
      return canvasTexture(1024, 512, (c, w, h) => {
        const bg = c.createLinearGradient(0, 0, 0, h);
        bg.addColorStop(0, '#30934b'); bg.addColorStop(.46, '#1b6b3c'); bg.addColorStop(1, '#0d3e2a');
        c.fillStyle = bg; c.fillRect(0, 0, w, h);
        for (let band = 0; band < 16; band++) {
          const bx = band * (w / 16) + 16;
          c.beginPath();
          for (let y = -20; y <= h + 20; y += 10) {
            const x = bx + Math.sin(y * .022 + band * 1.83) * 15 + Math.sin(y * .051 + band) * 5;
            if (y === -20) c.moveTo(x, y); else c.lineTo(x, y);
          }
          c.lineWidth = 22 + (band % 3) * 5;
          c.strokeStyle = band % 2 ? 'rgba(8,48,30,.72)' : 'rgba(118,215,89,.42)';
          c.lineCap = 'round'; c.stroke();
        }
        for (let i = 0; i < 140; i++) {
          const x = (i * 97.31) % w, y = (i * 61.77) % h;
          c.fillStyle = i % 3 ? 'rgba(137,229,100,.2)' : 'rgba(3,36,23,.28)';
          c.beginPath(); c.ellipse(x, y, 3 + (i % 4), 7 + (i % 5), .3, 0, TAU); c.fill();
        }
        // Cheerful cut-face patch at the equatorial front
        const cx = w / 2, cy = h / 2, r = 153;
        c.fillStyle = '#0d3e2a'; c.beginPath(); c.arc(cx, cy, r + 22, 0, TAU); c.fill();
        c.fillStyle = '#83d74f'; c.beginPath(); c.arc(cx, cy, r + 15, 0, TAU); c.fill();
        c.fillStyle = '#d1f671'; c.beginPath(); c.arc(cx, cy, r + 5, 0, TAU); c.fill();
        const flesh = c.createRadialGradient(cx - 34, cy - 45, 12, cx, cy, r);
        flesh.addColorStop(0, '#ff9384'); flesh.addColorStop(.55, '#ff6f60'); flesh.addColorStop(1, '#ef5148');
        c.fillStyle = flesh; c.beginPath(); c.arc(cx, cy, r - 2, 0, TAU); c.fill();
        // melon seeds peeking from the face edge
        c.fillStyle = '#252a1d';
        const seeds = [[-121, -11, -.55], [122, -12, .55], [-112, 57, -.8], [112, 55, .8], [-92, -83, -.95], [95, -82, .95]];
        for (const [dx, dy, rot] of seeds) {
          c.save(); c.translate(cx + dx, cy + dy); c.rotate(rot);
          c.beginPath(); c.ellipse(0, 0, 7.5, 15.5, 0, 0, TAU); c.fill();
          c.fillStyle = 'rgba(255,255,255,.26)'; c.beginPath(); c.ellipse(-2, -4, 2, 5, 0, 0, TAU); c.fill();
          c.fillStyle = '#252a1d'; c.restore();
        }
      });
    }

    makeFaceTexture(mood) {
      return canvasTexture(512, 512, (c) => {
        c.clearRect(0, 0, 512, 512);
        c.lineJoin = 'round'; c.lineCap = 'round';
        const INK = '#152018', WHITE = '#fff8e8';
        const eye = (x, y, rx, ry, pupilDx, pupilDy, pupilR) => {
          ellipse(c, x, y, rx, ry, 0); c.fillStyle = WHITE; c.fill();
          c.strokeStyle = INK; c.lineWidth = 9; c.stroke();
          c.fillStyle = INK; c.beginPath(); c.ellipse(x + pupilDx, y + pupilDy, pupilR, pupilR * 1.08, 0, 0, TAU); c.fill();
          c.fillStyle = '#fff'; c.beginPath(); c.arc(x + pupilDx - pupilR * .32, y + pupilDy - pupilR * .38, pupilR * .31, 0, TAU); c.fill();
        };
        const brow = (x1, y1, x2, y2, lift) => {
          c.strokeStyle = INK; c.lineWidth = 15;
          c.beginPath(); c.moveTo(x1, y1); c.quadraticCurveTo((x1 + x2) / 2, (y1 + y2) / 2 - (lift || 0), x2, y2); c.stroke();
        };
        // rosy cheeks & cute freckles
        c.fillStyle = 'rgba(255,205,92,.62)';
        ellipse(c, 132, 316, 29, 18, -.2); c.fill(); ellipse(c, 382, 316, 29, 18, .2); c.fill();
        c.fillStyle = 'rgba(91,35,35,.52)';
        for (const [x, y] of [[114, 280], [140, 291], [128, 270], [396, 280], [372, 290], [384, 269]]) {
          ellipse(c, x, y, 4.2, 6.6, .25); c.fill();
        }
        if (mood === 'hit') {
          c.strokeStyle = INK; c.lineWidth = 14;
          for (const [x, dir] of [[187, 1], [323, -1]]) {
            c.beginPath(); c.moveTo(x - 28 * dir, 216); c.lineTo(x + 24 * dir, 246); c.lineTo(x - 28 * dir, 276); c.stroke();
          }
          c.fillStyle = '#5b1914'; ellipse(c, 256, 328, 34, 24, 0); c.fill();
          c.strokeStyle = INK; c.lineWidth = 8; c.stroke();
          brow(156, 176, 216, 192, -3); brow(356, 176, 296, 192, -3);
        } else if (mood === 'dash') {
          for (const [x, dir] of [[189, 1], [323, -1]]) {
            ellipse(c, x, 248, 47, 50, 0); c.fillStyle = WHITE; c.fill(); c.strokeStyle = INK; c.lineWidth = 9; c.stroke();
            c.fillStyle = INK; ellipse(c, x + 12 * dir, 254, 18, 25, 0); c.fill();
            c.fillStyle = '#fff'; c.beginPath(); c.arc(x + 7 * dir, 246, 6, 0, TAU); c.fill();
            c.save(); c.beginPath(); c.ellipse(x, 248, 49, 52, 0, 0, TAU); c.clip();
            c.fillStyle = '#ff6b5d'; c.fillRect(x - 55, 180, 110, dir > 0 ? 52 : 48); c.restore();
            c.strokeStyle = INK; c.lineWidth = 9; ellipse(c, x, 248, 47, 50, 0); c.stroke();
          }
          brow(142, 200, 228, 229, -2); brow(370, 200, 284, 229, -2);
          c.fillStyle = '#fff8e8'; c.strokeStyle = INK; c.lineWidth = 9;
          c.beginPath(); c.moveTo(208, 326); c.quadraticCurveTo(256, 388, 304, 326); c.quadraticCurveTo(256, 346, 208, 326); c.fill(); c.stroke();
          c.strokeStyle = '#ff5d47'; c.lineWidth = 7; c.beginPath(); c.moveTo(105, 240); c.lineTo(65, 235); c.moveTo(407, 240); c.lineTo(447, 235); c.stroke();
        } else if (mood === 'scared') {
          eye(187, 238, 53, 64, -2, -10, 17); eye(325, 238, 53, 64, 2, -10, 17);
          brow(137, 166, 226, 180, 14); brow(375, 166, 286, 180, 14);
          c.fillStyle = '#4b1716'; ellipse(c, 256, 337, 24, 31, 0); c.fill();
          c.strokeStyle = INK; c.lineWidth = 8; c.stroke();
        } else if (mood === 'happy') {
          c.strokeStyle = INK; c.lineWidth = 13;
          c.beginPath(); c.arc(189, 257, 36, Math.PI * 1.13, Math.PI * 1.87); c.stroke();
          c.beginPath(); c.arc(323, 257, 36, Math.PI * 1.13, Math.PI * 1.87); c.stroke();
          brow(157, 196, 222, 187, 3); brow(355, 196, 290, 187, 3);
          c.fillStyle = '#fff8e8'; c.beginPath(); c.moveTo(197, 310); c.quadraticCurveTo(256, 372, 315, 310); c.quadraticCurveTo(256, 332, 197, 310); c.fill();
          c.strokeStyle = INK; c.lineWidth = 10; c.stroke();
        } else {
          eye(187, 251, 46, 59, -7, 2, 24); eye(325, 251, 46, 59, 7, 2, 24);
          brow(151, 185, 226, 204, 8); brow(361, 185, 286, 204, 8);
          c.strokeStyle = INK; c.lineWidth = 11;
          c.beginPath(); c.moveTo(212, 329); c.quadraticCurveTo(234, 354, 256, 336); c.quadraticCurveTo(278, 354, 300, 329); c.stroke();
        }
      });
    }

    makeBoardTexture(aspect) {
      const cw = aspect >= 1 ? 1024 : 640;
      let ch = Math.round(cw / aspect);
      if (ch > 1500) { ch = 1500; }
      return canvasTexture(cw, ch, (c, w, h) => {
        const gr = c.createRadialGradient(w * .5, h * .48, 0, w * .5, h * .5, Math.max(w, h) * .7);
        gr.addColorStop(0, '#194b38'); gr.addColorStop(.4, '#0e2a20'); gr.addColorStop(.82, '#081812'); gr.addColorStop(1, '#050e0b');
        c.fillStyle = gr; c.fillRect(0, 0, w, h);
        // diagonal light shafts
        c.save(); c.globalCompositeOperation = 'lighter';
        for (let i = 0; i < 5; i++) {
          const x = w * (.1 + i * .22);
          const sg = c.createLinearGradient(x, 0, x + w * .18, h);
          sg.addColorStop(0, 'rgba(200,242,97,.055)'); sg.addColorStop(.5, 'rgba(200,242,97,0)');
          c.fillStyle = sg; c.beginPath(); c.moveTo(x, 0); c.lineTo(x + w * .13, 0); c.lineTo(x + w * .36, h); c.lineTo(x + w * .23, h); c.closePath(); c.fill();
        }
        c.restore();
        // technical grid
        const step = Math.max(36, Math.min(w, h) / 13);
        c.lineWidth = 1;
        for (let x = (w / 2) % step; x < w; x += step) {
          c.strokeStyle = 'rgba(183,237,162,.075)'; c.beginPath(); c.moveTo(x + .5, 0); c.lineTo(x + .5, h); c.stroke();
        }
        for (let y = (h / 2) % step; y < h; y += step) {
          c.strokeStyle = 'rgba(183,237,162,.075)'; c.beginPath(); c.moveTo(0, y + .5); c.lineTo(w, y + .5); c.stroke();
        }
        c.fillStyle = 'rgba(208,246,162,.22)';
        for (let x = (w / 2) % step; x < w; x += step) {
          for (let y = (h / 2) % step; y < h; y += step) { c.beginPath(); c.arc(x, y, 1.4, 0, TAU); c.fill(); }
        }
        // huge faint range rings
        c.save(); c.translate(w / 2, h / 2);
        for (const [r, alpha, dash] of [[.24, .11, null], [.36, .075, [8, 12]], [.47, .055, null]]) {
          c.beginPath(); c.arc(0, 0, Math.min(w, h) * r, 0, TAU);
          c.strokeStyle = `rgba(200,242,97,${alpha})`; c.lineWidth = 2;
          if (dash) c.setLineDash(dash); else c.setLineDash([]);
          c.stroke();
        }
        c.setLineDash([]);
        c.restore();
        // little corner ticks
        c.strokeStyle = 'rgba(200,242,97,.28)'; c.lineWidth = 4; c.lineCap = 'round';
        const m = Math.min(w, h) * .04;
        for (const [sx, sy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
          const x = w / 2 + sx * (w / 2 - m), y = h / 2 + sy * (h / 2 - m);
          c.beginPath(); c.moveTo(x, y); c.lineTo(x - sx * m * .8, y); c.moveTo(x, y); c.lineTo(x, y - sy * m * .8); c.stroke();
        }
        // vignette
        const vg = c.createRadialGradient(w / 2, h / 2, Math.min(w, h) * .28, w / 2, h / 2, Math.max(w, h) * .72);
        vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,.54)');
        c.fillStyle = vg; c.fillRect(0, 0, w, h);
        // warm/cool corner glows
        const cold = c.createRadialGradient(w * .08, h * .1, 0, w * .08, h * .1, w * .42);
        cold.addColorStop(0, 'rgba(76,180,133,.18)'); cold.addColorStop(1, 'rgba(76,180,133,0)');
        c.fillStyle = cold; c.fillRect(0, 0, w, h);
        const warm = c.createRadialGradient(w * .94, h * .93, 0, w * .94, h * .93, w * .4);
        warm.addColorStop(0, 'rgba(255,110,72,.12)'); warm.addColorStop(1, 'rgba(255,110,72,0)');
        c.fillStyle = warm; c.fillRect(0, 0, w, h);
      });
    }

    /* ---------------------------------------------------------------- lights */
    buildLights() {
      this.hemi = new T.HemisphereLight(0xe7ffe1, 0x07150e, 1.25);
      this.scene.add(this.hemi);
      this.keyLight = new T.DirectionalLight(0xfff0d2, 2.8);
      this.keyLight.position.set(6, 16, 9);
      this.keyLight.castShadow = true;
      this.keyLight.shadow.mapSize.set(1024, 1024);
      this.keyLight.shadow.bias = -0.0008;
      this.keyLight.shadow.normalBias = 0.03;
      this.scene.add(this.keyLight);
      this.scene.add(this.keyLight.target);
      this.rimLight = new T.DirectionalLight(0x76e7c2, 1.15);
      this.rimLight.position.set(-9, 8, -6);
      this.scene.add(this.rimLight);
      this.redLight = new T.PointLight(0xff5d47, 1.0, 20, 2);
      this.redLight.position.set(0, 3, 0);
      this.scene.add(this.redLight);
    }

    /* ---------------------------------------------------------------- board */
    buildBoard() {
      this.boardGroup = new T.Group();
      this.root.add(this.boardGroup);
      this.boardMat = new T.MeshStandardMaterial({
        color: 0x143a2c, roughness: .62, metalness: .28, emissive: 0x06130f, emissiveIntensity: .8
      });
      this.boardBase = new T.Mesh(new T.BufferGeometry(), this.boardMat);
      this.boardBase.castShadow = false; this.boardBase.receiveShadow = true;
      this.boardGroup.add(this.boardBase);
      this.boardMatCap = new T.MeshStandardMaterial({ color: 0x0b2119, roughness: .5, metalness: .4 });
      this.boardUnder = new T.Mesh(new T.BufferGeometry(), this.boardMatCap);
      this.boardGroup.add(this.boardUnder);
      this.boardTex = null;
      this.boardTopMat = new T.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
      this.boardTop = new T.Mesh(this.geos.planeFlat, this.boardTopMat);
      this.boardTop.renderOrder = 1;
      this.boardGroup.add(this.boardTop);
      this.borderMat = new T.MeshBasicMaterial({ color: 0xc8f261, toneMapped: false });
      this.borderGlowMat = new T.MeshBasicMaterial({ color: 0x83d95b, transparent: true, opacity: .24, toneMapped: false, blending: T.AdditiveBlending, depthWrite: false });
      this.borderMesh = null; this.borderGlow = null;
      // 3D corner pylons add parallax at the four corners of the stage
      this.pylons = [];
      for (let i = 0; i < 4; i++) {
        const grp = new T.Group();
        const stem = new T.Mesh(this.geos.box, new T.MeshStandardMaterial({ color: 0x1b4a38, roughness: .38, metalness: .55 }));
        stem.scale.set(.16, .52, .16); stem.position.y = .26; stem.castShadow = true; grp.add(stem);
        const cap = new T.Mesh(this.geos.sphereLow, new T.MeshBasicMaterial({ color: i % 2 ? 0xffad4d : 0xc8f261, toneMapped: false }));
        cap.scale.setScalar(.12); cap.position.y = .58; grp.add(cap);
        grp.userData.cap = cap;
        this.boardGroup.add(grp); this.pylons.push(grp);
      }
    }

    rebuildBoardGeometry() {
      const bw = this.bw, bd = this.bd;
      const radius = Math.min(bw, bd) * .085;
      const shape = roundedRectShape(bw, bd, radius);
      this.boardBase.geometry.dispose();
      this.boardBase.geometry = new T.ExtrudeGeometry(shape, {
        depth: .46, bevelEnabled: true, bevelThickness: .1, bevelSize: .1, bevelSegments: 3, curveSegments: 10
      });
      // XY shape -> XZ top, extrusion goes downward
      this.boardBase.geometry.rotateX(Math.PI / 2);
      // Keep the beveled slab top below the textured play surface and warning decals.
      this.boardBase.geometry.translate(0, -.15, 0);
      this.boardUnder.geometry.dispose();
      this.boardUnder.geometry = new T.ExtrudeGeometry(roundedRectShape(bw + .28, bd + .28, radius + .14), {
        depth: .18, bevelEnabled: true, bevelThickness: .08, bevelSize: .08, bevelSegments: 2, curveSegments: 8
      });
      this.boardUnder.geometry.rotateX(Math.PI / 2);
      this.boardUnder.geometry.translate(0, -.64, 0);
      this.boardTop.scale.set(bw - .04, 1, bd - .04);
      this.boardTop.position.y = .022;
      if (this.boardTex) this.boardTex.dispose();
      this.boardTex = this.makeBoardTexture(bw / bd);
      this.boardTopMat.map = this.boardTex; this.boardTopMat.needsUpdate = true;
      const pts = roundedRectPoints(bw - .12, bd - .12, radius);
      const curve = new T.CatmullRomCurve3(pts, true, 'centripetal');
      for (const [key, r] of [['borderMesh', .036], ['borderGlow', .095]]) {
        if (this[key]) { this[key].geometry.dispose(); this.boardGroup.remove(this[key]); }
        this[key] = new T.Mesh(new T.TubeGeometry(curve, 110, r, 6, true), key === 'borderMesh' ? this.borderMat : this.borderGlowMat);
        this[key].position.y = .045;
        this[key].renderOrder = 2;
        this.boardGroup.add(this[key]);
      }
      const px = bw / 2 - .22, pz = bd / 2 - .22;
      this.pylons[0].position.set(px, 0, pz);
      this.pylons[1].position.set(-px, 0, pz);
      this.pylons[2].position.set(-px, 0, -pz);
      this.pylons[3].position.set(px, 0, -pz);
    }

    /* ---------------------------------------------------------------- player */
    buildPlayer() {
      const root = new T.Group();
      const body = new T.Group();
      root.add(body);
      this.root.add(root);
      const rindMat = new T.MeshPhysicalMaterial({
        map: this.tex.rind, roughness: .36, metalness: .02, clearcoat: .6, clearcoatRoughness: .28,
        emissive: 0x0b2419, emissiveIntensity: .35
      });
      const sphere = new T.Mesh(this.geos.sphere, rindMat);
      sphere.rotation.y = -Math.PI / 2;
      sphere.castShadow = true; sphere.receiveShadow = true;
      body.add(sphere);
      const outlineMat = new T.MeshBasicMaterial({ color: 0x06160f, side: T.BackSide });
      const outline = new T.Mesh(this.geos.sphereLow, outlineMat);
      outline.scale.setScalar(1.045); body.add(outline);

      // The face is a camera-facing decal: draw it over the rind so the high camera never
      // hides the eyes behind the top of the watermelon.
      const faceMat = new T.SpriteMaterial({ map: this.tex.faces.normal, transparent: true, depthWrite: false, depthTest: false });
      const face = new T.Sprite(faceMat);
      face.scale.set(1.6, 1.6, 1); face.position.set(0, .02, 1.02); face.renderOrder = 9;
      body.add(face);

      this.playerLeaves = [];
      const leafMat = new T.MeshStandardMaterial({ color: 0x5ebf43, roughness: .5, metalness: .05, emissive: 0x153d14, emissiveIntensity: .55 });
      const leafMat2 = new T.MeshStandardMaterial({ color: 0x2f9741, roughness: .52, metalness: .05, emissive: 0x0b2a13, emissiveIntensity: .55 });
      for (const side of [-1, 1]) {
        const leaf = new T.Mesh(new T.ConeGeometry(.25, .68, 6), side < 0 ? leafMat : leafMat2);
        leaf.position.set(side * .2, 1.2, 0);
        leaf.rotation.z = side * -.62; leaf.scale.z = .46; leaf.castShadow = true;
        body.add(leaf); this.playerLeaves.push(leaf);
      }
      const stem = new T.Mesh(new T.CylinderGeometry(.045, .07, .32, 8), new T.MeshStandardMaterial({ color: 0x86a73d, roughness: .6 }));
      stem.position.set(0, 1.08, -.04); stem.rotation.z = .16; body.add(stem);
      const dropMat = new T.MeshPhysicalMaterial({ color: 0x77ebff, emissive: 0x1c8fa6, emissiveIntensity: .75, roughness: .15, metalness: .05, clearcoat: 1, transparent: true, opacity: .94 });
      const drop = new T.Mesh(this.geos.sphereLow, dropMat);
      drop.scale.set(.095, .155, .08); drop.position.set(.72, .45, .62); drop.rotation.z = -.35;
      body.add(drop);

      const glowMat = new T.MeshBasicMaterial({ map: this.tex.glow, color: 0xff8e62, transparent: true, opacity: .22, depthWrite: false, blending: T.AdditiveBlending, toneMapped: false });
      const glow = new T.Mesh(this.geos.planeFlat, glowMat); glow.scale.set(3.15, 1, 3.15); glow.position.y = .034; glow.renderOrder = 2;
      this.root.add(glow);
      const shadowMat = new T.MeshBasicMaterial({ color: 0x020604, transparent: true, opacity: .38, depthWrite: false });
      const blob = new T.Mesh(new T.CircleGeometry(1, 32), shadowMat); blob.rotation.x = -Math.PI / 2; blob.position.y = .032; blob.renderOrder=2;
      this.root.add(blob);
      this.player = { root, body, sphere, outline, face, faceMat, drop, glow, glowMat, blob, shadowMat, leafMat, rindMat };
      this.player.root.visible = false; glow.visible = false; blob.visible = false;
    }

    updatePlayer(G, clock) {
      const p = G.player, S = this.S, rW = p.r * S;
      const visible = G.state !== 'menu';
      this.player.root.visible = visible; this.player.glow.visible = visible; this.player.blob.visible = visible;
      if (!visible) return;
      const x = this.wx(p.x), z = this.wz(p.y);
      const dying = G.state === 'dying' || G.state === 'gameover';
      let bodyY = rW * 1.04 + Math.sin(clock * 4.1) * rW * .035;
      let rootScale = rW;
      if (dying) {
        const d = clamp(G.deathT / 1.02, 0, 1);
        bodyY += easeOut(d) * rW * 1.6;
        rootScale *= Math.max(0, 1 - Math.pow(d, 1.5));
      }
      this.player.root.position.set(x, 0, z);
      this.player.body.position.y = bodyY;
      const active = G.state === 'playing';
      const sx = active ? p.sx : 1, sy = active ? p.sy : 1;
      this.player.body.scale.set(rootScale * (2 - sx) * .99, rootScale * sy, rootScale * (2 - sx) * .99);
      // lean into motion; a little extra spin while dashing
      const tiltZ = active ? clamp(-p.vx / 1400, -.32, .32) : 0;
      const tiltX = active ? clamp(p.vy / 1500, -.23, .23) : 0;
      this.player.body.rotation.z = lerp(this.player.body.rotation.z, tiltZ, .22);
      this.player.body.rotation.x = lerp(this.player.body.rotation.x, tiltX, .2);
      if (p.dashT > 0) {
        this.player.body.rotation.z += Math.sin(clock * 55) * .04;
        this.player.glowMat.opacity = .5 + .2 * Math.sin(clock * 38);
        this.player.glowMat.color.setHex(0xc8f261);
      } else {
        this.player.glowMat.opacity = .2 + .05 * Math.sin(clock * 3.2);
        this.player.glowMat.color.setHex(p.invuln > 0 ? 0xff5d47 : 0xffb56b);
      }
      const glowS = (p.dashT > 0 ? 4.1 : 3.05) * rW;
      this.player.glow.position.set(x, .033, z);
      this.player.glow.scale.set(glowS, 1, glowS);
      this.player.blob.position.set(x, .032, z);
      const blobS = rW * (1 - clamp(bodyY / (rW * 8), 0, .5)) * 1.02;
      this.player.blob.scale.set(blobS, 1, blobS * .9);
      this.player.shadowMat.opacity = dying ? .38 * (1 - clamp(G.deathT, 0, 1)) : .38;
      this.player.leavesWiggle = (this.player.leavesWiggle || 0);
      for (let i = 0; i < 2; i++) {
        const leaf = this.playerLeaves[i], side = i === 0 ? -1 : 1;
        leaf.rotation.z = side * -.62 + Math.sin(clock * (3.4 + i * .3) + i * 1.4) * .1 + (active ? p.vx / 2600 : 0);
      }
      this.player.drop.position.y = .45 + Math.sin(clock * 3.1 + .8) * .035;
      let mood = 'normal';
      if (p.dashT > 0) mood = 'dash';
      else if (G.hitFlash > .04 || G.state === 'dying') mood = 'hit';
      else if (G.state === 'playing' && G.attacks.some(a => a.t < a.tele)) mood = 'scared';
      else if (G.combo >= 3) mood = 'happy';
      if (mood !== this.lastFace) { this.lastFace = mood; this.player.faceMat.map = this.tex.faces[mood]; this.player.faceMat.needsUpdate = true; }
      this.player.face.visible = !dying;
      this.player.outline.visible = !dying;
    }

    /* ---------------------------------------------------------------- AI hunter */
    buildHunter() {
      const group = new T.Group();
      this.root.add(group);
      const shellMat = new T.MeshStandardMaterial({ color: 0x1b3f36, roughness: .32, metalness: .72, emissive: 0x061713, emissiveIntensity: .65 });
      const secondMat = new T.MeshStandardMaterial({ color: 0x2f6a58, roughness: .36, metalness: .62, emissive: 0x0a211a, emissiveIntensity: .55 });
      const jetMat = new T.MeshStandardMaterial({ color: 0x869d91, roughness: .24, metalness: .86 });
      const blackMat = new T.MeshPhysicalMaterial({ color: 0x050b0a, roughness: .12, metalness: .5, clearcoat: 1, clearcoatRoughness: .16 });
      const shell = new T.Mesh(this.geos.sphere, shellMat);
      shell.scale.set(.7, .57, .62); shell.castShadow = true; group.add(shell);
      const crown = new T.Mesh(this.geos.sphereLow, secondMat);
      crown.scale.set(.59, .23, .55); crown.position.y = .34; group.add(crown);
      const visor = new T.Mesh(new T.CapsuleGeometry(.235, .48, 8, 18), blackMat);
      visor.rotation.z = Math.PI / 2; visor.position.set(0, .015, .5); visor.scale.z = .72; group.add(visor);
      const brow = new T.Mesh(this.geos.box, secondMat);
      brow.scale.set(.86, .095, .2); brow.position.set(0, .285, .45); brow.rotation.x = -.28; group.add(brow);
      const eyeMat = new T.MeshBasicMaterial({ color: 0xff6a4f, toneMapped: false });
      const glowMat = new T.SpriteMaterial({ map: this.tex.glow, color: 0xff5d47, transparent: true, opacity: .75, depthWrite: false, blending: T.AdditiveBlending, toneMapped: false });
      const eyes = [];
      for (const side of [-1, 1]) {
        const eye = new T.Mesh(this.geos.sphereLow, eyeMat);
        eye.scale.set(.092, .108, .035); eye.position.set(side * .205, .035, .674);
        group.add(eye); eyes.push(eye);
        const gl = new T.Sprite(glowMat); gl.scale.set(.55, .42, 1); gl.position.set(side * .205, .035, .69); group.add(gl);
      }
      const antenna = new T.Mesh(new T.CylinderGeometry(.026, .04, .32, 10), jetMat);
      antenna.position.set(.16, .73, .02); antenna.rotation.z = -.2; group.add(antenna);
      const bulbMat = new T.MeshBasicMaterial({ color: 0xffad4d, toneMapped: false });
      const bulb = new T.Mesh(this.geos.sphereLow, bulbMat);
      bulb.scale.setScalar(.1); bulb.position.set(.196, .9, .02); group.add(bulb);
      for (const side of [-1, 1]) {
        const ear = new T.Mesh(this.geos.cylinderSolid, secondMat);
        ear.scale.set(.14, .14, .14); ear.rotation.z = Math.PI / 2; ear.position.set(side * .7, -.01, 0); ear.castShadow = true; group.add(ear);
        const earCap = new T.Mesh(this.geos.sphereLow, jetMat);
        earCap.scale.set(.075, .13, .13); earCap.position.set(side * .78, -.01, 0); group.add(earCap);
        // little chef-assassin side fangs
        const fang = new T.Mesh(new T.ConeGeometry(.07, .38, 4), jetMat);
        fang.position.set(side * .78, -.27, .12); fang.rotation.z = side * .34; fang.rotation.x = -.25; fang.scale.z = .55; group.add(fang);
      }
      const thruster = new T.Mesh(new T.ConeGeometry(.27, .32, 16), secondMat);
      thruster.position.y = -.47; thruster.rotation.x = Math.PI; thruster.scale.z = .8; group.add(thruster);
      const thrusterGlowMat = new T.MeshBasicMaterial({ color: 0xffad4d, transparent: true, opacity: .75, toneMapped: false });
      const thrusterGlow = new T.Mesh(this.geos.sphereLow, thrusterGlowMat);
      thrusterGlow.scale.set(.18, .08, .15); thrusterGlow.position.y = -.59; group.add(thrusterGlow);
      const ringMat = new T.MeshBasicMaterial({ color: 0xffad4d, transparent: true, opacity: .72, depthWrite: false, blending: T.AdditiveBlending, toneMapped: false });
      const ring = new T.Mesh(this.geos.torusFlat, ringMat);
      ring.scale.set(.98, .9, .98); ring.position.y = -.5; group.add(ring);
      const ring2 = new T.Mesh(this.geos.ringThin, ringMat);
      ring2.scale.set(1.18, 1, 1.05); ring2.position.y = -.43; group.add(ring2);
      this.hunter = { group, eyes, eyeMat, glowMat, bulbMat, ringMat, ring, ring2, shell, thrusterGlow, thrusterGlowMat };
      this.hunter.group.visible = false;
      this.hunterAssets = null;
    }

    updateHunter(G, clock) {
      const h = this.hunter;
      const visible = G.state !== 'menu';
      h.group.visible = visible;
      if (!visible) return;
      const hunter = G.hunter;
      const baseScale = Math.max(1.05, (hunter.size || 54) * this.S * 1.72);
      const bob = Math.sin(clock * 2.7) * .09;
      const nova = G.attacks.find(a => a.type === 'nova');
      const novaTele = nova && nova.t < nova.tele;
      const anyTele = G.attacks.some(a => a.t < a.tele);
      const excite = nova ? 1 : 0;
      const bobAmp = novaTele ? .055 : .1;
      h.group.position.set(this.wx(hunter.x), 1.16 + Math.sin(clock * (novaTele ? 7.5 : 2.7)) * bobAmp, this.wz(hunter.y));
      const pulse = 1 + Math.sin(clock * (novaTele ? 20 : 6.5)) * (novaTele ? .055 : .025);
      h.group.scale.setScalar(baseScale * pulse);
      h.group.rotation.z = Math.sin(clock * 1.9) * .055 + clamp(-(G.player.x - hunter.x) / 1800, -.16, .16);
      h.group.rotation.y = clamp(-(G.player.x - hunter.x) / 1400, -.3, .3);
      const hot = novaTele || G.state === 'dying';
      const blink = .65 + .35 * Math.sin(clock * (hot ? 24 : 7.5));
      const r = 1, g = hot || excite ? .27 + .2 * blink : .36 + .12 * blink, b = hot ? .24 : .3;
      h.eyeMat.color.setRGB(r, g, b);
      h.glowMat.color.copy(h.eyeMat.color); h.glowMat.opacity = hot ? .9 : (.46 + .3 * blink * (anyTele ? 1 : .5));
      h.bulbMat.color.setHex(novaTele ? 0xff5d47 : (G.phase >= 2 ? 0xff6a4f : 0xffad4d));
      h.ringMat.color.setHex(novaTele ? 0xff5d47 : (G.phase >= 1 ? 0xffad4d : 0xc8f261));
      h.ringMat.opacity = .54 + .26 * Math.sin(clock * (novaTele ? 15 : 3.1));
      h.ring.rotation.y = clock * (novaTele ? 2.2 : .62);
      h.ring2.rotation.y = -clock * .8;
      const sc = G.state === 'dying' ? 1 + Math.sin(clock * 16) * .06 : 1;
      h.ring.scale.set(.98 * sc, .9, .98 * sc); h.ring2.scale.set(1.18 * sc, 1, 1.05 * sc);
      h.thrusterGlowMat.color.copy(h.ringMat.color);
      h.thrusterGlow.scale.set(.18 + .03 * Math.sin(clock * 17), .08, .15 + .03 * Math.cos(clock * 13));
      this.redLight.position.set(this.wx(hunter.x), 1.5, this.wz(hunter.y) + .1);
      this.redLight.color.setHex(novaTele ? 0xff5d47 : 0xffad4d);
      this.redLight.intensity = (novaTele ? 2.6 : .7) + (anyTele ? .45 : 0);
    }

    /* ---------------------------------------------------------------- atmosphere */
    buildAmbient() {
      const count = 64;
      const geo = new T.BufferGeometry();
      const pos = new Float32Array(count * 3), col = new Float32Array(count * 3);
      geo.setAttribute('position', new T.BufferAttribute(pos, 3));
      geo.setAttribute('color', new T.BufferAttribute(col, 3));
      const mat = new T.PointsMaterial({
        size: .23, sizeAttenuation: true, map: this.tex.glow, transparent: true, opacity: .8,
        depthWrite: false, blending: T.AdditiveBlending, vertexColors: true, toneMapped: false
      });
      const points = new T.Points(geo, mat); points.renderOrder = 3; points.frustumCulled = false;
      this.root.add(points);
      this.ambient = { points, geo, count, baseX: new Float32Array(count), baseY: new Float32Array(count), baseZ: new Float32Array(count), speed: new Float32Array(count), phase: new Float32Array(count) };
      // A few larger 3D light motes hovering around the table
      this.motes = [];
      for (let i = 0; i < 5; i++) {
        const mat2 = new T.SpriteMaterial({ map: this.tex.glow, color: i % 2 ? 0xffad4d : 0xc8f261, transparent: true, opacity: .55, depthWrite: false, blending: T.AdditiveBlending, toneMapped: false });
        const sp = new T.Sprite(mat2); sp.scale.set(.8, .8, 1); sp.userData.phase = i * 1.37;
        this.root.add(sp); this.motes.push(sp);
      }
    }

    seedAmbient() {
      const a = this.ambient; if (!a) return;
      const pos = a.geo.attributes.position.array, col = a.geo.attributes.color.array;
      const palette = [[.78, .95, .38], [1, .83, .35], [1, .95, .84], [.52, .96, .85]];
      for (let i = 0; i < a.count; i++) {
        const bx = (Math.random() - .5) * this.bw * .93;
        const bz = (Math.random() - .5) * this.bd * .93;
        const by = .16 + Math.random() * Math.min(3.6, Math.max(1.1, this.bd * .24));
        a.baseX[i] = bx; a.baseY[i] = by; a.baseZ[i] = bz;
        a.speed[i] = .35 + Math.random() * .9; a.phase[i] = Math.random() * TAU;
        pos[i * 3] = bx; pos[i * 3 + 1] = by; pos[i * 3 + 2] = bz;
        const cc = palette[i % palette.length];
        col[i * 3] = cc[0]; col[i * 3 + 1] = cc[1]; col[i * 3 + 2] = cc[2];
      }
      a.geo.attributes.position.needsUpdate = true; a.geo.attributes.color.needsUpdate = true;
      const spots = [[-.38, .28], [.42, .18], [.32, -.36], [-.31, -.33], [.02, .42]];
      this.motes.forEach((m, i) => {
        const s = spots[i];
        m.userData.bx = s[0] * this.bw; m.userData.bz = s[1] * this.bd;
      });
    }

    updateAmbient(clock) {
      const a = this.ambient; if (!a) return;
      const pos = a.geo.attributes.position.array;
      for (let i = 0; i < a.count; i++) {
        pos[i * 3] = a.baseX[i] + Math.sin(clock * .24 + a.phase[i]) * .24;
        pos[i * 3 + 1] = a.baseY[i] + Math.sin(clock * a.speed[i] + a.phase[i]) * .28;
        pos[i * 3 + 2] = a.baseZ[i] + Math.cos(clock * .2 + a.phase[i]) * .18;
      }
      a.geo.attributes.position.needsUpdate = true;
      this.motes.forEach(m => {
        const ph = m.userData.phase;
        m.position.set(m.userData.bx + Math.sin(clock * .32 + ph) * .5, .95 + Math.sin(clock * .8 + ph) * .35, m.userData.bz + Math.cos(clock * .27 + ph) * .45);
        const s = .6 + .22 * Math.sin(clock * 1.3 + ph);
        m.scale.set(s, s, 1); m.material.opacity = .34 + .22 * Math.sin(clock * .9 + ph);
      });
    }

    /* ---------------------------------------------------------------- dash after-images */
    buildGhosts() {
      for (let i = 0; i < 14; i++) {
        const mat = new T.MeshBasicMaterial({ color: 0xc8f261, transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending, toneMapped: false });
        const mesh = new T.Mesh(this.geos.sphereLow, mat); mesh.visible = false; mesh.renderOrder = 4;
        this.root.add(mesh);
        this.ghosts.push({ mesh, mat, born: -999, life: .3 });
      }
      this.ghostCursor = 0;
    }

    spawnGhost(G, clock) {
      const p = G.player, rW = p.r * this.S;
      const slot = this.ghosts[this.ghostCursor++ % this.ghosts.length];
      slot.born = clock; slot.life = .32;
      slot.mesh.position.set(this.wx(p.x), rW * 1.04, this.wz(p.y));
      slot.mesh.scale.setScalar(rW * .96);
      slot.mesh.visible = true;
    }

    updateGhosts(G, clock) {
      const rW = G.player.r * this.S;
      for (const gh of this.ghosts) {
        const age = clock - gh.born;
        if (age < 0 || age > gh.life) { gh.mesh.visible = false; continue; }
        const k = age / gh.life;
        gh.mesh.visible = true;
        gh.mesh.material.opacity = Math.pow(1 - k, 1.4) * .36;
        gh.mesh.scale.setScalar(rW * (.96 - .38 * k));
      }
    }

    /* ---------------------------------------------------------------- full-screen NOVA */
    buildNovaRig() {
      const group = new T.Group(); group.visible = false; this.root.add(group);
      const floorMat = new T.MeshBasicMaterial({
        map: this.tex.novaFloor, color: 0xffffff, transparent: true, opacity: 0, depthWrite: false,
        blending: T.AdditiveBlending, toneMapped: false, side: T.DoubleSide
      });
      const floor = new T.Mesh(this.geos.planeFlat, floorMat); floor.position.y = .031; floor.renderOrder = 3; group.add(floor);
      const domeMat = new T.MeshBasicMaterial({
        color: 0xff5d47, transparent: true, opacity: .08, depthWrite: false,
        blending: T.AdditiveBlending, toneMapped: false
      });
      const dome = new T.Mesh(this.geos.dome, domeMat); dome.position.y = .03; group.add(dome);
      const rings = [];
      for (let i = 0; i < 3; i++) {
        const mat = new T.MeshBasicMaterial({ color: i ? 0xffad4d : 0xff5d47, transparent: true, opacity: .3, depthWrite: false, blending: T.AdditiveBlending, toneMapped: false });
        const mesh = new T.Mesh(this.geos.torusFlat, mat); mesh.position.y = .06 + i * .008; rings.push({ mesh, mat });
        group.add(mesh);
      }
      const shock = [];
      for (let i = 0; i < 2; i++) {
        const mat = new T.MeshBasicMaterial({ color: i ? 0xffad4d : 0xffe8b0, transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending, toneMapped: false, side: T.DoubleSide });
        const mesh = new T.Mesh(this.geos.ringFlat, mat); mesh.position.y = .07 + i * .012; mesh.visible = false; shock.push({ mesh, mat }); group.add(mesh);
      }
      const beamTex = this.tex.column.clone(); beamTex.needsUpdate = true;
      const beamMat = new T.MeshBasicMaterial({ map: beamTex, color: 0xff6b4a, transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide, toneMapped: false });
      const beam = new T.Mesh(this.geos.cylinder, beamMat); beam.position.y = .02; beam.visible = false; group.add(beam);
      this.novaRig = { group, floor, floorMat, dome, domeMat, rings, shock, beam, beamMat };
    }

    updateNova(G, clock) {
      const rig = this.novaRig;
      const novas = G.attacks.filter(a => a.type === 'nova');
      if (!novas.length || G.state === 'menu') { rig.group.visible = false; return; }
      const a = novas[0]; rig.group.visible = true;
      const maxR = this.maxR;
      rig.floor.scale.set(this.bw * 1.02, 1, this.bd * 1.02);
      const pulse = .5 + .5 * Math.sin(clock * 19);
      if (a.t < a.tele) {
        const u = clamp(a.t / a.tele, 0, 1);
        const remain = a.tele - a.t;
        const finalWindow = remain <= .2 + 1e-4;
        const blink = .5 + .5 * Math.sin(clock * 42);
        // 缩圈：外圈从场地边缘一路收拢到中央目标圈，合拢瞬间才是爆发点。
        const coreR = Math.max(1.1, maxR * .17);
        const startR = Math.max(coreR + 1, maxR * .88);
        const r = coreR + (startR - coreR) * Math.pow(1 - u, 1.06);
        rig.floor.visible = true; rig.floorMat.color.setHex(finalWindow ? 0xff8a52 : 0xff5d47);
        rig.floorMat.opacity = .08 + .27 * u + .07 * pulse * u + (finalWindow ? .07 + .05 * blink : 0);
        rig.dome.visible = true;
        rig.domeMat.color.setHex(finalWindow ? 0xffc15c : 0xff5d47);
        rig.dome.scale.set(r, r * 1.03, r);
        rig.domeMat.opacity = ((.022 + .085 * u) + (finalWindow ? .05 + .035 * blink : 0)) * (.78 + .22 * pulse);
        rig.dome.rotation.y = clock * (.22 + u * .8);
        rig.beam.visible = true;
        rig.beamMat.color.setHex(finalWindow ? 0xffd86a : 0xff6b4a);
        const bw = maxR * (.035 + .11 * u + (finalWindow ? .035 + .02 * blink : 0));
        rig.beam.scale.set(bw, 5.8, bw);
        rig.beamMat.opacity = .025 + .085 * u + .03 * pulse * u + (finalWindow ? .07 + .04 * blink : 0);
        rig.rings.forEach((rg, i) => {
          rg.mesh.visible = true;
          // 三道同心收缩环紧贴主环，营造“越收越紧”的层次。
          const rr = Math.max(.55, r + (i - 1) * Math.max(.1, r * .075) + Math.sin(clock * 2.8 + i * 1.3) * .035);
          rg.mesh.scale.set(rr, .9, rr);
          rg.mesh.rotation.y = clock * (i % 2 ? -1 : 1) * (.45 + i * .22);
          const baseColor = i === 0 ? 0xff5d47 : (i === 1 ? 0xffad4d : 0xffd45a);
          rg.mat.color.setHex(finalWindow ? (i === 2 ? 0xfff3d6 : 0xffe27a) : baseColor);
          rg.mat.opacity = Math.min(1, (.34 - i * .045) * (.55 + .45 * u) * (.65 + .35 * pulse) + (finalWindow ? .18 + .1 * blink : 0));
        });
        rig.shock.forEach(s => { s.mesh.visible = false; });
      } else {
        const e = a.t - a.tele; const life = a.dur + a.fade; const k = clamp(e / life, 0, 1);
        const fade = Math.pow(1 - k, 1.55);
        rig.floor.visible = true; rig.floorMat.color.setHex(e < .11 ? 0xffe4ad : 0xff5d47);
        rig.floorMat.opacity = Math.max(0, .82 * fade + .26 * Math.exp(-e * 18));
        rig.dome.visible = e < life * .82;
        rig.dome.scale.setScalar(maxR * (1.02 + easeOut(k) * .85));
        rig.domeMat.color.setHex(e < .16 ? 0xffefc7 : 0xff7b5d); rig.domeMat.opacity = .3 * fade;
        rig.dome.rotation.y = clock * .8 + e * .9;
        rig.beam.visible = true;
        rig.beamMat.color.setHex(e < .19 ? 0xfff1ca : 0xff8a62);
        const bwid = maxR * (.19 + .3 * easeOut(k));
        rig.beam.scale.set(bwid, 6 + 2.8 * easeOut(k), bwid);
        rig.beamMat.opacity = Math.min(1, .96 * fade + .3 * Math.exp(-e * 13));
        rig.rings.forEach(rg => { rg.mesh.visible = false; });
        rig.shock.forEach((s, i) => {
          const st = clamp(e / (.34 + i * .13), 0, 1);
          s.mesh.visible = st < 1;
          const rr = maxR * (.12 + easeOut(st) * (1.25 + i * .5));
          s.mesh.scale.set(rr, 1, rr * (this.bd / this.bw) * .58 + rr * .42);
          s.mat.color.setHex(i ? 0xffad4d : 0xffe8b0);
          s.mat.opacity = Math.pow(1 - st, 1.2) * (i ? .55 : .95);
        });
      }
    }

    /* ---------------------------------------------------------------- attack visuals */
    _hazardMat(lengthW, color, opacity) {
      const tex = this.tex.hatch.clone(); tex.needsUpdate = true;
      tex.wrapS = T.RepeatWrapping; tex.wrapT = T.RepeatWrapping;
      tex.repeat.set(Math.max(.6, lengthW / 3.2), 1);
      const mat = new T.MeshBasicMaterial({
        map: tex, color: color === undefined ? 0xff5d47 : color, transparent: true,
        opacity: opacity === undefined ? .8 : opacity, depthWrite: false, blending: T.AdditiveBlending,
        toneMapped: false, side: T.DoubleSide
      });
      return { tex, mat };
    }

    _bandMesh(lengthW, widthW, color) {
      const h = this._hazardMat(lengthW, color, .85);
      const mesh = new T.Mesh(this.geos.planeFlat, h.mat);
      mesh.scale.set(lengthW, 1, Math.max(.055, widthW)); mesh.position.y = .05; mesh.renderOrder = 6;
      mesh.userData.ownMat = h.mat; mesh.userData.ownTex = h.tex;
      return { mesh, mat: h.mat, tex: h.tex };
    }

    _coreMesh(lengthW, widthW) {
      const mat = new T.MeshBasicMaterial({ color: 0xfff1d4, transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending, toneMapped: false, side: T.DoubleSide });
      const mesh = new T.Mesh(this.geos.planeFlat, mat);
      mesh.scale.set(lengthW, 1, Math.max(.045, widthW)); mesh.position.y = .059; mesh.renderOrder = 7;
      mesh.userData.ownMat = mat;
      return { mesh, mat };
    }

    createSlashVisual(a) {
      const lenW = a.len * this.S, widthW = 2 * a.hitHalf * this.S;
      const group = new T.Group(); this.fxGroup.add(group);
      const col = new T.Color();
      const lines = a.lines.map(l => {
        const band = this._bandMesh(lenW, widthW, 0xff5d47);
        band.mesh.position.set(this.wx(a.cx), .05, this.wz(l.cy)); band.mesh.rotation.y = -l.angle; group.add(band.mesh);
        const core = this._coreMesh(lenW, widthW * .12);
        core.mesh.position.copy(band.mesh.position); core.mesh.position.y = .059; core.mesh.rotation.y = -l.angle; group.add(core.mesh);
        return { band, core };
      });
      return {
        id: a.id, type: a.type, group,
        update: (G, clock) => {
          const hitting = a.t >= a.tele;
          let op, hot, widthK, scroll;
          if (!hitting) {
            const p = clamp(a.t / a.tele, 0, 1);
            const pulse = .72 + .28 * Math.sin(clock * 25);
            op = (.42 + .48 * p) * pulse; hot = .24 + .24 * p; widthK = 1; scroll = 1.05;
            col.setRGB(1, .36 + .25 * p, .26 + .15 * p);
          } else {
            const e = a.t - a.tele; const k = clamp(e / (a.dur + a.fade), 0, 1);
            const f = Math.pow(1 - k, 1.55);
            op = .24 + .76 * f; hot = f; widthK = 1 + .24 * easeOut(clamp(e / .16, 0, 1)); scroll = 2.8;
            col.setRGB(1, .9, .67);
          }
          for (const ln of lines) {
            ln.band.mat.color.copy(col); ln.band.mat.opacity = op;
            ln.band.mesh.scale.z = Math.max(.055, widthW * widthK);
            ln.band.tex.offset.x = -clock * scroll;
            ln.core.mat.color.copy(col); ln.core.mat.opacity = hot * (hitting ? .95 : .5);
            ln.core.mesh.scale.z = Math.max(.04, widthW * widthK * (hitting ? .27 : .115));
          }
        }
      };
    }

    createCrossVisual(a) {
      const lenW = this.fullLenW, widthW = 2 * a.hitHalf * this.S;
      const group = new T.Group(); this.fxGroup.add(group);
      const hBand = this._bandMesh(lenW, widthW, 0xff5d47);
      hBand.mesh.position.set(0, .05, this.wz(a.cy)); group.add(hBand.mesh);
      const vBand = this._bandMesh(lenW, widthW, 0xff5d47);
      vBand.mesh.position.set(this.wx(a.cx), .05, 0); vBand.mesh.rotation.y = -Math.PI / 2; group.add(vBand.mesh);
      const hCore = this._coreMesh(lenW, widthW * .12); hCore.mesh.position.set(0, .059, this.wz(a.cy)); group.add(hCore.mesh);
      const vCore = this._coreMesh(lenW, widthW * .12); vCore.mesh.position.set(this.wx(a.cx), .059, 0); vCore.mesh.rotation.y = -Math.PI / 2; group.add(vCore.mesh);
      const lines = [{ band: hBand, core: hCore }, { band: vBand, core: vCore }];
      const col = new T.Color();
      const warn = (ln, p, clock) => {
        const pulse = .72 + .28 * Math.sin(clock * 25);
        col.setRGB(1, .36 + .25 * p, .26 + .15 * p);
        ln.band.mat.color.copy(col); ln.band.mat.opacity = (.42 + .48 * p) * pulse;
        ln.band.mesh.scale.z = Math.max(.055, widthW);
        ln.band.tex.offset.x = -clock * 1.05;
        ln.core.mat.color.copy(col); ln.core.mat.opacity = .22 + .26 * p;
        ln.core.mesh.scale.z = Math.max(.04, widthW * .11);
      };
      const strike = (ln, e, clock, d) => {
        const k = clamp(e / d, 0, 1), f = Math.pow(1 - k, 1.5);
        const wk = 1 + .24 * easeOut(clamp(e / .14, 0, 1));
        col.setRGB(1, .9, .68);
        ln.band.mat.color.copy(col); ln.band.mat.opacity = .25 + .75 * f;
        ln.band.mesh.scale.z = Math.max(.055, widthW * wk); ln.band.tex.offset.x = -clock * 2.8;
        ln.core.mat.color.setRGB(1, .96, .82); ln.core.mat.opacity = f * .96;
        ln.core.mesh.scale.z = Math.max(.04, widthW * wk * .27);
      };
      return {
        id: a.id, type: a.type, group,
        update: (G, clock) => {
          const t1 = a.tele, t2 = a.tele + a.gap, d = a.dur + a.fade;
          if (a.t < t1) {
            warn(lines[0], clamp(a.t / t1, 0, 1), clock);
            warn(lines[1], clamp(a.t / t2, 0, 1), clock);
          } else {
            strike(lines[0], a.t - t1, clock, d);
            if (a.t < t2) warn(lines[1], clamp(a.t / t2, 0, 1), clock);
            else strike(lines[1], a.t - t2, clock, d);
          }
        }
      };
    }

    createLockVisual(a) {
      const group = new T.Group(); this.fxGroup.add(group);
      const rW = a.radius * this.S;
      const warningMat = new T.MeshBasicMaterial({ color: 0xffd45a, transparent: true, opacity: .8, depthWrite: false, blending: T.AdditiveBlending, toneMapped: false, side: T.DoubleSide });
      const ring = new T.Mesh(this.geos.ringFlat, warningMat); ring.position.y = .052; ring.renderOrder = 6; group.add(ring);
      const ringInner = new T.Mesh(this.geos.ringInner, warningMat); ringInner.position.y = .054; ringInner.renderOrder = 6; group.add(ringInner);
      const bars = new T.Group(); bars.position.y = .055; group.add(bars);
      const barH = new T.Mesh(this.geos.planeFlat, warningMat); barH.scale.set(1.48, 1, .065); barH.renderOrder = 6; bars.add(barH);
      const barV = new T.Mesh(this.geos.planeFlat, warningMat); barV.scale.set(.065, 1, 1.48); barV.renderOrder = 6; bars.add(barV);
      ring.userData.ownMat = warningMat; ringInner.userData.ownMat = warningMat; barH.userData.ownMat = warningMat; barV.userData.ownMat = warningMat;
      const discMat = new T.MeshBasicMaterial({ map: this.tex.glow, color: 0xffb34d, transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending, toneMapped: false });
      const disc = new T.Mesh(this.geos.circleFlat, discMat); disc.position.y = .047; disc.renderOrder = 5; disc.userData.ownMat = discMat; group.add(disc);
      const beamTex = this.tex.column.clone(); beamTex.needsUpdate = true;
      const beamMat = new T.MeshBasicMaterial({ map: beamTex, color: 0xff7a4d, transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide, toneMapped: false });
      const beam = new T.Mesh(this.geos.cylinder, beamMat); beam.position.y = .03; beam.renderOrder = 5; beam.userData.ownMat = beamMat; beam.userData.ownTex = beamTex; group.add(beam);
      const col = new T.Color();
      return {
        id: a.id, type: a.type, group,
        update: (G, clock) => {
          group.position.set(this.wx(a.cx), .01, this.wz(a.cy));
          const p = clamp(a.t / a.tele, 0, 1);
          const hit = a.t >= a.tele;
          if (!hit) {
            const soft = easeInOut(clamp((p - .22) / .58, 0, 1));
            const pulse = 1 + .045 * Math.sin(clock * (16 + p * 22));
            col.setRGB(1, .83 - .47 * soft, .35 - .08 * soft);
            warningMat.color.copy(col); warningMat.opacity = (.64 + .28 * p) * (.82 + .18 * Math.sin(clock * 22));
            ring.scale.setScalar(rW * pulse); ringInner.scale.setScalar(rW * (1.25 - .25 * p));
            bars.scale.setScalar(rW * pulse);
            bars.rotation.y = (1 - p) * 2.4 + Math.sin(clock * 1.8) * .1 * (1 - p);
            disc.visible = true; discMat.color.copy(col); discMat.opacity = (.09 + .1 * p) * (.8 + .2 * Math.sin(clock * 20));
            disc.scale.set(rW * 2.5, 1, rW * 2.5);
            beam.visible = false; beamMat.opacity = 0;
          } else {
            const e = a.t - a.tele; const k = clamp(e / (a.dur + a.fade), 0, 1);
            const f = Math.pow(1 - k, 1.5);
            warningMat.opacity = f * .28; ring.scale.setScalar(rW * (1 + .18 * k)); ringInner.scale.set(rW * (1 + .48 * k)); bars.scale.setScalar(rW * (1 + .18 * k));
            disc.visible = true; discMat.color.setHex(e < .12 ? 0xfff1c9 : 0xffb34d); discMat.opacity = f * .9; disc.scale.set(rW * (1 + .38 * easeOut(clamp(e / .2, 0, 1))), 1, rW * (1 + .38 * easeOut(clamp(e / .2, 0, 1))));
            beam.visible = true; beamMat.color.setHex(e < .1 ? 0xffe2b0 : 0xff8d5b);
            const bwid = rW * (1 + .35 * easeOut(clamp(e / .2, 0, 1)));
            beam.scale.set(bwid, 2.6 + 2.4 * easeOut(clamp(e / .18, 0, 1)), bwid);
            beamMat.opacity = Math.min(1, .25 + .75 * f);
          }
        }
      };
    }

    _spinBladeGeometry() {
      if (this._spinGeo) return this._spinGeo;
      const shape = new T.Shape();
      shape.moveTo(-1, .02);
      shape.quadraticCurveTo(-.12, .55, .96, .02);
      shape.quadraticCurveTo(-.1, -.22, -1, .02);
      const geo = new T.ExtrudeGeometry(shape, { depth: .16, bevelEnabled: true, bevelThickness: .035, bevelSize: .035, bevelSegments: 2, curveSegments: 18 });
      geo.rotateX(Math.PI / 2); geo.translate(0, .08, 0);
      this._spinGeo = geo;
      return geo;
    }

    createSpinVisual(a) {
      const group = new T.Group(); this.fxGroup.add(group);
      const cxW = this.wx(a.cx), czW = this.wz(a.cy);
      const radiusW = a.radius * this.S, hitDistW = a.hitDist * this.S;
      const ringMat = new T.MeshBasicMaterial({ color: 0xffad4d, transparent: true, opacity: .35, depthWrite: false, blending: T.AdditiveBlending, toneMapped: false, side: T.DoubleSide });
      const ring = new T.Mesh(this.geos.ringFlat, ringMat); ring.position.set(cxW, .043, czW); ring.scale.set(radiusW, 1, radiusW); ring.renderOrder = 5; ring.userData.ownMat = ringMat; group.add(ring);
      const hubMat = new T.MeshBasicMaterial({ color: 0xffd45a, transparent: true, opacity: .42, depthWrite: false, blending: T.AdditiveBlending, toneMapped: false, side: T.DoubleSide });
      const hub = new T.Mesh(this.geos.ringInner, hubMat); hub.position.set(cxW, .045, czW); hub.scale.set(hitDistW * .72, 1, hitDistW * .72); hub.renderOrder = 5; hub.userData.ownMat = hubMat; group.add(hub);
      const bladeMat = new T.MeshStandardMaterial({ color: 0xffb54d, emissive: 0xff6a22, emissiveIntensity: 1.25, metalness: .38, roughness: .27, transparent: true, opacity: .98, depthWrite: false });
      const glowMat = new T.MeshBasicMaterial({ map: this.tex.glow, color: 0xff9a3c, transparent: true, opacity: .25, depthWrite: false, blending: T.AdditiveBlending, toneMapped: false });
      const blades = [];
      const bladeCount = Math.max(2, a.blades || 2);
      for (let b = 0; b < bladeCount; b++) {
        const bg = new T.Group(); group.add(bg);
        const glow = new T.Mesh(this.geos.circleFlat, glowMat); glow.scale.set(hitDistW * 1.04, 1, hitDistW * 1.04); glow.position.y = -.07; glow.renderOrder = 4; bg.add(glow);
        const blade = new T.Mesh(this._spinBladeGeometry(), bladeMat);
        blade.scale.set(hitDistW / .95, hitDistW * 1.05, hitDistW / .95); blade.position.y = .11; blade.renderOrder = 6;
        bg.add(blade); blades.push(bg);
      }
      group.traverse(o => { if (o === ring || o === hub) return; });
      ring.userData.ownMat = ringMat; hub.userData.ownMat = hubMat;
      const glowProxy = blades[0].children[0]; glowProxy.userData.ownMat = glowMat;
      const bladeProxy = blades[0].children[1]; bladeProxy.userData.ownMat = bladeMat;
      return {
        id: a.id, type: a.type, group,
        update: (G, clock) => {
          const active = a.t >= a.tele;
          const e = a.t - a.tele;
          const clampedE = clamp(e, 0, a.dur);
          const after = a.t > a.tele + a.dur;
          const fadeK = clamp((a.t - (a.tele + a.dur)) / a.fade, 0, 1);
          const p = clamp(a.t / a.tele, 0, 1);
          ringMat.opacity = !active ? (.2 + .5 * p) * (.72 + .28 * Math.sin(clock * 22)) : after ? .34 * (1 - fadeK) : .36;
          ringMat.color.setRGB(1, .68 - .25 * p, .3 - .05 * p);
          ring.scale.set(radiusW * (1 + .025 * Math.sin(clock * 12)), 1, radiusW * (1 + .025 * Math.sin(clock * 12)));
          hubMat.opacity = !active ? (.18 + .35 * p) : after ? .3 * (1 - fadeK) : .3;
          hubMat.color.copy(ringMat.color);
          hub.rotation.y = clock * (active ? 2.4 : .8);
          bladeMat.opacity = !active ? (.28 + .24 * p) * (.75 + .25 * Math.sin(clock * 18)) : after ? .98 * (1 - fadeK) : .98;
          bladeMat.color.setRGB(1, .71 - .2 * p, .3 + .05 * p); bladeMat.emissiveIntensity = active && !after ? 1.55 : .75;
          glowMat.opacity = !active ? .06 + .07 * p : after ? .25 * (1 - fadeK) : .22 + .08 * Math.sin(clock * 32);
          ringMat.needsUpdate = true;
          const bladeTotal = blades.length;
          for (let b = 0; b < bladeTotal; b++) {
            const baseAng = b * Math.PI * 2 / bladeTotal;
            const ang = active ? a.start + baseAng + a.dir * a.omega * clampedE : a.start + baseAng;
            blades[b].position.set(cxW + Math.cos(ang) * radiusW, .06, czW + Math.sin(ang) * radiusW);
            blades[b].rotation.y = -(ang + Math.PI / 2);
            const shrink = after ? 1 - .25 * fadeK : 1;
            blades[b].scale.setScalar(shrink);
          }
        }
      };
    }

    _knifeAssets() {
      if (this.knifeAssets) return this.knifeAssets;
      const shape = new T.Shape();
      shape.moveTo(-.16, -.115); shape.lineTo(.5, -.155);
      shape.quadraticCurveTo(.9, -.125, 1.12, .025);
      shape.quadraticCurveTo(.82, .13, .42, .13);
      shape.lineTo(-.16, .115); shape.closePath();
      const bladeGeo = new T.ExtrudeGeometry(shape, { depth: .06, bevelEnabled: true, bevelThreshold: .2, bevelThickness: .02, bevelSize: .02, bevelSegments: 2, curveSegments: 12 });
      bladeGeo.translate(0, 0, -.03);
      const bladeMat = new T.MeshStandardMaterial({ color: 0xf3f5e9, metalness: .78, roughness: .23, emissive: 0x263b35, emissiveIntensity: .55 });
      const handleGeo = new T.CylinderGeometry(.078, .09, .45, 14); handleGeo.rotateZ(Math.PI / 2);
      const handleMat = new T.MeshStandardMaterial({ color: 0xffb53e, roughness: .34, metalness: .3, emissive: 0x512806, emissiveIntensity: .42 });
      const guardGeo = new T.CylinderGeometry(.11, .11, .075, 14); guardGeo.rotateZ(Math.PI / 2);
      const guardMat = new T.MeshStandardMaterial({ color: 0xffe7a3, roughness: .3, metalness: .5, emissive: 0x3d2e0a, emissiveIntensity: .3 });
      this.knifeAssets = { bladeGeo, bladeMat, handleGeo, handleMat, guardGeo, guardMat };
      return this.knifeAssets;
    }

    _makeKnifeModel() {
      const as = this._knifeAssets();
      const inner = new T.Group();
      const blade = new T.Mesh(as.bladeGeo, as.bladeMat); inner.add(blade);
      const handle = new T.Mesh(as.handleGeo, as.handleMat); handle.position.x = -.4; inner.add(handle);
      const guard = new T.Mesh(as.guardGeo, as.guardMat); guard.position.x = -.16; inner.add(guard);
      const pommel = new T.Mesh(this.geos.sphereLow, as.handleMat); pommel.scale.setScalar(.085); pommel.position.x = -.65; inner.add(pommel);
      inner.scale.setScalar(.88);
      return inner;
    }

    createKnivesVisual(a) {
      const group = new T.Group(); this.fxGroup.add(group);
      const retMat = new T.MeshBasicMaterial({ map: this.tex.reticle, color: 0xffad4d, transparent: true, opacity: .88, depthWrite: false, blending: T.AdditiveBlending, toneMapped: false, side: T.DoubleSide });
      const hitW = a.hitR * this.S;
      const items = a.knives.map((k, idx) => {
        const ret = new T.Mesh(this.geos.planeFlat, retMat);
        ret.position.set(this.wx(k.tx), .047, this.wz(k.ty)); ret.scale.set(hitW * 2, 1, hitW * 2); ret.renderOrder = 6; ret.userData.ownMat = retMat;
        group.add(ret);
        const outer = new T.Group(); outer.visible = false; group.add(outer);
        const inner = this._makeKnifeModel(); outer.add(inner);
        return { k, ret, outer, inner, idx };
      });
      const oxW = this.wx(a.ox !== undefined ? a.ox : this.arena.x + this.arena.w * .88);
      const ozW = this.wz(a.oy !== undefined ? a.oy : this.arena.y + 80);
      const flight = items.length ? items[0].k.flight : .42;
      const hop = clamp(Math.min(this.bw, this.bd) * .14, 1.0, 2.5);
      const startH = Math.max(1.05, this.rW * 1.85);
      const col = new T.Color();
      return {
        id: a.id, type: a.type, group,
        update: (G, clock) => {
          let landedAny = false, launchedAny = false;
          for (const item of items) {
            const k = item.k;
            const txW = this.wx(k.tx), tzW = this.wz(k.ty);
            const u = clamp((a.t - k.launchT) / Math.max(.01, k.flight || flight), 0, 1);
            if (a.t < k.launchT) {
              item.outer.visible = false; item.ret.visible = true;
              const s = hitW * 2 * (1 + .07 * Math.sin(clock * 15 + item.idx));
              item.ret.scale.set(s, 1, s);
            } else {
              launchedAny = true;
              const dWx = txW - oxW, dWz = tzW - ozW;
              const ang = Math.atan2(dWz, dWx);
              let x, z, y, rz;
              if (u < 1) {
                x = lerp(oxW, txW, u); z = lerp(ozW, tzW, u); y = lerp(startH, .6, u) + Math.sin(Math.PI * u) * hop;
                rz = -lerp(.14, 1.04, easeOut(u)) - Math.sin(Math.PI * u) * .9;
              } else {
                x = txW; z = tzW; const late = Math.max(0, a.t - k.landT);
                y = .6 + Math.sin(clock * 44) * .025 * Math.exp(-late * 11);
                rz = -1.04; landedAny = true;
              }
              item.outer.visible = true; item.outer.position.set(x, y, z); item.outer.rotation.y = -ang; item.inner.rotation.z = rz;
              const landed = u >= 1;
              item.ret.visible = !landed || (a.t - k.landT) < .16;
              const s = hitW * 2 * (landed ? 1.22 : (1 + .04 * Math.sin(clock * 22 + item.idx)));
              item.ret.scale.set(s, 1, s);
            }
          }
          retMat.opacity = .72 + .2 * Math.sin(clock * 12);
          if (landedAny) col.setHex(0xffe2a0); else if (launchedAny) col.setHex(0xffc05c); else col.setHex(0xffad4d);
          retMat.color.copy(col);
        }
      };
    }

    createVisual(a) {
      switch (a.type) {
        case 'slash': case 'storm': return this.createSlashVisual(a);
        case 'cross': return this.createCrossVisual(a);
        case 'lock': return this.createLockVisual(a);
        case 'spin': return this.createSpinVisual(a);
        case 'knives': return this.createKnivesVisual(a);
        default: return null;
      }
    }

    disposeVisual(v) {
      if (!v) return;
      const mats = new Set(), texs = new Set();
      v.group.traverse(o => {
        if (!o.userData) return;
        if (o.userData.ownMat) mats.add(o.userData.ownMat);
        if (o.userData.ownTex) texs.add(o.userData.ownTex);
      });
      if (v.extraDispose) v.extraDispose();
      if (v.group.parent) v.group.parent.remove(v.group);
      mats.forEach(m => { try { m.dispose(); } catch (e) {} });
      texs.forEach(t => { try { t.dispose(); } catch (e) {} });
    }

    clearAllVisuals() {
      for (const v of this.visuals.values()) this.disposeVisual(v);
      this.visuals.clear();
    }

    syncVisuals(G, clock) {
      const active = new Set();
      for (const a of G.attacks) { if (a.type !== 'nova') active.add(a.id); }
      for (const [id, v] of [...this.visuals]) {
        if (!active.has(id)) { this.disposeVisual(v); this.visuals.delete(id); }
      }
      for (const a of G.attacks) {
        if (a.type === 'nova') continue;
        let v = this.visuals.get(a.id);
        if (!v) {
          try { v = this.createVisual(a); } catch (err) { console.warn('3D attack visual failed:', a.type, err); v = null; }
          if (v) this.visuals.set(a.id, v);
        }
        if (v) v.update(G, clock);
      }
    }

    /* ---------------------------------------------------------------- camera / resize */
    wx(px) { return (px - (this.arena.x + this.arena.w / 2)) * this.S; }
    wz(py) { return (py - (this.arena.y + this.arena.h / 2)) * this.S; }

    fitCamera(aspect) {
      const tilt = 24 * Math.PI / 180;
      const dir = new T.Vector3(0, Math.cos(tilt), Math.sin(tilt));
      const target = this.camTarget.set(0, .27, 0);
      const cam = this.camera;
      cam.aspect = aspect; cam.fov = 36; cam.near = .1; cam.far = 240;
      const bw = this.bw, bd = this.bd, topRise = Math.max(.7, this.rW * 2.05 + .2);
      const corners = [];
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        corners.push(new T.Vector3(sx * bw * .5, 0, sz * bd * .5));
        if (sz < 0) corners.push(new T.Vector3(sx * bw * .5, topRise, sz * bd * .5));
      }
      const fits = (dist) => {
        cam.position.copy(target).addScaledVector(dir, dist); cam.lookAt(target); cam.updateProjectionMatrix(); cam.updateMatrixWorld();
        for (const c of corners) {
          this._tmp.copy(c).project(cam);
          if (Math.abs(this._tmp.x) > .915 || Math.abs(this._tmp.y) > .895) return false;
        }
        return true;
      };
      let lo = 2, hi = 120;
      for (let i = 0; i < 30; i++) { const mid = (lo + hi) / 2; if (fits(mid)) hi = mid; else lo = mid; }
      cam.position.copy(target).addScaledVector(dir, hi + .12); cam.lookAt(target); cam.updateMatrixWorld();
      this.camBase.copy(cam.position);
    }

    resize(G) {
      if (!G || !G.arena) return;
      const a = G.arena;
      this.arena = { x: a.x, y: a.y, w: a.w, h: a.h };
      this.S = 1 / 50;
      this.W = a.w; this.H = a.h; this.bw = a.w * this.S; this.bd = a.h * this.S;
      this.rW = G.player.r * this.S;
      const pr = Math.min(window.devicePixelRatio || 1, 1.75);
      this.renderer.setPixelRatio(pr);
      this.renderer.setSize(Math.max(2, Math.round(a.w)), Math.max(2, Math.round(a.h)), false);
      const cv = this.canvas;
      cv.style.left = a.x + 'px'; cv.style.top = a.y + 'px';
      cv.style.width = a.w + 'px'; cv.style.height = a.h + 'px';
      this.maxR = Math.hypot(this.bw, this.bd) / 2;
      this.fullLenW = Math.hypot(this.bw, this.bd) + 5.2;
      this.rebuildBoardGeometry();
      this.fitCamera(Math.max(.2, a.w / a.h));
      this.seedAmbient();
      const R = Math.max(this.bw, this.bd);
      this.keyLight.position.set(R * .28, Math.max(15, R * .95), R * .18 + 7);
      this.keyLight.target.position.set(0, 0, 0);
      const sc = this.keyLight.shadow.camera;
      sc.left = -R * .62; sc.right = R * .62; sc.top = R * .62; sc.bottom = -R * .62;
      sc.near = 1; sc.far = Math.max(70, R * 3.4); sc.updateProjectionMatrix();
      this.keyLight.shadow.needsUpdate = true;
      this.rimLight.position.set(-R * .38, Math.max(8, R * .48), -R * .24);
      this.redLight.distance = R * 1.7;
    }

    render(G, dt) {
      if (!G || !G.arena) return;
      const state = G.state;
      if (state === 'menu') {
        if (this.visuals.size) this.clearAllVisuals();
        this.lastGhostAt = -1;
        this.updatePlayer(G, 0); this.hunter.group.visible = false; this.novaRig.group.visible = false;
        for (const gh of this.ghosts) gh.mesh.visible = false;
        this.renderer.clear();
        return;
      }
      const clock = G.clock || 0;
      this.clock = clock;
      this.rW = G.player.r * this.S;
      this.updateAmbient(clock);
      this.updatePlayer(G, clock);
      this.updateHunter(G, clock);
      this.syncVisuals(G, clock);
      this.updateNova(G, clock);
      if (state === 'playing' && G.player.dashT > 0) {
        if (this.lastGhostAt < 0 || clock - this.lastGhostAt > .023 || clock < this.lastGhostAt) {
          this.spawnGhost(G, clock); this.lastGhostAt = clock;
        }
      } else if (state !== 'paused' && state !== 'evolving') {
        this.lastGhostAt = -1;
      }
      this.updateGhosts(G, clock);
      // pulsing edge strips + subtle scene response to full-screen attacks
      const novaOn = G.attacks.some(a => a.type === 'nova');
      this.borderGlowMat.opacity = .2 + .08 * Math.sin(clock * 2.6) + (novaOn ? .16 + .08 * Math.sin(clock * 17) : 0);
      this.borderMat.color.setHex(novaOn ? 0xff6b4f : (G.phase >= 2 ? 0xffb75a : 0xc8f261));
      for (let i = 0; i < this.pylons.length; i++) {
        const py = this.pylons[i]; py.rotation.y = clock * .4 * (i % 2 ? -1 : 1); py.position.y = .02 + Math.sin(clock * 1.7 + i) * .025;
        py.userData.cap.material.color.setHex(novaOn ? 0xff5d47 : (i % 2 ? 0xffad4d : 0xc8f261));
      }
      // camera shake stays entirely inside the 3D stage so UI remains rock steady
      const sh = G.shake || 0;
      if (sh > .02) {
        const sx = Math.sin(clock * 97.3) * .034 * sh, sy = Math.cos(clock * 83.1) * .03 * sh;
        this.camera.position.set(this.camBase.x + sx, this.camBase.y + sy, this.camBase.z);
        this.camera.lookAt(this.camTarget.x - sx * .3, this.camTarget.y, this.camTarget.z);
      } else {
        this.camera.position.copy(this.camBase); this.camera.lookAt(this.camTarget);
      }
      this.renderer.render(this.scene, this.camera);
    }
  }

  window.FruitWorld3D = FruitWorld3D;
})();
