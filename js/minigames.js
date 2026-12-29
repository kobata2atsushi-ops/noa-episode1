/* =========================================================
   N.O.A. Episode-Specific Canvas Mini-Games Registry
   (Plugged into engine.js via window.MiniGames)
   ========================================================= */
(() => {
  'use strict';

  const bind = (ctxApi) => ({
    State: ctxApi.State,
    cleanupStage: ctxApi.cleanupStage,
    updateHUD: ctxApi.updateHUD,
    setBPM: ctxApi.setBPM,
    clamp: ctxApi.clamp,
    toast: ctxApi.toast,
    flash: ctxApi.flash,
    vibrate: ctxApi.vibrate,
    transitionTo: ctxApi.transitionTo,
    createStoryPlayer: ctxApi.createStoryPlayer,
    AudioFX: window.AudioFX,
  });

  window.MiniGames = {
    mg1(ctxApi) {
      const { State, cleanupStage, updateHUD, setBPM, clamp, toast, flash, vibrate, transitionTo, createStoryPlayer, AudioFX } = bind(ctxApi);
    cleanupStage();
    const cfg = (ctxApi.episode && ctxApi.episode.mg1) || {};
    const backArea = cfg.backArea || 's1';
    const itemData = cfg.item || {};
    const itemId = itemData.id || 'key';
    State.step = 'mg1'; State.time = cfg.time || '02:40'; State.loc = cfg.loc || '排水溝の中（暗闇）';
    State.signal = cfg.signal || 'online'; State.usbActive = false; AudioFX.setRainMode(cfg.rainMode || 'outside'); updateHUD();

    const stage = document.getElementById('stage');
    stage.innerHTML = `
      <div class="scene-bar">
        <span class="scene-bar-left"><strong>ミニゲーム①</strong> ${cfg.barSub || '暗闇の手探り探索'}</span>
        <button class="hud-btn" id="mg1-back">戻る</button>
      </div>
      <div class="pane">
        <div class="mg-panel">
          <div class="mg-header">
            <h2 class="mg-title">${cfg.title || '泥の底から『錆びた鍵』を探せ'}</h2>
            <span class="pill" id="mg1-state">未発見</span>
          </div>
          <p class="mg-sub">${cfg.subHtml || '指で暗闇をなぞって探索。異物（ガラス片等）で心拍が上昇します。<strong>硬い金属の感触</strong>を捉えたら長押しで引き上げよう。'}</p>
          <div class="pad-wrap"><canvas id="mg1-canvas"></canvas></div>
          <div class="pad-feedback" id="mg1-feedback">指で画面をなぞってください…</div>
          <div class="btn-row">
            <button class="btn btn-ghost btn-sm" id="mg1-breathe">深呼吸する（BPM低下）</button>
            <button class="btn btn-amber btn-sm hidden" id="mg1-pull">${cfg.pullLabel || '鍵を引き上げる！'}</button>
          </div>
        </div>
      </div>
    `;
    document.getElementById('mg1-back').addEventListener('click', () => ctxApi.moveToArea(backArea));

    const canvas = document.getElementById('mg1-canvas');
    const ctx = canvas.getContext('2d');
    const feedback = document.getElementById('mg1-feedback');
    const statePill = document.getElementById('mg1-state');
    const pullBtn = document.getElementById('mg1-pull');
    const breatheBtn = document.getElementById('mg1-breathe');

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let w = 0, h = 0;
    const resize = () => {
      const r = canvas.getBoundingClientRect();
      w = Math.max(1, Math.floor(r.width)); h = Math.max(1, Math.floor(r.height));
      canvas.width = w * dpr; canvas.height = h * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const keyPos = { x: 0.22 + Math.random() * 0.56, y: 0.28 + Math.random() * 0.44 };
    const hazards = [];
    const hNames = cfg.hazards || ['割れたガラス片！', '冷たい何かが蠢いた…！', '鋭いブリキの切れ端！'];
    for (let i = 0; i < 3; i++) {
      let hx, hy, tries = 0;
      do { hx = 0.14 + Math.random() * 0.72; hy = 0.18 + Math.random() * 0.62; tries++; }
      while (Math.hypot(hx - keyPos.x, hy - keyPos.y) < 0.28 && tries < 40);
      hazards.push({ x: hx, y: hy, label: hNames[i], cooldown: 0 });
    }

    let finger = null, ripples = [], holdProgress = 0, found = false, lastBeep = 0, alive = true;
    const getPos = (e) => { const r = canvas.getBoundingClientRect(); return { x: clamp(e.clientX - r.left, 0, w), y: clamp(e.clientY - r.top, 0, h) }; };
    const onDown = (e) => { AudioFX.unlock(); canvas.setPointerCapture(e.pointerId); finger = getPos(e); ripples.push({ x: finger.x, y: finger.y, r: 4, a: 0.7, c: '130, 175, 195' }); };
    const onMove = (e) => { if (!finger) return; finger = getPos(e); if (Math.random() < 0.25) ripples.push({ x: finger.x, y: finger.y, r: 3, a: 0.45, c: '120, 160, 180' }); };
    const onUp = () => { finger = null; };
    canvas.addEventListener('pointerdown', onDown); canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp); canvas.addEventListener('pointercancel', onUp);
    window.addEventListener('resize', resize);

    breatheBtn.addEventListener('click', () => {
      AudioFX.breathe(); setBPM(State.bpm - 18);
      feedback.textContent = 'ふぅ……息を吐いて、脈が少し落ち着いた。'; toast('深呼吸：BPM低下');
    });

    pullBtn.addEventListener('click', () => {
      if (!alive) return; alive = false;
      ctxApi.giveItem(itemId); setBPM(86);
      ctxApi.showItemGet({
        eyebrow: itemData.eyebrow, name: itemData.name, desc: itemData.desc,
        imgSrc: ctxApi.getImage(itemData.img),
        msgTag: itemData.msgTag, msgType: itemData.msgType, msgLabel: itemData.msgLabel,
        msgText: itemData.msgText, okLabel: itemData.okLabel,
        onClose: () => ctxApi.moveToArea(backArea)
      });
    });

    const loop = (now) => {
      if (!alive) return;
      ctx.fillStyle = '#05080b'; ctx.fillRect(0, 0, w, h);
      const bgGrad = ctx.createRadialGradient(w * 0.5, h * 0.45, 10, w * 0.5, h * 0.5, w * 0.7);
      bgGrad.addColorStop(0, 'rgba(20, 32, 36, 0.35)'); bgGrad.addColorStop(1, 'rgba(4, 6, 8, 0.95)');
      ctx.fillStyle = bgGrad; ctx.fillRect(0, 0, w, h);

      if (State.debugHotspots) {
        ctx.strokeStyle = 'rgba(212,155,90,0.85)'; ctx.setLineDash([4, 3]);
        ctx.beginPath(); ctx.arc(keyPos.x * w, keyPos.y * h, 24, 0, Math.PI * 2); ctx.stroke();
        hazards.forEach(hz => { ctx.strokeStyle = 'rgba(212,77,77,0.85)'; ctx.beginPath(); ctx.arc(hz.x * w, hz.y * h, 24, 0, Math.PI * 2); ctx.stroke(); });
        ctx.setLineDash([]);
      }
      ripples = ripples.filter(rp => rp.a > 0.02);
      for (const rp of ripples) {
        rp.r += 1.6; rp.a *= 0.93; ctx.strokeStyle = `rgba(${rp.c}, ${rp.a})`; ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.arc(rp.x, rp.y, rp.r, 0, Math.PI * 2); ctx.stroke();
      }
      if (finger) {
        const fx = finger.x / w, fy = finger.y / h, dKey = Math.hypot(fx - keyPos.x, fy - keyPos.y);
        const prox = clamp(1 - dKey / 0.45, 0, 1);
        const sg = ctx.createRadialGradient(finger.x, finger.y, 4, finger.x, finger.y, 48);
        sg.addColorStop(0, dKey < 0.14 ? 'rgba(212, 155, 90, 0.55)' : `rgba(111, 211, 216, ${0.15 + prox * 0.25})`);
        sg.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = sg; ctx.beginPath(); ctx.arc(finger.x, finger.y, 48, 0, Math.PI * 2); ctx.fill();

        let hitHazard = false;
        for (const hz of hazards) {
          if (hz.cooldown > 0) hz.cooldown--;
          if (Math.hypot(fx - hz.x, fy - hz.y) < 0.11 && hz.cooldown <= 0) {
            hz.cooldown = 55; hitHazard = true; setBPM(State.bpm + 16); vibrate(55); AudioFX.signalDrop();
            ripples.push({ x: finger.x, y: finger.y, r: 8, a: 0.9, c: '212, 77, 77' });
            feedback.textContent = hz.label + '（深呼吸して落ち着こう）';
          }
        }
        if (!hitHazard) {
          if (dKey < 0.14) {
            holdProgress = clamp(holdProgress + 2.6, 0, 100);
            feedback.textContent = holdProgress < 100 ? `硬い金属の感触…！保持 (${Math.floor(holdProgress)}%)` : '『錆びた鍵』を掴んだ！ボタンを押して引き上げよう';
            if (now - lastBeep > 240) { lastBeep = now; AudioFX.metalClink(); }
            if (holdProgress >= 100 && !found) { found = true; statePill.textContent = '鍵を捕捉！'; statePill.classList.add('sig-online'); pullBtn.classList.remove('hidden'); vibrate([25, 30, 25]); }
            ctx.strokeStyle = `rgba(212, 155, 90, ${0.4 + holdProgress / 160})`; ctx.lineWidth = 2.5;
            ctx.beginPath(); ctx.arc(keyPos.x * w, keyPos.y * h, 14 + Math.sin(now / 120) * 2, 0, Math.PI * 2); ctx.stroke();
          } else if (dKey < 0.28) feedback.textContent = '……冷たい何かが近くにある気配。';
          else feedback.textContent = Math.sin(now / 450) > 0 ? 'ヌルヌルしたヘドロと落ち葉だけだ…' : '冷たい泥水の中を手探りしている…';
        }
      } else if (State.bpm > 88) setBPM(State.bpm - 0.04);
      State.activeLoops.push(requestAnimationFrame(loop));
    };
    State.activeLoops.push(requestAnimationFrame(loop));

    State.cleanupFn = () => {
      alive = false; window.removeEventListener('resize', resize);
      canvas.removeEventListener('pointerdown', onDown); canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp); canvas.removeEventListener('pointercancel', onUp);
    };
  }


    ,
    mg2b(ctxApi) {
      const { State, cleanupStage, updateHUD, setBPM, clamp, toast, flash, vibrate, transitionTo, createStoryPlayer, AudioFX } = bind(ctxApi);
    cleanupStage();
    State.step = 'mg2b'; State.time = '02:50'; State.loc = '鍵のメンテナンス';
    State.signal = 'weak'; State.usbActive = false; AudioFX.setRainMode('inside'); updateHUD();

    const stage = document.getElementById('stage');
    stage.innerHTML = `
      <div class="scene-bar">
        <span class="scene-bar-left"><strong>ミニゲーム②</strong> サビ落とし＆拭き取り</span>
        <button class="hud-btn" id="mg2b-back">戻る</button>
      </div>
      <div class="pane">
        <div class="mg-panel">
          <div class="mg-header">
            <h2 class="mg-title">鍵タグ『04』を再生せよ</h2>
            <span class="pill" id="mg2b-pct">0%</span>
          </div>
          <p class="mg-sub" id="mg2b-guide">① <strong>スプレー噴射</strong>：鍵の上をなぞって赤いサビに吹き付けてください。</p>
          <div class="btn-row">
            <button class="btn btn-amber btn-sm" id="mode-spray">① スプレー噴射</button>
            <button class="btn btn-ghost btn-sm" id="mode-wipe">② 汚れを拭き取る</button>
          </div>
          <div class="progress-bar"><div class="progress-fill" id="mg2b-bar"></div></div>
          <div class="pad-wrap" style="height:210px;"><canvas id="mg2b-canvas"></canvas></div>
          <div class="pad-feedback" id="mg2b-fb">まずは赤いサビにスプレーを吹き付けよう</div>
          <button class="btn btn-ghost hidden" id="mg2b-next">閉じる</button>
        </div>
      </div>
    `;
    document.getElementById('mg2b-back').addEventListener('click', () => ctxApi.moveToArea('s2'));

    const canvas = document.getElementById('mg2b-canvas');
    const ctx = canvas.getContext('2d');
    const bar = document.getElementById('mg2b-bar');
    const pctEl = document.getElementById('mg2b-pct');
    const fb = document.getElementById('mg2b-fb');
    const guide = document.getElementById('mg2b-guide');
    const btnSpray = document.getElementById('mode-spray');
    const btnWipe = document.getElementById('mode-wipe');
    const nextBtn = document.getElementById('mg2b-next');

    const w = 360, h = 210; canvas.width = w; canvas.height = h;
    const rustMask = document.createElement('canvas'); rustMask.width = w; rustMask.height = h; const rCtx = rustMask.getContext('2d');
    const foamMask = document.createElement('canvas'); foamMask.width = w; foamMask.height = h; const fCtx = foamMask.getContext('2d');

    const checkPoints = [];
    for (let x = 75; x <= 295; x += 18) checkPoints.push({ x, y: 100, sprayed: false, cleaned: false });
    for (let a = 0; a < Math.PI * 2; a += Math.PI / 4) checkPoints.push({ x: 90 + Math.cos(a) * 28, y: 100 + Math.sin(a) * 28, sprayed: false, cleaned: false });
    checkPoints.push({ x: 90, y: 100, sprayed: false, cleaned: false }, { x: 268, y: 122, sprayed: false, cleaned: false });

    rCtx.fillStyle = 'rgba(130, 52, 24, 0.92)';
    for (const p of checkPoints) { rCtx.beginPath(); rCtx.arc(p.x + (Math.random() - 0.5) * 10, p.y + (Math.random() - 0.5) * 10, 22, 0, Math.PI * 2); rCtx.fill(); }
    for (let i = 0; i < 75; i++) { rCtx.fillStyle = Math.random() > 0.5 ? 'rgba(92,34,14,0.85)' : 'rgba(168,78,36,0.7)'; rCtx.beginPath(); rCtx.arc(60 + Math.random() * 245, 65 + Math.random() * 72, 4 + Math.random() * 9, 0, Math.PI * 2); rCtx.fill(); }

    let mode = 'spray', drawing = false, lastSound = 0, completed = false;
    const setMode = (m) => {
      mode = m;
      btnSpray.className = m === 'spray' ? 'btn btn-amber btn-sm' : 'btn btn-ghost btn-sm';
      btnWipe.className = m === 'wipe' ? 'btn btn-primary btn-sm' : 'btn btn-ghost btn-sm';
      guide.innerHTML = m === 'spray' ? '① <strong>スプレー噴射</strong>：鍵の上をなぞって赤いサビに吹き付けてください。' : '② <strong>汚れを拭き取る</strong>：指でこすって泡とサビを落とすと番号が現れます！';
      fb.textContent = m === 'spray' ? 'スプレーを吹き付け中…' : 'こすって汚れを拭き取ろう！';
    };
    btnSpray.addEventListener('click', () => { AudioFX.click(); setMode('spray'); });
    btnWipe.addEventListener('click', () => { AudioFX.click(); setMode('wipe'); });

    const drawKeyBase = () => {
      const g = ctx.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#161b20'); g.addColorStop(1, '#0b0e12');
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      const sheen = ctx.createRadialGradient(180, 100, 20, 180, 100, 160);
      sheen.addColorStop(0, 'rgba(218,178,106,0.16)'); sheen.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = sheen; ctx.fillRect(0, 0, w, h);

      ctx.fillStyle = '#c89d58'; ctx.strokeStyle = '#6f5126'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(90, 100, 34, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#11161b'; ctx.beginPath(); ctx.arc(78, 100, 8, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#d4ac66'; ctx.fillRect(118, 91, 176, 18); ctx.strokeRect(118, 91, 176, 18);
      ctx.fillRect(240, 109, 14, 24); ctx.fillRect(262, 109, 10, 16); ctx.fillRect(278, 109, 14, 26);
      ctx.save(); ctx.translate(90, 144); ctx.rotate(-0.1);
      ctx.fillStyle = '#e2cfa0'; ctx.strokeStyle = '#6b5330'; ctx.lineWidth = 2;
      ctx.fillRect(-26, -15, 52, 32); ctx.strokeRect(-26, -15, 52, 32);
      ctx.fillStyle = '#241b11'; ctx.font = 'bold 20px monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('04', 0, 2);
      ctx.restore();
    };
    const redraw = () => { drawKeyBase(); ctx.drawImage(rustMask, 0, 0); ctx.drawImage(foamMask, 0, 0); };

    const updateProgress = () => {
      const sRatio = checkPoints.filter(p => p.sprayed).length / checkPoints.length;
      const cRatio = checkPoints.filter(p => p.cleaned).length / checkPoints.length;
      if (mode === 'spray' && sRatio >= 0.72) { setMode('wipe'); toast('じゅうぶん吹き付けた！次は拭き取ろう'); }
      const overall = Math.round(clamp(sRatio * 40 + cRatio * 60, 0, 100));
      bar.style.width = `${overall}%`; pctEl.textContent = `${overall}%`;
      if (cRatio >= 0.76 && !completed) {
        completed = true; ctxApi.setFlag('cleanKey04', true);
        rCtx.clearRect(0, 0, w, h); fCtx.clearRect(0, 0, w, h);
        bar.style.width = '100%'; pctEl.textContent = '100%'; pctEl.classList.add('sig-online');
        fb.textContent = '✨ タグ番号「04」の鍵がピカピカに再生した！';
        guide.innerHTML = '<strong>メンテナンス完了！</strong> 鍵番号「04」が使えるようになりました。';
        nextBtn.classList.remove('hidden'); AudioFX.metalClink(); vibrate([25, 30, 25]);
      }
      redraw();
    };

    const applyAt = (e) => {
      const r = canvas.getBoundingClientRect();
      const x = ((e.clientX - r.left) / r.width) * w, y = ((e.clientY - r.top) / r.height) * h;
      const now = performance.now();
      if (mode === 'spray') {
        if (now - lastSound > 90) { lastSound = now; AudioFX.sprayHiss(); }
        fCtx.fillStyle = 'rgba(218,240,245,0.38)';
        for (let i = 0; i < 4; i++) { fCtx.beginPath(); fCtx.arc(x + (Math.random() - 0.5) * 28, y + (Math.random() - 0.5) * 28, 7 + Math.random() * 8, 0, Math.PI * 2); fCtx.fill(); }
        checkPoints.forEach(p => { if (Math.hypot(p.x - x, p.y - y) < 36) p.sprayed = true; });
      } else {
        rCtx.globalCompositeOperation = 'destination-out'; fCtx.globalCompositeOperation = 'destination-out';
        rCtx.beginPath(); rCtx.arc(x, y, 28, 0, Math.PI * 2); rCtx.fill();
        fCtx.beginPath(); fCtx.arc(x, y, 32, 0, Math.PI * 2); fCtx.fill();
        rCtx.globalCompositeOperation = 'source-over'; fCtx.globalCompositeOperation = 'source-over';
        checkPoints.forEach(p => { if (Math.hypot(p.x - x, p.y - y) < 34) { p.sprayed = true; p.cleaned = true; } });
      }
      updateProgress();
    };
    canvas.addEventListener('pointerdown', (e) => { AudioFX.unlock(); canvas.setPointerCapture(e.pointerId); drawing = true; applyAt(e); });
    canvas.addEventListener('pointermove', (e) => { if (drawing) applyAt(e); });
    canvas.addEventListener('pointerup', () => { drawing = false; });
    canvas.addEventListener('pointercancel', () => { drawing = false; });
    nextBtn.addEventListener('click', () => ctxApi.moveToArea('s2'));
    redraw();
  }


    ,
    mg4(ctxApi) {
      const { State, cleanupStage, updateHUD, setBPM, clamp, toast, flash, vibrate, transitionTo, createStoryPlayer, AudioFX } = bind(ctxApi);
    cleanupStage();
    const cfg = (ctxApi.episode && ctxApi.episode.mg4) || {};
    const meta = (ctxApi.episode && ctxApi.episode.meta) || {};
    const backArea = cfg.backArea || meta.climaxArea || 's4';
    const vesselLabel = meta.vesselLabel || '右腕';
    const vesselNum = (meta.vesselCountBase || 0) + 1;
    const bgKey = cfg.bgImg || 'scene4';
    State.step = 'mg4'; State.time = cfg.time || '03:02'; State.loc = cfg.loc || 'カメラ起動中 / USB';
    State.signal = 'online'; State.usbActive = true; AudioFX.setRainMode(cfg.rainMode || 'platform'); updateHUD();

    const stage = document.getElementById('stage');
    stage.innerHTML = `
      <div class="scene-bar">
        <span class="scene-bar-left"><strong>心霊カメラ</strong> 『${vesselLabel}のカケラ』を撮影</span>
        <button class="hud-btn" id="mg4-back">戻る</button>
      </div>
      <div class="pane" style="gap:10px;">
        <div class="mg-panel" style="padding:10px;">
          <div class="mg-header">
            <h2 class="mg-title">ファインダーで残像を捕捉</h2>
            <span class="pill usb-on" id="cam-lock-pill">未合焦</span>
          </div>
          <p class="mg-sub">青白い『${vesselLabel}』を枠に収め、<strong>ピント</strong>を合わせてシャッターを切ってください。</p>
          <div class="cam-stage"><canvas id="cam-canvas"></canvas></div>
          <div class="cam-controls">
            <div class="focus-row">
              <label for="focus-slider">ピント</label>
              <input id="focus-slider" type="range" min="0" max="100" value="18" />
              <span class="focus-val" id="focus-val">18%</span>
            </div>
            <div class="shutter-wrap">
              <span style="font-family:var(--font-mono);font-size:11px;color:var(--muted);min-width:66px;text-align:right;" id="cam-hint">ピント調整</span>
              <button class="shutter-btn" id="btn-shutter" aria-label="シャッターを切る"></button>
              <span style="font-family:var(--font-mono);font-size:11px;color:var(--cyan);min-width:66px;" id="cam-clarity">鮮明 0%</span>
            </div>
          </div>
        </div>
      </div>
    `;
    document.getElementById('mg4-back').addEventListener('click', () => ctxApi.moveToArea(backArea));

    const canvas = document.getElementById('cam-canvas'); const ctx = canvas.getContext('2d');
    const slider = document.getElementById('focus-slider'); const focusVal = document.getElementById('focus-val');
    const lockPill = document.getElementById('cam-lock-pill'); const camHint = document.getElementById('cam-hint');
    const camClarity = document.getElementById('cam-clarity'); const shutterBtn = document.getElementById('btn-shutter');

    const w = 400, h = 300; canvas.width = w; canvas.height = h;
    const bgImg = new Image(); bgImg.src = ctxApi.getImage(bgKey);
    const targetFocus = 68 + Math.floor(Math.random() * 14);
    let reticle = { x: w * 0.56, y: h * 0.44 }, soul = { x: w * 0.45, y: h * 0.42 };
    let dragging = false, alive = true, lastClarity = 0;

    const setReticleFromEvent = (e) => {
      const r = canvas.getBoundingClientRect();
      reticle.x = clamp(((e.clientX - r.left) / r.width) * w, 40, w - 40);
      reticle.y = clamp(((e.clientY - r.top) / r.height) * h, 40, h - 40);
    };
    canvas.addEventListener('pointerdown', (e) => { AudioFX.unlock(); canvas.setPointerCapture(e.pointerId); dragging = true; setReticleFromEvent(e); });
    canvas.addEventListener('pointermove', (e) => { if (dragging) setReticleFromEvent(e); });
    canvas.addEventListener('pointerup', () => { dragging = false; });
    canvas.addEventListener('pointercancel', () => { dragging = false; });
    slider.addEventListener('input', () => { focusVal.textContent = `${slider.value}%`; });

    const loop = (now) => {
      if (!alive) return;
      const t = now * 0.001;
      soul.x = w * 0.44 + Math.sin(t * 0.9) * 26; soul.y = h * 0.42 + Math.cos(t * 1.1) * 14;
      const focusScore = clamp(1 - Math.abs(Number(slider.value) - targetFocus) / 42, 0, 1);
      const aimScore = clamp(1 - (Math.hypot(reticle.x - soul.x, reticle.y - soul.y) - 18) / 110, 0, 1);
      const clarity = Math.round(focusScore * aimScore * 100); lastClarity = clarity;

      ctx.clearRect(0, 0, w, h);
      if (bgImg.complete && bgImg.naturalWidth > 0) {
        const blurPx = (1 - focusScore) * 5;
        ctx.save(); ctx.filter = blurPx > 0.3 ? `blur(${blurPx.toFixed(1)}px) brightness(0.86)` : 'brightness(0.9)';
        ctx.drawImage(bgImg, 0, 0, w, h); ctx.restore();
      }
      ctx.save();
      const sAlpha = 0.32 + focusScore * 0.62;
      const isRawCam = !ctxApi.getFlag('spiritReleased');
      const glow = ctx.createRadialGradient(soul.x, soul.y, 4, soul.x, soul.y, 58);
      if (isRawCam) {
        glow.addColorStop(0, `rgba(255,148,148,${sAlpha})`); glow.addColorStop(0.5, `rgba(208,68,68,${sAlpha * 0.52})`); glow.addColorStop(1, 'rgba(208,68,68,0)');
      } else {
        glow.addColorStop(0, `rgba(170,244,255,${sAlpha})`); glow.addColorStop(0.5, `rgba(88,198,224,${sAlpha * 0.48})`); glow.addColorStop(1, 'rgba(88,198,224,0)');
      }
      ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(soul.x, soul.y, 58, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = isRawCam ? `rgba(255,180,180,${sAlpha})` : `rgba(214,250,255,${sAlpha})`; ctx.lineWidth = 4 + (1 - focusScore) * 5; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(soul.x - 18, soul.y + 24); ctx.quadraticCurveTo(soul.x - 4, soul.y - 4, soul.x + 12, soul.y - 14); ctx.stroke();
      ctx.lineWidth = 2.2;
      for (let i = -2; i <= 2; i++) { ctx.beginPath(); ctx.moveTo(soul.x + 12, soul.y - 14); ctx.lineTo(soul.x + 20 + i * 3, soul.y - 28 + Math.abs(i) * 2.5); ctx.stroke(); }
      ctx.restore();

      ctx.strokeStyle = 'rgba(255,255,255,0.14)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(w / 3, 0); ctx.lineTo(w / 3, h); ctx.moveTo((w * 2) / 3, 0); ctx.lineTo((w * 2) / 3, h);
      ctx.moveTo(0, h / 3); ctx.lineTo(w, h / 3); ctx.moveTo(0, (h * 2) / 3); ctx.lineTo(w, (h * 2) / 3); ctx.stroke();

      const locked = clarity >= 72;
      ctx.strokeStyle = locked ? '#6fd3d8' : 'rgba(240,245,248,0.78)'; ctx.lineWidth = locked ? 2.5 : 1.7;
      const rs = locked ? 34 : 42, b = 12, rx = reticle.x, ry = reticle.y;
      ctx.beginPath();
      ctx.moveTo(rx - rs, ry - rs + b); ctx.lineTo(rx - rs, ry - rs); ctx.lineTo(rx - rs + b, ry - rs);
      ctx.moveTo(rx + rs - b, ry - rs); ctx.lineTo(rx + rs, ry - rs); ctx.lineTo(rx + rs, ry - rs + b);
      ctx.moveTo(rx - rs, ry + rs - b); ctx.lineTo(rx - rs, ry + rs); ctx.lineTo(rx - rs + b, ry + rs);
      ctx.moveTo(rx + rs - b, ry + rs); ctx.lineTo(rx + rs, ry + rs); ctx.lineTo(rx + rs, ry + rs - b);
      ctx.stroke();

      ctx.fillStyle = 'rgba(6,10,14,0.65)'; ctx.fillRect(8, 8, 128, 22);
      ctx.fillStyle = '#e04f4f'; ctx.beginPath(); ctx.arc(19, 19, 4, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#e8eef2'; ctx.font = 'bold 11px monospace'; ctx.fillText('REC  USB://SAV', 29, 23);

      camClarity.textContent = `鮮明 ${clarity}%`;
      if (locked) { lockPill.textContent = '合焦 LOCK'; lockPill.className = 'pill sig-online'; camHint.textContent = '撮影OK！'; shutterBtn.classList.add('locked'); }
      else if (aimScore < 0.6) { lockPill.textContent = '枠外'; lockPill.className = 'pill sig-weak'; camHint.textContent = '残像へ移動'; shutterBtn.classList.remove('locked'); }
      else { lockPill.textContent = '未合焦'; lockPill.className = 'pill usb-on'; camHint.textContent = 'ピント調整'; shutterBtn.classList.remove('locked'); }
      State.activeLoops.push(requestAnimationFrame(loop));
    };
    State.activeLoops.push(requestAnimationFrame(loop));

    shutterBtn.addEventListener('click', () => {
      if (lastClarity < 62) { AudioFX.click(); toast('もう少し枠とピントを合わせよう！'); return; }
      alive = false; State.capturedPhotoUrl = canvas.toDataURL('image/jpeg', 0.86);
      AudioFX.shutter(); flash(1.0, 520); vibrate([40, 30, 80]); renderUSBSaveSequence();
    });
    State.cleanupFn = () => { alive = false; };

  function renderUSBSaveSequence() {
    cleanupStage(); ctxApi.setFlag('vesselSaved', true); State.usbActive = true; updateHUD();
    const purified = ctxApi.getFlag('spiritReleased');
    const filePurified = cfg.filePurified || 'IMG_1997_SHELL.RAW';
    const fileRaw = cfg.fileRaw || 'IMG_1997_CURSED.RAW';
    const linesPurified = cfg.linesPurified || [
      { type: 'narration', text: 'フラッシュと共に、自我の抜けた青白い残像が写真データとなり、スマホに挿さったUSBメモリの中へ吸い込まれていった。' },
      { type: 'noa', text: '「【第1の魂：右腕】の保存を完了（1 / 5）。――奇妙ですね。自我ノイズ（怨念・人格）が完全に抜け落ち、純粋な『器のフレーム』だけになっています。復活の燃料としては不完全ですが……まあ、肉体の形にはなります。次へ向かいましょう」', btnClass: 'btn-primary' }
    ];
    const linesRaw = cfg.linesRaw || [
      { type: 'narration', text: 'フラッシュと共に、歪み震える右腕の魂が引きずり込まれるようにUSBメモリへ封印された。画面が一瞬、冷たく赤く瞬く。' },
      { type: 'noa', text: '「【第1の魂：右腕】の完全保存を完了（1 / 5）。――素晴らしい。強い後悔と『自我ノイズ』がそのままUSBへ焼き付いています。この調子で残りの4つも、決して成仏させずに回収してください」', btnClass: 'btn-primary' }
    ];
    const endCode = meta.endingCode || 'EPISODE 01 COMPLETE';
    const endBtn = meta.endingBtnLabel || '第1話 結末を見る';
    const stage = document.getElementById('stage');
    stage.innerHTML = `
      <div class="pane">
        <div class="photo-frame">
          <img src="${State.capturedPhotoUrl || ctxApi.getImage(bgKey)}" alt="撮影された${vesselLabel}のカケラ" />
          <div class="photo-meta"><span>${purified ? filePurified : fileRaw}</span><span id="usb-pct">転送中 0%</span></div>
          <div class="progress-bar"><div class="progress-fill" id="usb-bar"></div></div>
        </div>
        <div id="s4-after"></div>
      </div>
    `;
    let p = 0; const bar = document.getElementById('usb-bar'); const pct = document.getElementById('usb-pct');
    const timer = setInterval(() => {
      p = Math.min(100, p + 8); bar.style.width = p + '%'; pct.textContent = p < 100 ? `USB保存中 ${p}%` : `USB保存完了 (${vesselNum} / 5)`;
      if (p >= 100) {
        clearInterval(timer);
        if (purified) AudioFX.noaPing(); else AudioFX.revealSting();
        createStoryPlayer(document.getElementById('s4-after'), purified ? linesPurified : linesRaw,
          () => transitionTo('ending', endCode, ctxApi.renderEnding), endBtn);
      }
    }, 85);
    State.cleanupFn = () => clearInterval(timer);
  }
  }
  };
})();
