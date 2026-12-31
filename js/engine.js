/* =========================================================
   N.O.A. Data-Driven Adventure Engine
   Loads episodes/<ep>.json and drives scenes, dialogues,
   inventory, echoes, keypads, deduction mode, and minigames.
   ========================================================= */
(() => {
  'use strict';

  let EP = null;
  let IMAGES = {};
  let DEFAULT_EP_ID = 'ep02';
  let currentEpId = DEFAULT_EP_ID;
  let EPISODE_CATALOG = [];

  const State = {
    step: 'title',
    area: 's1',
    time: '02:38',
    loc: '',
    signal: 'online',
    lastSignal: null,
    usbActive: false,
    bpm: 88,
    vesselSaved: false,
    debugHotspots: false,
    capturedPhotoUrl: null,
    visited: {},
    items: {},
    flags: {},
    echoes: {},
    echoSpotted: {},
    echoAnalyzed: {},
    equippedItem: null,
    tapCounts: {},
    logLines: [],
    cleanupFn: null,
    activeLoops: [],
    refreshExploreBar: null,
  };

  function clamp(v, min, max) { return Math.max(min, Math.min(max, v)); }
  function vibrate(ms) { try { if (navigator.vibrate) navigator.vibrate(ms); } catch (_) {} }
  function escapeHtml(s) {
    return String(s || '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
  }
  function getImage(key) { return key ? (IMAGES[key] || key) : ''; }

  function log(msg) {
    const ts = new Date().toTimeString().slice(0, 8);
    State.logLines.unshift(`[${ts}] ${msg}`);
    if (State.logLines.length > 40) State.logLines.pop();
    const el = document.getElementById('dbg-log'); if (el) el.textContent = State.logLines.join('\n');
    const st = document.getElementById('dbg-state');
    if (st) st.textContent = `state: ${State.step} | bpm:${Math.round(State.bpm)} | sig:${State.signal}`;
  }

  let toastTimer = null;
  function toast(msg, dur = 2400) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), dur);
  }
  function flash(alpha = 0.92, dur = 220) {
    const el = document.getElementById('flash-overlay');
    if (!el) return;
    el.style.transition = 'opacity 0.04s ease';
    el.style.opacity = String(alpha);
    setTimeout(() => { el.style.transition = `opacity ${dur}ms ease`; el.style.opacity = '0'; }, 55);
  }

  function echoCount() {
    if (!EP || !EP.echoes) return 0;
    return EP.echoes.order.filter(id => !!State.echoes[id]).length;
  }
  function analyzedCount() {
    if (!EP || !EP.echoes) return 0;
    return EP.echoes.order.filter(id => !!State.echoAnalyzed[id]).length;
  }
  function pendingAnalysisCount() {
    if (!EP || !EP.echoes) return 0;
    return EP.echoes.order.filter(id => !!State.echoes[id] && !State.echoAnalyzed[id]).length;
  }
  function totalEchoCount() { return (EP && EP.echoes && EP.echoes.order) ? EP.echoes.order.length : 6; }
  function minEcho() { return (EP && EP.meta && EP.meta.minEchoForDeduction) || totalEchoCount(); }
  function needEchoCount() { return Math.max(0, minEcho() - analyzedCount()); }
  function getDeductionItems() {
    const list = EP && EP.meta && EP.meta.deductionItems;
    return (Array.isArray(list) && list.length > 0) ? list : ['letter', 'reply'];
  }
  function hasAllDeductionItems() {
    return getDeductionItems().every(id => !!State.items[id]);
  }
  function hasAnyDeductionItem() {
    return getDeductionItems().some(id => !!State.items[id]);
  }
  function isDeductionItem(id) {
    return getDeductionItems().includes(id);
  }
  function resolveAccent(toneOrKey, explicitAccent) {
    if (explicitAccent) return String(explicitAccent);
    const sp = EP && EP.speakers && EP.speakers[toneOrKey];
    if (sp && sp.accent) return String(sp.accent);
    if (toneOrKey === 'aoi') return 'mint';
    if (toneOrKey === 'mio') return 'amber';
    if (toneOrKey === 'noa') return 'rose';
    if (toneOrKey === 'narration') return 'slate';
    return 'cyan';
  }
  function getCatalogEntry(epId) {
    return EPISODE_CATALOG.find(e => e.id === epId) || null;
  }
  function canStartDeduction() {
    return hasAllDeductionItems() && analyzedCount() >= minEcho() && !State.flags.deductionSolved;
  }
  function isOfflineArea() { return State.signal === 'offline'; }
  function offlineZonesLabel() { return (EP && EP.meta && EP.meta.offlineZonesHint) || 'ロッカー室／駅務室'; }

  let noaPushTimer = null;
  function showNoaPushBanner(mode, title, body, dur = 3400) {
    const el = document.getElementById('noa-push-banner');
    if (!el) return;
    document.getElementById('npb-title').textContent = title || 'N.O.A.';
    document.getElementById('npb-body').textContent = body || '';
    el.className = 'noa-push-banner ' + (mode === 'offline' ? 'offline' : mode === 'weak' ? 'weak' : 'online') + ' show';
    clearTimeout(noaPushTimer);
    noaPushTimer = setTimeout(() => { el.classList.remove('show'); }, dur);
  }

  function handleSignalTransition(prevSig, nextSig, suppressSfx = false) {
    if (!prevSig || prevSig === nextSig) return;
    const offHint = offlineZonesLabel();
    if (nextSig === 'offline') {
      if (!suppressSfx) { AudioFX.signalDrop(); vibrate([35, 25]); }
      showNoaPushBanner('offline', 'SIGNAL LOST // 圏外（監視遮断）', 'N.O.A.の監視リンクを遮断 ―― 手紙の確認や状況推理が安全にできます。', 3600);
    } else if (nextSig === 'online') {
      if (!suppressSfx) { AudioFX.noaPing(); vibrate([30, 25]); }
      showNoaPushBanner('online', '● N.O.A. // 監視再開', 'オンライン復帰を検知。端末の監視を再開しました。', 3200);
    } else if (nextSig === 'weak' && prevSig === 'offline') {
      showNoaPushBanner('weak', 'SIGNAL WEAK // 監視不安定', `電波が戻り始めています。${offHint}へ戻れば再び圏外です。`, 3000);
    }
  }

  function tryStartDeduction(returnArea) {
    if (isOfflineArea()) {
      transitionTo('deduce', 'MEMORY SYNC // 状況推理', () => renderDeductionMode(returnArea || State.area));
      return true;
    }
    AudioFX.revealSting();
    vibrate([45, 30, 55]);
    flash(0.28, 220);
    const sigLabel = State.signal === 'online' ? 'オンライン（N.O.A. 監視中）' : '電波不安定（監視圏内）';
    const offHint = offlineZonesLabel();
    showNoaPushBanner('online', '● N.O.A. // 監視警告', '不審な思考ログ・作戦立案を検知。不要な行動は控えなさい。', 3800);
    openModal('⚠ 圏外でないと推理できない', `
      <div class="modal-surv-bar ${State.signal === 'online' ? 'online' : 'weak'}">● ${sigLabel} ―― 監視リンク接続中</div>
      <p style="margin:0 0 8px;line-height:1.75;font-size:13px;">
        「まずい、ここは電波が届いている……！<br>
        今ここでN.O.A.を出し抜く作戦を整理したら、画面ごと監視に気づかれてしまう。」
      </p>
      <p style="margin:0;line-height:1.65;font-size:12.5px;color:#9df0f5;">
        電波の届かない<strong>「圏外エリア（${escapeHtml(offHint)}）」</strong>へ移動してから、写真アルバムで状況推理を始めよう！
      </p>
    `);
    return false;
  }
  function fmt(str) {
    return String(str || '')
      .replaceAll('{totalEcho}', String(totalEchoCount()))
      .replaceAll('{echoCount}', String(echoCount()))
      .replaceAll('{analyzedCount}', String(analyzedCount()))
      .replaceAll('{needEcho}', String(needEchoCount()));
  }

  function evalWhen(w) {
    if (!w) return true;
    if (w.all) return w.all.every(evalWhen);
    if (w.any) return w.any.some(evalWhen);
    if (w.inArea !== undefined) return State.area === w.inArea;
    if (w.flag !== undefined) return !!State.flags[w.flag];
    if (w.notFlag !== undefined) return !State.flags[w.notFlag];
    if (w.hasItem !== undefined) return !!State.items[w.hasItem];
    if (w.notItem !== undefined) return !State.items[w.notItem];
    if (w.hasEcho !== undefined) return !!State.echoes[w.hasEcho];
    if (w.notEcho !== undefined) return !State.echoes[w.notEcho];
    if (w.analyzedEcho !== undefined) return !!State.echoAnalyzed[w.analyzedEcho];
    if (w.notAnalyzedEcho !== undefined) return !State.echoAnalyzed[w.notAnalyzedEcho];
    if (w.equipped !== undefined) return State.equippedItem === w.equipped;
    if (w.canDeduce !== undefined) return canStartDeduction() === !!w.canDeduce;
    if (w.echoCountGte !== undefined) return echoCount() >= w.echoCountGte;
    if (w.analyzedCountGte !== undefined) return analyzedCount() >= w.analyzedCountGte;
    return true;
  }

  function pickRule(rules) {
    if (!Array.isArray(rules)) return null;
    for (const r of rules) {
      if (evalWhen(r.when)) return r;
    }
    return null;
  }

  function updateHUD() {
    const onTitle = State.step === 'title';
    const onPrologue = State.step === 'prologue';
    document.getElementById('hud').classList.toggle('hidden', onTitle);
    document.getElementById('sub-hud').classList.toggle('hidden', onTitle);
    document.getElementById('hud-time').textContent = State.time;
    document.getElementById('hud-loc').textContent = State.loc;

    const appEl = document.getElementById('app');
    if (appEl) appEl.dataset.signal = (onTitle || onPrologue) ? '' : State.signal;

    const sigEl = document.getElementById('hud-sig');
    const bars = document.getElementById('sig-bars');
    const sigTxt = document.getElementById('sig-text');
    sigEl.className = 'pill ' + (State.signal === 'online' ? 'sig-online' : State.signal === 'weak' ? 'sig-weak' : 'sig-offline');
    bars.className = 'sig-bars ' + (State.signal === 'weak' ? 'weak' : State.signal === 'offline' ? 'off' : '');
    sigTxt.textContent = State.signal === 'online' ? (State.usbActive ? '復帰' : 'オンライン') : State.signal === 'weak' ? '不安定' : '圏外';

    const survPill = document.getElementById('surv-pill');
    const survText = document.getElementById('surv-text');
    if (survPill && survText) {
      survPill.classList.toggle('hidden', onTitle || onPrologue);
      survPill.className = 'surv-pill ' + (State.signal === 'online' ? 'online' : State.signal === 'weak' ? 'weak' : 'offline') + ((onTitle || onPrologue) ? ' hidden' : '');
      survText.textContent = State.signal === 'online' ? 'N.O.A. 監視中' : State.signal === 'weak' ? '監視不安定' : '監視遮断・安全';
    }

    const vesselBase = (EP && EP.meta && EP.meta.vesselCountBase) || 0;
    const vesselNow = vesselBase + (State.flags.vesselSaved ? 1 : 0);

    const usbEl = document.getElementById('hud-usb');
    usbEl.classList.toggle('hidden', !State.usbActive);
    usbEl.classList.toggle('usb-on', State.usbActive);
    usbEl.textContent = State.flags.vesselSaved ? `USB ${vesselNow}/5` : 'USB接続中';

    const bpmInt = Math.round(State.bpm);
    const bpmVal = document.getElementById('bpm-val');
    const heart = document.getElementById('bpm-heart');
    const ecg = document.getElementById('ecg-line');
    bpmVal.textContent = `${bpmInt} BPM`;
    heart.style.animationDuration = `${(60 / clamp(bpmInt, 60, 150)).toFixed(2)}s`;
    heart.className = 'bpm-heart' + (bpmInt >= 115 ? ' danger' : bpmInt >= 98 ? ' warn' : '');
    const color = bpmInt >= 115 ? '#d44d4d' : bpmInt >= 98 ? '#d49b5a' : '#6fd3d8';
    ecg.setAttribute('stroke', color);
    bpmVal.style.color = bpmInt >= 115 ? '#ffb5b5' : bpmInt >= 98 ? '#f2cf9e' : '#e8eef2';
    document.getElementById('panic-vignette').style.opacity = String(clamp((State.bpm - 102) / 36, 0, 1) * 0.9);

    const totalSouls = (EP && EP.meta && EP.meta.totalSouls) || 5;
    const orbsWrap = document.getElementById('hud-soul-orbs');
    const vChip = document.getElementById('vessel-chip');
    const vCount = document.getElementById('vessel-count');
    const curSaved = !!State.flags.vesselSaved;
    const curPurified = !!State.flags.spiritReleased;
    if (orbsWrap) {
      const orbs = orbsWrap.querySelectorAll('.soul-orb');
      orbs.forEach((orb, idx) => {
        orb.className = 'soul-orb';
        if (idx < vesselBase) orb.classList.add('past');
        else if (idx === vesselBase && curSaved) orb.classList.add(curPurified ? 'purified' : 'raw');
      });
    }
    vChip.classList.toggle('lit', curSaved && !curPurified);
    vChip.classList.toggle('lit-purified', curSaved && curPurified);
    vCount.textContent = `魂 ${vesselNow}/${totalSouls}`;
    AudioFX.updateStatusUI();
    const st = document.getElementById('dbg-state');
    if (st) st.textContent = `ep:${currentEpId} | state:${State.step} | bpm:${bpmInt} | sig:${State.signal}`;
  }

  function setBPM(val) { State.bpm = clamp(val, 68, 145); updateHUD(); }
  function cleanupStage() {
    if (State.cleanupFn) { try { State.cleanupFn(); } catch (_) {} State.cleanupFn = null; }
    State.refreshExploreBar = null;
    State.activeLoops.forEach(id => cancelAnimationFrame(id)); State.activeLoops = [];
  }

  function transitionTo(step, label, fn) {
    const curtain = document.getElementById('transition-curtain');
    const cText = document.getElementById('curtain-text');
    cText.textContent = label || '';
    curtain.classList.add('active');
    setTimeout(() => {
      cleanupStage();
      State.step = step;
      document.getElementById('stage').scrollTop = 0;
      fn();
      updateHUD();
      setTimeout(() => { cText.textContent = ''; curtain.classList.remove('active'); }, 120);
    }, 260);
  }

  function resetProgress() {
    State.area = EP.meta.startArea || 's1';
    State.bpm = 88;
    State.lastSignal = null;
    State.vesselSaved = false;
    State.capturedPhotoUrl = null;
    State.usbActive = false;
    State.equippedItem = null;
    State.flags = { ...(EP.initialFlags || {}) };
    State.items = {};
    Object.keys(EP.items || {}).forEach(k => { State.items[k] = false; });
    State.echoes = {};
    State.echoSpotted = {};
    State.echoAnalyzed = {};
    (EP.echoes.order || []).forEach(k => {
      State.echoes[k] = false;
      State.echoSpotted[k] = false;
      State.echoAnalyzed[k] = false;
    });
    State.visited = {};
    State.tapCounts = {};
    Object.keys(EP.areas || {}).forEach(k => {
      State.visited[k] = k === State.area;
      State.tapCounts[k] = 0;
    });
  }

  function openModal(title, htmlContent) {
    document.getElementById('modal-title').textContent = title;
    document.getElementById('modal-body').innerHTML = htmlContent;
    document.getElementById('modal').classList.remove('hidden');
  }
  function closeModal() { document.getElementById('modal').classList.add('hidden'); }

  function getPortraitSide(type, tag) {
    const sp = EP && EP.speakers && EP.speakers[type];
    if (sp && sp.side) return sp.side;
    const t = String(tag || '');
    if (type === 'noa' || t.includes('N.O.A.')) return 'right';
    if (type === 'mio' || t.includes('澪') || t.includes('雫')) return 'left';
    return null;
  }
  function applyPortraitPair(leftEl, rightEl, side) {
    if (leftEl) {
      const img = leftEl.querySelector('img');
      if (side === 'left') { const s = getImage('face_mio'); if (img && img.src !== s) img.src = s; leftEl.classList.remove('hidden'); }
      else leftEl.classList.add('hidden');
    }
    if (rightEl) {
      const img = rightEl.querySelector('img');
      if (side === 'right') { const s = getImage('face_noa'); if (img && img.src !== s) img.src = s; rightEl.classList.remove('hidden'); }
      else rightEl.classList.add('hidden');
    }
  }

  /* =========================================================
     Item Acquisition Overlay
     ========================================================= */
  let igOnClose = null, igOnAction = null, igTwTimer = null, igTwFull = '', igTwTyping = false;
  const igFinishTw = () => {
    if (!igTwTyping) return;
    igTwTyping = false;
    if (igTwTimer) { clearTimeout(igTwTimer); igTwTimer = null; }
    document.getElementById('ig-msg-text').textContent = igTwFull;
  };
  function showItemGet({ eyebrow, name, desc, imgSrc, icon, accent, msgTag, msgType, msgLabel, msgText, actionLabel, actionClass, onAction, okLabel, onClose }) {
    const ov = document.getElementById('item-get-overlay');
    const card = document.getElementById('ig-card');
    const vis = document.getElementById('ig-visual');
    const descEl = document.getElementById('ig-desc');
    const msgBox = document.getElementById('ig-msg-box');
    const msgTagEl = document.getElementById('ig-msg-tag');
    const msgLabelEl = document.getElementById('ig-msg-label');
    const msgTextEl = document.getElementById('ig-msg-text');
    const actBtn = document.getElementById('ig-action');
    const btn = document.getElementById('ig-ok');

    if (igTwTimer) { clearTimeout(igTwTimer); igTwTimer = null; }
    igTwTyping = false;

    document.getElementById('ig-eyebrow').textContent = eyebrow || 'ITEM ACQUIRED';
    document.getElementById('ig-title').textContent = name || 'アイテム';
    descEl.textContent = desc || '';
    descEl.classList.toggle('hidden', !desc);

    card.className = 'item-get-card' + (accent === 'cyan' ? ' cyan' : '');
    btn.className = 'btn ' + (accent === 'cyan' ? 'btn-primary' : 'btn-amber');
    btn.style.width = '100%';
    btn.textContent = okLabel || '手に入れた（閉じる）';

    vis.innerHTML = imgSrc
      ? `<img src="${imgSrc}" alt="${escapeHtml(name || '')}" />`
      : `<div style="font-size:52px;filter:drop-shadow(0 6px 18px rgba(212,155,90,0.45));">${icon || '📦'}</div>`;

    if (actionLabel && onAction) {
      actBtn.textContent = actionLabel;
      actBtn.className = 'btn btn-sm ' + (actionClass || 'btn-ghost');
      actBtn.style.width = '100%';
      actBtn.classList.remove('hidden');
      igOnAction = onAction;
    } else {
      actBtn.classList.add('hidden');
      igOnAction = null;
    }

    if (msgText) {
      msgTagEl.textContent = msgTag || '発見！';
      msgTagEl.className = 'speaker-tag ' + (msgType || 'clue');
      msgLabelEl.textContent = msgLabel || '';
      msgTextEl.textContent = '';
      applyPortraitPair(document.getElementById('ig-pt-left'), document.getElementById('ig-pt-right'), getPortraitSide(msgType, msgTag));
      msgBox.classList.remove('hidden');
      igTwFull = fmt(msgText);
      igTwTyping = true;
      let i = 0;
      const tick = () => {
        if (!igTwTyping) return;
        if (i >= igTwFull.length) { igTwTyping = false; return; }
        const ch = igTwFull[i++];
        msgTextEl.textContent += ch;
        AudioFX.textBlip(msgType || 'narration', ch);
        const delay = (ch === '。' || ch === '！' || ch === '？' || ch === '\n') ? 110 : (ch === '、' || ch === '…' || ch === '―') ? 70 : 26;
        igTwTimer = setTimeout(tick, delay);
      };
      igTwTimer = setTimeout(tick, 220);
    } else {
      msgBox.classList.add('hidden');
    }

    igOnClose = onClose || null;
    ov.classList.remove('hidden');
    card.style.animation = 'none'; void card.offsetWidth; card.style.animation = '';
    card.scrollTop = 0;
    AudioFX.itemGetJingle(accent || 'amber');
    vibrate([25, 35, 25]);
  }

  /* =========================================================
     Psychic Camera Viewfinder & Photo Evidence Inspector
     ========================================================= */
  let echoOverlayTimer = null;
  function getAreaCameraState(areaId) {
    const areaCfg = EP && EP.areas && EP.areas[areaId];
    const targets = (areaCfg && areaCfg.cameraTargets) || [];
    for (const t of targets) {
      if (t.when && !evalWhen(t.when)) continue;
      if (State.echoSpotted[t.echo] && !State.echoes[t.echo]) return { mode: 'shoot', echo: t.echo };
    }
    for (const t of targets) {
      if (t.when && !evalWhen(t.when)) continue;
      if (State.echoes[t.echo] && !State.echoAnalyzed[t.echo]) return { mode: 'inspect', echo: t.echo };
    }
    for (const t of targets) {
      if (t.when && !evalWhen(t.when)) continue;
      if (!State.echoes[t.echo]) return { mode: 'unspotted', echo: t.echo };
    }
    return { mode: 'none', echo: null };
  }
  function updateEchoChip() {
    const el = document.getElementById('ex-echo-chip');
    const total = (EP && EP.echoes && EP.echoes.order) ? EP.echoes.order.length : 6;
    if (el) {
      const a = analyzedCount();
      const pend = pendingAnalysisCount();
      const ready = canStartDeduction();
      if (ready && isOfflineArea()) {
        el.textContent = `🖼 ${a}/${total}・推理OK`;
        el.className = 'album-chip-btn ready';
      } else if (ready) {
        el.textContent = `🖼 ${a}/${total}・圏外で推理`;
        el.className = 'album-chip-btn need-offline';
      } else if (pend > 0) {
        el.textContent = `🖼 ${a}/${total} (未解析${pend})`;
        el.className = 'album-chip-btn pending';
      } else {
        el.textContent = `🖼 写真 ${a}/${total}`;
        el.className = 'album-chip-btn' + (a >= total ? ' full' : '');
      }
    }
    const camBtn = document.getElementById('ex-cam-btn');
    if (camBtn) {
      const st = getAreaCameraState(State.area);
      if (st.mode === 'shoot') {
        camBtn.className = 'cam-trigger-btn has-signal';
        camBtn.innerHTML = `<span class="cam-signal-dot"></span><span>📷 撮影反応</span>`;
      } else if (st.mode === 'inspect') {
        camBtn.className = 'cam-trigger-btn has-signal';
        camBtn.innerHTML = `<span class="cam-signal-dot"></span><span>🔍 写真解析</span>`;
      } else {
        camBtn.className = 'cam-trigger-btn';
        camBtn.innerHTML = `<span class="cam-signal-dot"></span><span>📷 カメラ</span>`;
      }
    }
    if (State.refreshExploreBar) State.refreshExploreBar();
  }
  function updateEfScrollHint() {
    const sc = document.getElementById('ef-dlg-scroll');
    const wrap = document.getElementById('ef-dlg-wrap');
    const hint = document.getElementById('ef-scroll-hint');
    if (!sc || !wrap || !hint) return;
    const more = sc.scrollHeight - sc.scrollTop - sc.clientHeight > 12;
    wrap.classList.toggle('has-more', more);
    hint.classList.toggle('hidden', !more);
  }
  function flashEchoOverlay(ts, who) {
    const ov = document.getElementById('echo-overlay');
    if (!ov) return;
    document.getElementById('echo-ts').textContent = ts || '';
    document.getElementById('echo-who').textContent = who || '残留思念';
    ov.classList.add('active');
    clearTimeout(echoOverlayTimer);
    echoOverlayTimer = setTimeout(() => ov.classList.remove('active'), 3600);
  }

  // Camera Viewfinder state & launcher
  let cvfActiveId = null, cvfOpts = {}, cvfShooting = false;
  function openCameraViewfinder(echoId, opts = {}) {
    const def = EP && EP.echoes && EP.echoes.defs && EP.echoes.defs[echoId];
    if (!def) return;
    if (State.echoes[echoId] && !opts.forceShoot) {
      openEchoFlashback(echoId, { ...opts, isNew: false });
      return;
    }
    cvfActiveId = echoId;
    cvfOpts = opts || {};
    cvfShooting = false;
    const ov = document.getElementById('camera-vf-overlay');
    const frame = document.getElementById('cvf-frame');
    const shutter = document.getElementById('cvf-shutter');
    const banner = document.getElementById('cvf-dev-banner');
    if (!ov || !frame) return;

    frame.classList.remove('developed');
    banner.classList.add('hidden');
    shutter.disabled = false;
    document.getElementById('cvf-present-img').src = getImage(def.presentImg || def.img);
    document.getElementById('cvf-ghost-img').src = getImage(def.img || 'cut_1997');
    document.getElementById('cvf-place').textContent = def.place || '';
    document.getElementById('cvf-tag').textContent = `${def.ts || '1997.10.14'} 反応検知`;
    const syncEl = document.getElementById('cvf-sync');
    if (syncEl) {
      const sig = State.signal;
      syncEl.className = 'cam-vf-sync ' + (sig === 'offline' ? 'offline' : sig === 'weak' ? 'weak' : 'online');
      syncEl.textContent = sig === 'offline'
        ? '圏外 // ローカルのみ保存'
        : sig === 'weak' ? '電波不安定 // 同期遅延' : '● N.O.A. クラウド同期中';
    }
    document.getElementById('cvf-prompt').textContent = def.camPrompt || '肉眼では何もない空間に、レンズ越しだけ1997年の残像が揺らいでいる……シャッターを切って現像しよう。';

    ov.classList.remove('hidden');
    AudioFX.noaPing();
    vibrate(20);
  }
  function fireCameraShutter() {
    if (!cvfActiveId || cvfShooting) return;
    const id = cvfActiveId;
    const def = EP.echoes.defs[id];
    const opts = cvfOpts;
    cvfShooting = true;

    const frame = document.getElementById('cvf-frame');
    const shutter = document.getElementById('cvf-shutter');
    const banner = document.getElementById('cvf-dev-banner');
    shutter.disabled = true;

    AudioFX.shutter();
    flash(0.96, 360);
    vibrate([30, 40, 25]);
    frame.classList.add('developed');
    banner.textContent = State.signal === 'offline'
      ? 'LOCAL SAVE // 圏外ローカル保存中…'
      : 'SYNCING // N.O.A. サーバーへ転送中…';
    banner.classList.remove('hidden');

    const isNew = !State.echoes[id];
    State.echoes[id] = true;
    updateEchoChip();

    setTimeout(() => {
      document.getElementById('camera-vf-overlay').classList.add('hidden');
      cvfActiveId = null;
      cvfShooting = false;
      if (isNew) {
        if (State.signal === 'offline') {
          showNoaPushBanner('offline', 'OFFLINE // ローカル退避完了', '端末内のみに保存しました（N.O.A.には未送信）。', 2800);
        } else if (State.signal === 'online') {
          showNoaPushBanner('online', '● N.O.A. // 撮影ログ受信', '「過去の残像は不要データです。速やかに目標の『魂』を回収しなさい」', 3400);
        }
      }
      if (opts.showMessage && !State.echoAnalyzed[id]) {
        const py = (EP && EP.meta && EP.meta.pastYear) || '1997年';
        opts.showMessage({
          tag: '天野 澪',
          type: 'mio',
          label: `${py}写真・現像済`,
          text: `${py}の写真を現像した！ 「👁 現代と見比べる」で違いを確かめて、怪しい箇所をタップしてみよう。`,
          instant: true,
        });
      }
      openEchoFlashback(id, { ...opts, isNew });
    }, 560);
  }

  // Interactive Past Photo Inspector
  let efCurrentId = null, efCurrentOpts = {}, efOnAction = null;
  let efTwTimer = null, efTwFull = '', efTwTyping = false, efTwTarget = null, efTwOnDone = null;
  let efComparing = false;

  const efStopTw = () => {
    efTwTyping = false;
    if (efTwTimer) { clearTimeout(efTwTimer); efTwTimer = null; }
  };
  const efFinishTw = () => {
    if (!efTwTyping) return;
    efStopTw();
    if (efTwTarget) efTwTarget.textContent = efTwFull;
    updateEfScrollHint();
    const cb = efTwOnDone; efTwOnDone = null;
    if (cb) cb();
  };
  function efTypeInto(el, text, speaker = 'spirit', onDone = null) {
    efStopTw();
    efTwTarget = el;
    efTwFull = text || '';
    efTwOnDone = onDone;
    efTwTyping = true;
    if (el) el.textContent = '';
    let i = 0;
    const tick = () => {
      if (!efTwTyping) return;
      if (i >= efTwFull.length) {
        efTwTyping = false;
        updateEfScrollHint();
        const cb = efTwOnDone; efTwOnDone = null;
        if (cb) cb();
        return;
      }
      const ch = efTwFull[i++];
      if (el) el.textContent += ch;
      if (i % 6 === 0) updateEfScrollHint();
      AudioFX.textBlip(speaker, ch);
      const delay = (ch === '。' || ch === '！' || ch === '？' || ch === '\n') ? 110 : (ch === '、' || ch === '…' || ch === '―') ? 68 : 25;
      efTwTimer = setTimeout(tick, delay);
    };
    efTwTimer = setTimeout(tick, 140);
  }
  function setEfComparing(on) {
    efComparing = !!on;
    const frame = document.getElementById('ef-frame');
    const btn = document.getElementById('ef-compare-btn');
    const pill = document.getElementById('ef-mode-pill');
    const dateEl = document.getElementById('ef-date');
    const marker = document.getElementById('ef-marker');
    const def = efCurrentId ? EP.echoes.defs[efCurrentId] : null;
    const py = (EP && EP.meta && EP.meta.pastYear) || '1997年';
    const pp = (EP && EP.meta && EP.meta.presentPlace) || '現代（廃駅）';
    if (frame) frame.classList.toggle('comparing', efComparing);
    if (btn) {
      btn.classList.toggle('active', efComparing);
      btn.textContent = efComparing ? `🎞 ${py}の情景へ戻す` : '👁 現代と見比べる';
    }
    if (pill) {
      const done = !!(efCurrentId && State.echoAnalyzed[efCurrentId]);
      pill.textContent = efComparing ? pp : (done ? `🎞 ${py}・当時の情景` : `${py}（写真）`);
    }
    if (dateEl && def) dateEl.textContent = efComparing ? `PRESENT // ${State.time}` : (def.ts || '');
    if (marker && efCurrentId) marker.classList.toggle('hidden', efComparing || !State.echoAnalyzed[efCurrentId]);
  }
  function updateEfActionButton(opts = {}) {
    const ov = document.getElementById('echo-flash-overlay');
    const actBtn = document.getElementById('ef-action');
    if (efCurrentId && !State.echoAnalyzed[efCurrentId]) {
      actBtn.classList.add('hidden');
      efOnAction = null;
      return;
    }
    if (canStartDeduction() && !opts.suppressDeduceBtn) {
      const offline = isOfflineArea();
      actBtn.textContent = offline ? '状況推理モードで記憶を整理する' : '⚠ 圏外へ戻って状況推理する';
      actBtn.className = offline ? 'btn btn-amber btn-sm' : 'btn btn-ghost btn-sm';
      actBtn.style.width = '100%';
      actBtn.classList.remove('hidden');
      efOnAction = () => {
        efFinishTw();
        ov.classList.add('hidden');
        closeModal();
        efOnAction = null;
        tryStartDeduction(State.area);
      };
      return;
    }
    const def = efCurrentId ? EP.echoes.defs[efCurrentId] : null;
    const postRule = (def && State.echoAnalyzed[efCurrentId] && def.inspect && Array.isArray(def.inspect.postActions))
      ? pickRule(def.inspect.postActions)
      : null;
    if (postRule) {
      actBtn.textContent = postRule.label;
      actBtn.className = 'btn btn-sm ' + (postRule.btnClass || 'btn-amber');
      actBtn.style.width = '100%';
      actBtn.classList.remove('hidden');
      efOnAction = () => {
        efFinishTw();
        ov.classList.add('hidden');
        closeModal();
        efOnAction = null;
        if (postRule.action === 'gotoMinigame') launchMinigame(postRule.id);
        else if (postRule.action === 'gotoArea') moveToArea(postRule.id);
      };
      return;
    }
    if (opts.actionLabel && opts.onAction) {
      actBtn.textContent = opts.actionLabel;
      actBtn.className = 'btn btn-sm ' + (opts.actionClass || 'btn-ghost');
      actBtn.style.width = '100%';
      actBtn.classList.remove('hidden');
      efOnAction = () => {
        efFinishTw();
        ov.classList.add('hidden');
        const fn = opts.onAction; efOnAction = null;
        if (fn) fn();
      };
    } else {
      actBtn.classList.add('hidden');
      efOnAction = null;
    }
  }
  function openEchoFlashback(id, opts = {}) {
    const def = EP.echoes.defs[id];
    if (!def) return;
    const ov = document.getElementById('echo-flash-overlay');
    const card = document.getElementById('ef-card');
    const imgEl = document.getElementById('ef-img');
    const presentEl = document.getElementById('ef-present-img');
    const marker = document.getElementById('ef-marker');
    const markerTag = document.getElementById('ef-marker-tag');
    const dbgZone = document.getElementById('ef-dbg-zone');
    const statusPill = document.getElementById('ef-status-pill');
    const capEl = document.getElementById('ef-caption');
    const vLabel = document.getElementById('ef-voice-label');
    const vText = document.getElementById('ef-voice-text');
    const ptLeft = document.getElementById('ef-pt-left');
    const discBox = document.getElementById('ef-discover-box');
    const discPt = document.getElementById('ef-disc-pt');
    const discText = document.getElementById('ef-discover-text');
    if (!ov || !card) return;

    efCurrentId = id;
    efCurrentOpts = opts || {};
    efStopTw();

    const total = EP.echoes.order.length;
    const isAnalyzed = !!State.echoAnalyzed[id];
    const ins = def.inspect || null;

    const fbAcc = resolveAccent(def.voice, def.accent);
    card.className = 'echo-flash-card' + (isAnalyzed && fbAcc !== 'cyan' ? ` accent-${fbAcc}` : '');
    document.getElementById('ef-eyebrow').textContent = isAnalyzed
      ? 'MEMORY ARCHIVE // 残留思念'
      : (opts.isNew ? 'PHOTO DEVELOPED // 違和感を探せ' : 'PHOTO INSPECT // 違和感を探せ');
    document.getElementById('ef-count').textContent = `残留思念 ${analyzedCount()} / ${total}`;
    document.getElementById('ef-who').textContent = isAnalyzed ? (def.who || '残留思念') : '未解析の写真';
    document.getElementById('ef-place').textContent = def.place || '';

    imgEl.src = getImage(def.img || 'cut_1997');
    imgEl.alt = def.place || '';
    presentEl.src = getImage(def.presentImg || def.img || 'cut_1997');
    setEfComparing(false);

    if (ins && ins.rects && ins.rects[0]) {
      const r0 = ins.rects[0];
      dbgZone.style.left = r0.x1 + '%';
      dbgZone.style.top = r0.y1 + '%';
      dbgZone.style.width = (r0.x2 - r0.x1) + '%';
      dbgZone.style.height = (r0.y2 - r0.y1) + '%';
    } else {
      dbgZone.style.width = '0';
    }

    const mioSrc = getImage('face_mio');
    if (ptLeft) { const pi = ptLeft.querySelector('img'); if (pi && pi.src !== mioSrc) pi.src = mioSrc; }
    if (discPt) { const di = discPt.querySelector('img'); if (di && di.src !== mioSrc) di.src = mioSrc; }

    const frameEl = document.getElementById('ef-frame');
    if (frameEl) {
      frameEl.classList.toggle('unsolved', !isAnalyzed);
      frameEl.classList.toggle('solved', isAnalyzed);
      frameEl.classList.remove('just-revealed');
    }
    const imgKey = (isAnalyzed && def.memoryImg) ? def.memoryImg : (def.img || 'cut_1997');
    if (imgEl && imgEl.src !== getImage(imgKey)) imgEl.src = getImage(imgKey);
    const pillEl = document.getElementById('ef-mode-pill');
    if (pillEl && !efComparing) {
      const py = (EP && EP.meta && EP.meta.pastYear) || '1997年';
      pillEl.textContent = isAnalyzed ? `🎞 ${py}・当時の情景` : `${py}（写真）`;
    }

    if (isAnalyzed && ins) {
      const mx = ins.markerX || 50;
      marker.style.left = mx + '%';
      marker.style.top = (ins.markerY || 50) + '%';
      marker.className = 'ef-marker' + (mx > 72 ? ' align-right' : mx < 25 ? ' align-left' : '');
      markerTag.textContent = `🔍 ${ins.markerLabel || '発見'}`;
      statusPill.textContent = '✓ 残留思念獲得';
      statusPill.className = 'ef-status-pill done';
      capEl.textContent = def.caption || '';
      capEl.classList.toggle('hidden', !def.caption);

      if (vLabel) { vLabel.textContent = `🎙 ${def.ts} ／ ${def.who}`; vLabel.classList.remove('hidden'); }
      if (ptLeft) ptLeft.classList.add('hidden');
      vText.textContent = def.text || '';
      if (discBox && discText && ins.discoverText) {
        discText.textContent = fmt(ins.discoverText);
        discBox.classList.remove('hidden');
      } else if (discBox) {
        discBox.classList.add('hidden');
      }
    } else {
      marker.className = 'ef-marker hidden';
      statusPill.textContent = '☝ 写真の怪しい箇所をタップ';
      statusPill.className = 'ef-status-pill';
      capEl.textContent = (ins && ins.prompt) || '「👁 現代と見比べる」で違いを確かめ、怪しい箇所をタップしよう';
      capEl.classList.remove('hidden');

      if (vLabel) vLabel.classList.add('hidden');
      if (discBox) discBox.classList.add('hidden');
      if (ptLeft) ptLeft.classList.remove('hidden');
      const preText = (ins && ins.prePrompt) || '「……現代の廃駅とは違う何かが写り込んでる！ 『👁 現代と見比べる』で確かめて、怪しい箇所をタップしてみよう。」';
      efTypeInto(vText, preText, 'mio');
    }

    updateEfActionButton(opts);
    ov.classList.remove('hidden');
    card.style.animation = 'none'; void card.offsetWidth; card.style.animation = '';
    card.scrollTop = 0;
    const dlgScroll = document.getElementById('ef-dlg-scroll');
    if (dlgScroll) dlgScroll.scrollTop = 0;
    requestAnimationFrame(updateEfScrollHint);
  }
  function handleEfPhotoTap(e) {
    if (!efCurrentId) return;
    const def = EP.echoes.defs[efCurrentId];
    const ins = def && def.inspect;
    if (!ins || !Array.isArray(ins.rects)) return;
    if (State.echoAnalyzed[efCurrentId]) {
      setEfComparing(!efComparing);
      AudioFX.click();
      return;
    }

    const frame = document.getElementById('ef-frame');
    const rect = frame.getBoundingClientRect();
    const px = clamp(((e.clientX - rect.left) / rect.width) * 100, 0, 100);
    const py = clamp(((e.clientY - rect.top) / rect.height) * 100, 0, 100);
    log(`photo tap ${efCurrentId}: x=${px.toFixed(1)}% y=${py.toFixed(1)}%`);

    const hit = ins.rects.some(r => px >= r.x1 && px <= r.x2 && py >= r.y1 && py <= r.y2);
    const dot = document.createElement('div');
    dot.className = 'ef-tap-dot' + (hit ? ' ok' : '');
    dot.style.left = px + '%';
    dot.style.top = py + '%';
    frame.appendChild(dot);
    setTimeout(() => dot.remove(), 520);

    if (!hit) {
      AudioFX.click();
      vibrate(14);
      const capEl = document.getElementById('ef-caption');
      if (capEl) capEl.textContent = ins.missHint || 'そこは現代と変わらないようだ。「👁 現代と見比べる」で違いを確かめて、怪しい箇所をタップしよう。';
      return;
    }

    // HIT! Residual Memory Unlocked!
    setEfComparing(false);
    State.echoAnalyzed[efCurrentId] = true;
    frame.classList.remove('unsolved');
    frame.classList.add('solved', 'just-revealed');
    if (def.memoryImg) {
      const efImg = document.getElementById('ef-img');
      if (efImg) efImg.src = getImage(def.memoryImg);
    }
    const pillEl = document.getElementById('ef-mode-pill');
    if (pillEl) {
      const py = (EP && EP.meta && EP.meta.pastYear) || '1997年';
      pillEl.textContent = `🎞 ${py}・当時の情景`;
    }
    if (ins.setFlags) {
      Object.entries(ins.setFlags).forEach(([k, v]) => { State.flags[k] = v; });
    }
    updateHUD();
    updateEchoChip();
    flashEchoOverlay(def.ts, def.who);

    const total = EP.echoes.order.length;
    const card = document.getElementById('ef-card');
    const marker = document.getElementById('ef-marker');
    const markerTag = document.getElementById('ef-marker-tag');
    const statusPill = document.getElementById('ef-status-pill');
    const capEl = document.getElementById('ef-caption');
    const vLabel = document.getElementById('ef-voice-label');
    const vText = document.getElementById('ef-voice-text');
    const ptLeft = document.getElementById('ef-pt-left');
    const discBox = document.getElementById('ef-discover-box');
    const discText = document.getElementById('ef-discover-text');
    const dlgScroll = document.getElementById('ef-dlg-scroll');

    const hitAcc = resolveAccent(def.voice, def.accent);
    card.className = 'echo-flash-card' + (hitAcc !== 'cyan' ? ` accent-${hitAcc}` : '');
    const mx = ins.markerX || px;
    marker.style.left = mx + '%';
    marker.style.top = (ins.markerY || py) + '%';
    marker.className = 'ef-marker' + (mx > 72 ? ' align-right' : mx < 25 ? ' align-left' : '');
    markerTag.textContent = `🔍 ${ins.markerLabel || '発見'}`;

    document.getElementById('ef-eyebrow').textContent = 'MEMORY ACQUIRED // 残留思念獲得！';
    document.getElementById('ef-count').textContent = `残留思念 ${analyzedCount()} / ${total}`;
    document.getElementById('ef-who').textContent = def.who || '残留思念';
    statusPill.textContent = '✓ 残留思念獲得';
    statusPill.className = 'ef-status-pill done';
    if (capEl) capEl.textContent = ins.discoverBanner || def.caption || `発見：${ins.markerLabel}`;

    AudioFX.memoryEcho();
    AudioFX.itemGetJingle('cyan');
    flash(0.32, 300);
    vibrate([25, 45, 25]);
    toast(`残留思念を獲得！：${ins.markerLabel}（${analyzedCount()}/${total}）`, 3000);

    // If this echo has a full illustrated episode playback, show the hit ring briefly then launch it!
    if (Array.isArray(def.episode) && def.episode.length > 0) {
      if (vLabel) vLabel.classList.add('hidden');
      if (discBox) discBox.classList.add('hidden');
      if (ptLeft) ptLeft.classList.add('hidden');
      efStopTw();
      if (vText) vText.textContent = '……写真の違いから、当時の記憶が流れ込んでくる……！';
      const hitEchoId = efCurrentId;
      const savedOpts = efCurrentOpts;
      const postRule = (ins && Array.isArray(ins.postActions)) ? pickRule(ins.postActions) : null;
      if (savedOpts.showMessage && ins.discoverText) {
        const msgOpts = {
          tag: '天野 澪',
          type: 'mio',
          label: `残留思念獲得：${ins.markerLabel}`,
          text: fmt(ins.discoverText),
          actionHtml: savedOpts.actionHtml,
          onAction: savedOpts.onAction,
          instant: true,
        };
        if (postRule) {
          msgOpts.actionLabel = postRule.label;
          msgOpts.actionClass = postRule.btnClass || 'btn-amber';
          msgOpts.actionHtml = `<button class="btn ${escapeHtml(msgOpts.actionClass)} btn-sm" id="msg-act-btn" type="button" style="width:100%;">${escapeHtml(postRule.label)}</button>`;
          msgOpts.onAction = () => {
            if (postRule.action === 'gotoMinigame') launchMinigame(postRule.id);
            else if (postRule.action === 'gotoArea') moveToArea(postRule.id);
          };
        }
        savedOpts.showMessage(msgOpts);
      }
      setTimeout(() => {
        document.getElementById('echo-flash-overlay').classList.add('hidden');
        openEchoEpisode(hitEchoId, { isNew: true, opts: savedOpts });
      }, 650);
      return;
    }

    // Stage 1: Reveal & type the unlocked residual voice first!
    if (vLabel) { vLabel.textContent = `🎙 ${def.ts} ／ ${def.who}`; vLabel.classList.remove('hidden'); }
    if (ptLeft) ptLeft.classList.add('hidden');
    if (discBox) discBox.classList.add('hidden');
    if (dlgScroll) dlgScroll.scrollTop = 0;
    updateEfActionButton(efCurrentOpts);

    const speaker = def.voice || 'spirit';
    efTypeInto(vText, def.text || '', speaker, () => {
      // Stage 2: Follow immediately with Mio's realization!
      if (discBox && discText && ins.discoverText) {
        discBox.classList.remove('hidden');
        efTypeInto(discText, fmt(ins.discoverText), 'mio', updateEfScrollHint);
        if (dlgScroll) setTimeout(() => { dlgScroll.scrollTo({ top: discBox.offsetTop - 4, behavior: 'smooth' }); updateEfScrollHint(); }, 60);
      }
    });

    if (efCurrentOpts.showMessage && ins.discoverText) {
      efCurrentOpts.showMessage({
        tag: '天野 澪',
        type: 'mio',
        label: `残留思念獲得：${ins.markerLabel}`,
        text: fmt(ins.discoverText),
        actionHtml: efCurrentOpts.actionHtml,
        onAction: efCurrentOpts.onAction,
        instant: true,
      });
    }
  }

  // Illustrated Residual Memory Episode Playback (with Character Face Portraits)
  let eepTwTimer = null, eepTwFull = '', eepTwTyping = false, eepActive = false;
  function eepStopTw() {
    eepTwTyping = false;
    if (eepTwTimer) { clearTimeout(eepTwTimer); eepTwTimer = null; }
  }
  function openEchoEpisode(echoId, { isNew = false, opts = {} } = {}) {
    const def = EP && EP.echoes && EP.echoes.defs && EP.echoes.defs[echoId];
    if (!def || !Array.isArray(def.episode) || !def.episode.length) return;
    const ov = document.getElementById('echo-ep-overlay');
    if (!ov) return;

    const beats = def.episode;
    const frameEl = document.getElementById('eep-frame');
    const imgEl = document.getElementById('eep-img');
    const dateEl = document.getElementById('eep-date');
    const placeEl = document.getElementById('eep-place');
    const eyebrowEl = document.getElementById('eep-eyebrow');
    const stepEl = document.getElementById('eep-step');
    const dlgBox = document.getElementById('eep-dlg-box');
    const ptLeft = document.getElementById('eep-pt-left');
    const ptRight = document.getElementById('eep-pt-right');
    const tagEl = document.getElementById('eep-tag');
    const pillEl = document.getElementById('eep-beat-pill');
    const textEl = document.getElementById('eep-text');
    const footerCount = document.getElementById('eep-footer-count');
    const hintEl = document.getElementById('eep-hint');
    const fillEl = document.getElementById('eep-fill');
    const doneBtn = document.getElementById('eep-done');
    const skipBtn = document.getElementById('eep-skip');

    let idx = 0;
    eepActive = true;
    const revealCompleteState = () => {
      const isLast = idx >= beats.length - 1;
      if (hintEl) hintEl.textContent = isLast ? '下のボタンで進行' : 'タップで次へ ▸';
      if (isLast && doneBtn) {
        doneBtn.textContent = isNew ? '記憶をアルバムに収める' : '閉じる';
        doneBtn.classList.remove('hidden');
      }
    };
    const finishTw = () => {
      if (!eepTwTyping) return;
      eepStopTw();
      textEl.textContent = eepTwFull;
      revealCompleteState();
    };
    const closeEp = () => {
      eepStopTw();
      eepActive = false;
      ov.classList.add('hidden');
      dlgBox.onclick = null;
      if (frameEl) frameEl.onclick = null;
      if (doneBtn) doneBtn.onclick = null;
      if (skipBtn) skipBtn.onclick = null;
      updateEchoChip();
      if (isNew && opts && opts.onEpisodeEnd) opts.onEpisodeEnd();
    };
    const renderBeat = () => {
      const b = beats[idx];
      const imgKey = b.img || def.memoryImg || def.img;
      const newSrc = getImage(imgKey);
      if (imgEl.src !== newSrc) {
        imgEl.src = newSrc;
        imgEl.style.animation = 'none'; void imgEl.offsetWidth; imgEl.style.animation = '';
      }
      eyebrowEl.textContent = isNew ? 'MEMORY PLAYBACK // 残留思念エピソード' : 'MEMORY REPLAY // 残留思念エピソード';
      dateEl.textContent = b.ts || def.ts || '';
      placeEl.textContent = b.place || def.place || '';
      const countText = `${idx + 1} / ${beats.length}`;
      stepEl.textContent = countText;
      if (footerCount) footerCount.textContent = countText;
      if (hintEl) hintEl.textContent = '…';
      fillEl.style.width = `${Math.round(((idx + 1) / beats.length) * 100)}%`;

      const tone = b.tone || b.speaker || 'spirit';
      const accent = resolveAccent(tone, b.accent);
      dlgBox.className = `eep-dlg-box accent-${accent}`;
      tagEl.className = `speaker-tag accent-${accent}`;
      tagEl.textContent = b.tag || def.who || '残留思念';
      pillEl.textContent = b.label || '';

      ptLeft.className = 'dlg-portrait left hidden';
      ptRight.className = 'dlg-portrait right hidden';
      if (b.portrait) {
        const targetPt = b.side === 'right' ? ptRight : ptLeft;
        const pImg = targetPt.querySelector('img');
        pImg.src = getImage(b.portrait);
        pImg.alt = b.tag || '';
        targetPt.className = `dlg-portrait ${b.side === 'right' ? 'right' : 'left'} accent-${accent}`;
      }

      if (b.sfx && AudioFX[b.sfx]) AudioFX[b.sfx]();
      if (doneBtn) doneBtn.classList.add('hidden');

      eepStopTw();
      eepTwFull = fmt(b.text || '');
      eepTwTyping = true;
      textEl.textContent = '';
      dlgBox.scrollTop = 0;
      let i = 0;
      const blipWho = b.voice || tone;
      const tick = () => {
        if (!eepTwTyping) return;
        if (i >= eepTwFull.length) {
          eepTwTyping = false;
          revealCompleteState();
          return;
        }
        const ch = eepTwFull[i++];
        textEl.textContent += ch;
        AudioFX.textBlip(blipWho, ch);
        const delay = (ch === '。' || ch === '！' || ch === '？' || ch === '\n') ? 105 : (ch === '、' || ch === '…' || ch === '―') ? 62 : 24;
        eepTwTimer = setTimeout(tick, delay);
      };
      eepTwTimer = setTimeout(tick, 90);
    };

    const onAdvance = () => {
      if (eepTwTyping) { finishTw(); return; }
      if (idx < beats.length - 1) {
        AudioFX.click();
        idx++;
        renderBeat();
      }
    };

    dlgBox.onclick = onAdvance;
    if (frameEl) frameEl.onclick = onAdvance;
    if (skipBtn) skipBtn.onclick = () => { AudioFX.click(); closeEp(); };
    if (doneBtn) doneBtn.onclick = () => { AudioFX.click(); closeEp(); };

    ov.classList.remove('hidden');
    imgEl.style.animation = 'none'; void imgEl.offsetWidth; imgEl.style.animation = '';
    renderBeat();
  }

  function triggerMemoryEcho(id, opts = {}) {
    const def = EP.echoes.defs[id];
    if (!def) return;
    if (!State.echoes[id]) {
      openCameraViewfinder(id, opts);
    } else {
      openEchoFlashback(id, { ...opts, isNew: false });
    }
  }
  function openEchoLogModal(returnArea) {
    AudioFX.click();
    const a = analyzedCount();
    const total = EP.echoes.order.length;
    const rows = EP.echoes.order.map(id => {
      const d = EP.echoes.defs[id];
      const got = !!State.echoes[id];
      const done = !!State.echoAnalyzed[id];
      const badge = !got ? ''
        : done ? `<span class="echo-badge-done">✓ 獲得済</span>`
        : `<span class="echo-badge-unanalyzed">未解析！</span>`;
      const summary = done && d.inspect && d.inspect.markerLabel
        ? `発見：${d.inspect.markerLabel}`
        : '現代と見比べて、写真上の怪しい箇所をタップしよう';
      return `
        <div class="echo-log-item ${got ? 'got' : ''} ${done && resolveAccent(d.voice, d.accent) !== 'cyan' ? `accent-${resolveAccent(d.voice, d.accent)}` : ''}" ${got ? `data-echo-replay="${id}"` : ''}>
          <div class="echo-log-head">
            <span>${done ? `${d.ts} ／ ${d.who}` : got ? `${d.ts} ／ ${d.place}` : '？？？？.？？.？？ ／ 未撮影'}</span>
            <span>${badge || '手がかり'}</span>
          </div>
          ${got && d.img
            ? `<div class="echo-log-row"><img class="echo-log-thumb" src="${getImage(d.img)}" alt="" /><div style="flex:1;min-width:0;"><div class="echo-log-body">${escapeHtml(summary)}</div><div class="echo-replay-hint">${done ? 'タップで残留思念と考察を見返す ▸' : 'タップで解析して残留思念を獲得する ▸'}</div></div></div>`
            : `<div class="echo-log-body">撮影ヒント：${escapeHtml(d.hint)}</div>`}
        </div>
      `;
    }).join('');
    const lettersOk = hasAllDeductionItems();
    const canGo = canStartDeduction();
    const offline = isOfflineArea();
    const offHint = offlineZonesLabel();
    const deliverSpot = (EP && EP.meta && EP.meta.deliverSpotLabel) || '駅務室の伝言箱';
    const solvedYear = (EP && EP.meta && EP.meta.yearSpan) || '1997.10.14–15';
    const need = needEchoCount();
    const lockMsg = need > 0
      ? `${!lettersOk ? '2つの手がかり文書を集め、' : ''}過去の写真をすべて（あと <strong>${need}枚</strong>）解析して残留思念を集めると、圏外エリア（${escapeHtml(offHint)}）で状況推理モードに入れます。`
      : `すべての残留思念（${total}/${total}）が揃いました！ あとは2つの手がかり文書を集めると、圏外エリアで状況推理モードに入れます。`;
    const footerHtml = State.flags.deductionSolved
      ? `<div style="font-size:12px;color:var(--cyan);text-align:center;margin-top:4px;">✓ ${escapeHtml(solvedYear)} 状況整理済み（${escapeHtml(deliverSpot)}で解放可能）</div>`
      : canGo
        ? (offline
            ? `<button class="btn btn-amber" style="width:100%;" id="el-go-deduce">状況推理モードで記憶を整理する</button>`
            : `<button class="btn btn-ghost" style="width:100%;border-color:rgba(212,155,90,0.6);color:#f7d9a7;" id="el-go-deduce">⚠ 状況推理は圏外（${escapeHtml(offHint)}）限定</button>`)
        : `<div style="font-size:11.5px;color:var(--muted);text-align:center;line-height:1.55;">${lockMsg}</div>`;
    openModal(`📷 心霊写真アルバム（残留思念 ${a} / ${total}）`, `<div class="echo-log-list">${rows}</div>${footerHtml}`);
    document.querySelectorAll('[data-echo-replay]').forEach(card => {
      card.addEventListener('click', () => {
        const eid = card.dataset.echoReplay;
        closeModal();
        openEchoFlashback(eid, { isNew: false });
      });
    });
    const goBtn = document.getElementById('el-go-deduce');
    if (goBtn) {
      goBtn.addEventListener('click', () => {
        AudioFX.click(); closeModal();
        tryStartDeduction(returnArea || State.area);
      });
    }
  }

  /* =========================================================
     Item Reader & Keypad / Piano Modals
     ========================================================= */
  function openItemReadModal(id) {
    const it = EP.items[id];
    if (!it) return;
    const isPrivatePaper = (isDeductionItem(id) || !!it.surveillanceWarn);
    let survBarHtml = '';
    let survNoteHtml = '';
    if (isPrivatePaper) {
      const offHint = offlineZonesLabel();
      if (State.signal === 'online') {
        AudioFX.noaPing();
        vibrate([35, 25, 35]);
        const warnText = it.surveillanceWarn || (id === 'letter'
          ? '「過去の私信データは収集対象外です。無駄な寄り道をせず、速やかに器を回収しなさい」'
          : '「不要なメモの閲覧を検知。お姉さんの安全を忘れないように」');
        showNoaPushBanner('online', '● N.O.A. // 画面閲覧を検知', warnText, 3800);
        survBarHtml = `<div class="modal-surv-bar online">● N.O.A. 監視中 ―― 画面の閲覧ログが送信されています</div>`;
        survNoteHtml = `<p class="modal-surv-note">※ ここはオンラインのためN.O.A.に見られている。落ち着いて確認・推理するなら圏外の「${escapeHtml(offHint)}」へ戻ろう。</p>`;
      } else if (State.signal === 'weak') {
        survBarHtml = `<div class="modal-surv-bar weak">▲ 電波不安定 ―― 一部ログがN.O.A.へ断続送信中</div>`;
      } else {
        survBarHtml = `<div class="modal-surv-bar offline">✓ OFFLINE // 監視遮断中（N.O.A.には見られていない）</div>`;
      }
    }
    const imgHtml = it.img ? `<img class="inv-preview-img" src="${getImage(it.img)}" alt="${escapeHtml(it.modalTitle)}" style="margin-bottom:8px;" />` : '';
    const paperHtml = it.paperBody
      ? `<div class="paper-card"><div class="paper-date">${escapeHtml(it.paperDate || '')}</div>${escapeHtml(it.paperBody).replaceAll('\n', '<br>')}</div>`
      : `<p style="margin:0;line-height:1.8;">${escapeHtml(it.desc || '')}</p>`;
    const noteHtml = it.note ? `<p style="margin:6px 0 0;font-size:12.5px;color:var(--muted);">${escapeHtml(it.note)}</p>` : '';
    openModal(it.modalTitle || it.shortName, survBarHtml + imgHtml + paperHtml + noteHtml + survNoteHtml);
  }

  function openKeypadModal(id, onSuccess) {
    const cfg = EP.keypads[id];
    if (!cfg) return;
    let buf = '';
    if (cfg.kind === 'piano') {
      const WHITES = [
        { note: 'C4', label: 'ド' }, { note: 'D4', label: 'レ' }, { note: 'E4', label: 'ミ' },
        { note: 'F4', label: 'ファ' }, { note: 'G4', label: 'ソ' }, { note: 'A4', label: 'ラ' },
        { note: 'B4', label: 'シ' }, { note: 'C5', label: 'ド' }
      ];
      const BLACKS = [
        { note: 'C#4', left: '8.0%' }, { note: 'D#4', left: '20.5%' },
        { note: 'F#4', left: '45.5%' }, { note: 'G#4', left: '58.0%' }, { note: 'A#4', left: '70.5%' }
      ];
      const NOTE_JA = { C4:'ド','C#4':'ド#',D4:'レ','D#4':'レ#',E4:'ミ',F4:'ファ','F#4':'ファ#',G4:'ソ','G#4':'ソ#',A4:'ラ','A#4':'ラ#',B4:'シ',C5:'高ド' };
      const targetSeq = cfg.sequence || ['C4', 'E4', 'G4'];
      const played = [];
      let solved = false;
      openModal(cfg.title || '古いアップライトピアノ', `
        <p style="margin:0 0 8px;font-size:12px;line-height:1.6;color:var(--muted);">${escapeHtml(cfg.desc || '')}</p>
        <div class="piano-lcd" id="pn-lcd">♪ ―― ―― ――</div>
        <div style="text-align:center;font-size:11.5px;min-height:18px;color:var(--muted);" id="pn-status">${escapeHtml(cfg.hint || '鍵盤をタップして音を鳴らしてみよう')}</div>
        <div class="piano-wrap">
          <div class="piano-whites">
            ${WHITES.map(k => `<button type="button" class="piano-key white" data-note="${k.note}">${k.label}</button>`).join('')}
          </div>
          <div class="piano-blacks">
            ${BLACKS.map(k => `<button type="button" class="piano-key black" data-note="${k.note}" style="left:${k.left};"></button>`).join('')}
          </div>
        </div>
        <div class="btn-row">
          <button class="btn btn-ghost btn-sm" id="pn-clear" style="flex:1;">リセット</button>
        </div>
      `);
      const lcd = document.getElementById('pn-lcd');
      const st = document.getElementById('pn-status');
      const renderLcd = () => {
        const slots = [];
        for (let i = 0; i < targetSeq.length; i++) slots.push(played[i] ? (NOTE_JA[played[i]] || played[i]) : '――');
        lcd.textContent = '♪ ' + slots.join(' ・ ');
      };
      document.getElementById('pn-clear').addEventListener('click', () => {
        if (solved) return;
        AudioFX.click(); played.length = 0; renderLcd();
        st.style.color = 'var(--muted)'; st.textContent = cfg.hint || '';
      });
      document.querySelectorAll('.piano-key').forEach(btn => {
        btn.addEventListener('click', () => {
          if (solved) return;
          const note = btn.dataset.note;
          AudioFX.pianoNote(note); vibrate(12);
          played.push(note);
          if (played.length > targetSeq.length) played.shift();
          renderLcd();
          if (played.length === targetSeq.length) {
            const match = targetSeq.every((t, idx) => played[idx] === t);
            if (match) {
              solved = true;
              st.style.color = '#9de6bc';
              st.textContent = cfg.okStatus || '……ふわりと温かい和音が響き、メトロノームの底板がカチリと開いた！';
              setTimeout(() => { AudioFX.purifyChord(); }, 220);
              setTimeout(() => { closeModal(); if (onSuccess) onSuccess(cfg.onSuccess); }, 980);
            } else {
              st.style.color = '#f4d09b';
              st.textContent = cfg.ngStatus || '綺麗な音だが、少し違うようだ……音楽室の過去写真を思い出してみよう。';
            }
          }
        });
      });
    } else if (cfg.kind === 'phone') {
      openModal(cfg.title, `
        <img class="phone-modal-img" src="${getImage(cfg.img)}" alt="${escapeHtml(cfg.imgAlt || '')}" />
        <p style="margin:0 0 6px;font-size:12px;line-height:1.5;color:var(--muted);">${escapeHtml(cfg.desc)}</p>
        <div class="phone-lcd" id="ph-lcd">----</div>
        <div style="text-align:center;font-size:11.5px;min-height:18px;margin-top:6px;color:var(--muted);" id="ph-status">${escapeHtml(cfg.hint)}</div>
        <div class="keypad-grid" id="ph-grid">
          ${['1','2','3','4','5','6','7','8','9','*','0','#'].map(d => `<button class="kp-btn" data-d="${d}">${d}</button>`).join('')}
        </div>
        <div class="btn-row">
          <button class="btn btn-primary btn-sm" id="ph-call" style="flex:1;">${escapeHtml(cfg.callLabel || '発信')}</button>
          <button class="btn btn-ghost btn-sm" id="ph-clear">消す</button>
        </div>
      `);
      document.querySelectorAll('#ph-grid .kp-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          const d = btn.dataset.d; AudioFX.dtmfTone(d); vibrate(10);
          buf = buf.length < 4 ? buf + d : buf.slice(1) + d;
          document.getElementById('ph-lcd').textContent = buf;
        });
      });
      document.getElementById('ph-clear').addEventListener('click', () => {
        AudioFX.click(); buf = '';
        document.getElementById('ph-lcd').textContent = '----';
        document.getElementById('ph-status').textContent = cfg.hint;
      });
      document.getElementById('ph-call').addEventListener('click', () => {
        const st = document.getElementById('ph-status');
        if (cfg.codes.includes(buf)) {
          AudioFX.phoneRing(); st.style.color = '#9de6bc'; st.textContent = cfg.okStatus;
          setTimeout(() => { closeModal(); if (onSuccess) onSuccess(cfg.onSuccess); }, 950);
        } else {
          AudioFX.phoneBusy(); st.style.color = '#ffb5b5';
          st.textContent = buf.length < 4 ? cfg.shortStatus : cfg.ngStatus;
        }
      });
    } else {
      openModal(cfg.title, `
        <p style="margin:0 0 6px;font-size:12.5px;line-height:1.7;color:var(--muted);">${cfg.descHtml || escapeHtml(cfg.desc || '')}</p>
        <div class="dial-display" id="lb-display">
          <div class="dial-slot">－</div><div class="dial-slot">－</div><div class="dial-slot">－</div><div class="dial-slot">－</div>
        </div>
        <div style="text-align:center;font-size:11.5px;min-height:18px;color:var(--muted);" id="lb-status">${escapeHtml(cfg.hint)}</div>
        <div class="keypad-grid" id="lb-grid">
          ${['1','2','3','4','5','6','7','8','9','C','0','OK'].map(d => `<button class="kp-btn amber" data-k="${d}">${d}</button>`).join('')}
        </div>
      `);
      const updateSlots = () => {
        document.querySelectorAll('#lb-display .dial-slot').forEach((s, i) => {
          s.textContent = buf[i] || '－'; s.classList.toggle('filled', !!buf[i]);
        });
      };
      const check = () => {
        const st = document.getElementById('lb-status');
        if (cfg.codes.includes(buf)) {
          AudioFX.lockClick(true); st.style.color = '#9de6bc'; st.textContent = cfg.okStatus;
          setTimeout(() => { closeModal(); if (onSuccess) onSuccess(cfg.onSuccess); }, 620);
        } else {
          AudioFX.lockClick(false); vibrate(40); st.style.color = '#ffb5b5'; st.textContent = cfg.ngStatus;
          buf = ''; updateSlots();
        }
      };
      document.querySelectorAll('#lb-grid .kp-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          const k = btn.dataset.k;
          if (k === 'C') { AudioFX.click(); buf = ''; updateSlots(); return; }
          if (k === 'OK') { check(); return; }
          AudioFX.click();
          if (buf.length < 4) { buf += k; updateSlots(); }
          if (buf.length === 4) setTimeout(check, 220);
        });
      });
    }
  }

  /* =========================================================
     Ambient FX Canvas
     ========================================================= */
  function attachAmbientFX(canvas, type) {
    const ctx = canvas.getContext('2d');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let w = 0, h = 0;
    const resize = () => {
      const r = canvas.getBoundingClientRect();
      w = Math.max(1, Math.floor(r.width)); h = Math.max(1, Math.floor(r.height));
      canvas.width = w * dpr; canvas.height = h * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const count = type === 'rain' ? 54 : type === 'dust' ? 26 : type === 'mist' ? 14 : 22;
    const particles = Array.from({ length: count }, () => ({
      x: Math.random() * w, y: Math.random() * h,
      vx: type === 'rain' ? -1.4 - Math.random() * 0.8 : (Math.random() - 0.5) * 0.45,
      vy: type === 'rain' ? 8 + Math.random() * 5 : type === 'wisp' ? -0.45 - Math.random() * 0.65 : -0.15 + Math.random() * 0.3,
      size: type === 'rain' ? 10 + Math.random() * 14 : type === 'mist' ? 40 + Math.random() * 50 : 1.2 + Math.random() * 2.2,
      a: type === 'rain' ? 0.14 + Math.random() * 0.2 : type === 'mist' ? 0.04 + Math.random() * 0.05 : 0.2 + Math.random() * 0.45,
    }));
    let alive = true;
    const loop = () => {
      if (!alive) return;
      ctx.clearRect(0, 0, w, h);
      for (const p of particles) {
        p.x += p.vx; p.y += p.vy;
        if (type === 'rain') {
          ctx.strokeStyle = `rgba(185, 214, 232, ${p.a})`; ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x + p.vx * 1.4, p.y + p.size); ctx.stroke();
          if (p.y > h) { p.y = -20; p.x = Math.random() * (w + 60); }
        } else if (type === 'mist') {
          const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.size);
          g.addColorStop(0, `rgba(165, 220, 232, ${p.a})`); g.addColorStop(1, 'rgba(165, 220, 232, 0)');
          ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2); ctx.fill();
          if (p.x < -60) p.x = w + 60; if (p.x > w + 60) p.x = -60; if (p.y < -60) p.y = h + 60; if (p.y > h + 60) p.y = -60;
        } else {
          ctx.fillStyle = type === 'wisp' ? `rgba(150, 232, 240, ${p.a})` : `rgba(225, 230, 236, ${p.a * 0.6})`;
          ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2); ctx.fill();
          if (p.y < -10) { p.y = h + 10; p.x = Math.random() * w; }
          if (p.y > h + 10) p.y = -10; if (p.x < -10) p.x = w + 10; if (p.x > w + 10) p.x = -10;
        }
      }
      const id = requestAnimationFrame(loop); State.activeLoops.push(id);
    };
    loop();
    window.addEventListener('resize', resize);
    return () => { alive = false; window.removeEventListener('resize', resize); };
  }

  /* =========================================================
     Story Player & Inventory
     ========================================================= */
  function createStoryPlayer(container, lines, onDone, doneLabel) {
    let idx = 0, twTimer = null;
    const renderLine = () => {
      if (twTimer) { clearTimeout(twTimer); twTimer = null; }
      const item = lines[idx];
      const sp = EP.speakers[item.type] || EP.speakers.narration;
      const tagText = item.tag || sp.tag || 'モノローグ';
      const side = getPortraitSide(item.type, tagText);
      const box = document.createElement('div');
      box.className = 'story-box ' + (item.type || 'narration') + (side === 'right' ? ' side-right' : '');
      if (item.type === 'noa') AudioFX.noaPing();
      const isLast = idx >= lines.length - 1;
      const leftPt = side === 'left' ? `<div class="dlg-portrait left"><img src="${getImage('face_mio')}" alt="天野 澪" /></div>` : '';
      const rightPt = side === 'right' ? `<div class="dlg-portrait right"><img src="${getImage('face_noa')}" alt="N.O.A." /></div>` : '';
      box.innerHTML = `
        <div class="dlg-row">
          ${leftPt}
          <div class="dlg-main">
            <div class="speaker-row"><span class="speaker-tag ${item.type || ''}">${escapeHtml(tagText)}</span></div>
            <p class="story-text"></p>
            <div class="story-footer"><span>${idx + 1} / ${lines.length}</span><span class="sp-hint">…</span></div>
          </div>
          ${rightPt}
        </div>
      `;
      container.innerHTML = ''; container.appendChild(box);
      const pEl = box.querySelector('.story-text');
      const hintEl = box.querySelector('.sp-hint');

      const btn = document.createElement('button');
      btn.className = item.btnClass ? `btn ${item.btnClass}` : 'btn btn-primary';
      btn.textContent = doneLabel || '次へ進む';
      btn.classList.add('hidden');
      btn.addEventListener('click', () => { AudioFX.click(); onDone(); });
      if (isLast) container.appendChild(btn);

      let typing = true, i = 0;
      const full = fmt(item.text || '');
      const finish = () => {
        if (!typing) return;
        typing = false; if (twTimer) { clearTimeout(twTimer); twTimer = null; }
        pEl.textContent = full;
        hintEl.textContent = isLast ? '下のボタンで進行' : 'タップで次へ ▸';
        if (isLast) btn.classList.remove('hidden');
      };
      const tick = () => {
        if (!typing) return;
        if (i >= full.length) { finish(); return; }
        const ch = full[i++];
        pEl.textContent += ch;
        AudioFX.textBlip(item.type || 'narration', ch);
        const delay = (ch === '。' || ch === '！' || ch === '？' || ch === '\n') ? 120 : (ch === '、' || ch === '…' || ch === '―') ? 75 : 28;
        twTimer = setTimeout(tick, delay);
      };
      tick();
      box.style.cursor = 'pointer';
      box.addEventListener('click', () => {
        if (typing) { finish(); return; }
        if (!isLast) { AudioFX.click(); idx++; renderLine(); }
      });
    };
    renderLine();
  }

  function renderCommonInventory(container, useSlot, showMessage) {
    const equip = (id, label) => {
      State.equippedItem = State.equippedItem === id ? null : id;
      closeModal();
      renderCommonInventory(container, useSlot, showMessage);
      if (State.equippedItem === id) {
        toast(`${label}を構えた（使う場所をタップ）`);
        if (showMessage) {
          showMessage({ tag: '使う', type: 'clue', label: '対象を選択', text: `『${label}』を手に持った。絵の中の使いたい場所をタップしてください。`, instant: true });
        }
      } else {
        toast(`${label}をしまった`);
      }
    };
    const openDetail = (it) => {
      AudioFX.click();
      const allowUse = it.canEquip || (it.canEquipWhenNotFlag && !State.flags[it.canEquipWhenNotFlag]);
      const imgHtml = it.img ? `<img class="inv-preview-img" src="${getImage(it.img)}" alt="${escapeHtml(it.modalTitle)}" style="margin-bottom:8px;" />` : '';
      const bodyHtml = it.paperBody
        ? `<div class="paper-card"><div class="paper-date">${escapeHtml(it.paperDate || '')}</div>${escapeHtml(it.paperBody).replaceAll('\n', '<br>')}</div>`
        : `<p style="margin:0;line-height:1.8;">${escapeHtml(it.desc || '')}</p>`;
      const btnHtml = allowUse ? `<button class="btn ${it.useBtnClass || 'btn-amber'}" style="width:100%;" id="m-equip-btn">${escapeHtml(it.useLabel || '使う')}</button>` : '';
      openModal(it.modalTitle || it.shortName, imgHtml + bodyHtml + btnHtml);
      const eb = document.getElementById('m-equip-btn');
      if (eb) eb.addEventListener('click', () => { AudioFX.click(); equip(it.id, it.shortName); });
    };

    const owned = Object.values(EP.items).filter(it => !!State.items[it.id]);
    if (useSlot) {
      if (State.equippedItem && EP.items[State.equippedItem]) {
        const nm = EP.items[State.equippedItem].equipName || EP.items[State.equippedItem].shortName;
        useSlot.innerHTML = `<div class="use-banner"><span>使用中: <strong>${escapeHtml(nm)}</strong>（対象をタップ）</span><button class="hud-btn" id="btn-cancel-use">やめる</button></div>`;
        document.getElementById('btn-cancel-use').addEventListener('click', () => {
          AudioFX.click(); State.equippedItem = null; renderCommonInventory(container, useSlot, showMessage);
        });
      } else {
        useSlot.innerHTML = '';
      }
    }

    container.innerHTML = '';
    if (!owned.length) { container.innerHTML = `<span class="pouch-empty">所持品：なし</span>`; return; }
    owned.forEach(it => {
      if (it.canEquip && !it.paperBody) {
        // 1-tap equip tool + compact detail button
        const grp = document.createElement('div');
        grp.className = 'inv-chip-group' + (State.equippedItem === it.id ? ' equipped' : '');
        const chip = document.createElement('button');
        chip.className = 'inv-chip';
        chip.type = 'button';
        chip.innerHTML = `${it.icon} ${escapeHtml(it.shortName)}`;
        chip.addEventListener('click', () => { AudioFX.click(); equip(it.id, it.shortName); });
        const info = document.createElement('button');
        info.className = 'inv-info-btn';
        info.type = 'button';
        info.title = `${it.shortName}の詳細`;
        info.textContent = 'i';
        info.addEventListener('click', () => openDetail(it));
        grp.appendChild(chip);
        grp.appendChild(info);
        container.appendChild(grp);
      } else {
        const chip = document.createElement('button');
        chip.className = 'inv-chip' + (State.equippedItem === it.id ? ' equipped' : '');
        chip.type = 'button';
        chip.innerHTML = `${it.icon} ${escapeHtml(it.shortName)}`;
        chip.addEventListener('click', () => openDetail(it));
        container.appendChild(chip);
      }
    });
  }

  /* =========================================================
     Core Declarative Action Runner
     ========================================================= */
  function runActions(actions, ctx) {
    if (!Array.isArray(actions)) return;
    for (const act of actions) {
      if (act.when && !evalWhen(act.when)) continue;
      const t = act.type;
      if (t === 'branch') { runActions(act.do, ctx); continue; }
      if (t === 'setFlag') { State.flags[act.key] = act.value; updateHUD(); continue; }
      if (t === 'spotEcho') { State.echoSpotted[act.id] = true; updateEchoChip(); continue; }
      if (t === 'giveItem') { State.items[act.id] = true; ctx.refreshPouch(); continue; }
      if (t === 'consumeEquip') { State.equippedItem = null; ctx.refreshPouch(); continue; }
      if (t === 'bpmDelta') { setBPM(State.bpm + (act.value || 0)); continue; }
      if (t === 'sfx') { if (AudioFX[act.name]) AudioFX[act.name](); continue; }
      if (t === 'flash') { flash(act.alpha || 0.4, act.dur || 260); continue; }
      if (t === 'vibrate') { vibrate(act.pattern || 30); continue; }
      if (t === 'toast') { toast(fmt(act.text), act.dur || 2400); continue; }
      if (t === 'setImage') { if (ctx.setImage) ctx.setImage(getImage(act.img)); continue; }
      if (t === 'readItem') { openItemReadModal(act.id); continue; }
      if (t === 'openEchoLog') { openEchoLogModal(act.returnArea || ctx.areaId); return; }
      if (t === 'openDeliver') { openDeliverPanel(ctx.areaId, ctx.setImage); return; }
      if (t === 'gotoArea') { moveToArea(act.id); return; }
      if (t === 'gotoDeduce') { tryStartDeduction(act.returnArea || ctx.areaId); return; }
      if (t === 'gotoMinigame') { launchMinigame(act.id); return; }
      if (t === 'openKeypad') {
        openKeypadModal(act.id, (successActs) => runActions(successActs, ctx));
        continue;
      }
      if (t === 'echo' || t === 'camera') {
        const opts = {
          showMessage: ctx.showMessage,
          label: act.label,
          actionLabel: act.actionLabel || '',
          actionClass: act.actionClass || 'btn-ghost btn-sm',
          actionHtml: act.actionLabel ? `<button class="btn ${act.actionClass || 'btn-ghost btn-sm'}" style="width:100%;">${escapeHtml(act.actionLabel)}</button>` : '',
          onAction: act.onAction ? () => runActions([act.onAction], ctx) : undefined
        };
        if (t === 'camera') openCameraViewfinder(act.id, opts);
        else triggerMemoryEcho(act.id, opts);
        continue;
      }
      if (t === 'officeDeliverEcho') {
        const hasBoth = hasAllDeductionItems();
        const canDedNow = canStartDeduction();
        const delEchoId = act.echoId || (EP.meta && EP.meta.deliverEchoId) || 'office';
        const delLabel = act.deliverLabel || (EP.meta && EP.meta.deliverActionLabel) || '伝言箱へ2通を重ねて届ける';
        const delTitle = act.label || (EP.meta && EP.meta.deliverSpotLabel) || '木製の伝言箱';
        const actLbl = !hasBoth ? ''
          : State.flags.deductionSolved ? delLabel
          : canDedNow ? '状況推理モードで記憶を整理する'
          : `写真アルバムを開く（解析あと ${needEchoCount()} 枚）`;
        const actCls = !hasBoth ? '' : (State.flags.deductionSolved || canDedNow) ? 'btn-amber' : 'btn-ghost btn-sm';
        const actionHtml = actLbl ? `<button class="btn ${actCls}" style="width:100%;">${escapeHtml(actLbl)}</button>` : '';
        const onAction = !hasBoth ? undefined
          : State.flags.deductionSolved ? () => openDeliverPanel(ctx.areaId, ctx.setImage)
          : canDedNow ? () => tryStartDeduction(ctx.areaId)
          : () => openEchoLogModal(ctx.areaId);
        if (State.echoAnalyzed[delEchoId] && hasBoth && State.flags.deductionSolved) {
          openDeliverPanel(ctx.areaId, ctx.setImage);
        } else {
          triggerMemoryEcho(delEchoId, { showMessage: ctx.showMessage, label: delTitle, actionLabel: actLbl, actionClass: actCls, actionHtml, onAction });
        }
        continue;
      }
      if (t === 'itemGet') {
        showItemGet({
          eyebrow: act.eyebrow, name: act.name, desc: act.desc,
          imgSrc: getImage(act.img), icon: act.icon, accent: act.accent,
          msgTag: act.msgTag, msgType: act.msgType, msgLabel: act.msgLabel, msgText: act.msgText,
          actionLabel: act.actionLabel, actionClass: act.actionClass, okLabel: act.okLabel,
          onAction: act.onAction ? () => runActions([act.onAction], ctx) : undefined,
          onClose: act.onClose ? () => {
            const chosen = pickRule(act.onClose);
            if (chosen && chosen.do) runActions(chosen.do, ctx);
          } : undefined
        });
        continue;
      }
      if (t === 'msg') {
        ctx.showMessage({
          tag: act.tag, type: act.msgType || act.type || 'narration', label: act.label, text: fmt(act.text),
          actionHtml: act.actionLabel ? `<button class="btn ${act.actionClass || 'btn-ghost btn-sm'}" style="width:100%;">${escapeHtml(act.actionLabel)}</button>` : '',
          onAction: act.onAction ? () => runActions([act.onAction], ctx) : undefined
        });
        return;
      }
    }
  }

  /* =========================================================
     Exploration Scene Builder
     ========================================================= */
  function buildExploreScene({ areaId, imgSrc, imgAlt, fxType, badgeNo, badgeLabel, zones, fallbackTexts, initialMsg, getHint }) {
    const stage = document.getElementById('stage');
    const areaCfg = EP.areas[areaId];
    stage.innerHTML = `
      <div class="explore-wrap" id="ex-wrap">
        <img class="explore-img" id="ex-img-a" src="${imgSrc}" alt="${escapeHtml(imgAlt)}" draggable="false" />
        <img class="explore-img fade-out" id="ex-img-b" src="${imgSrc}" alt="" draggable="false" />
        <canvas class="fx-canvas" id="ex-fx"></canvas>
        <div class="flashlight-overlay" id="ex-light"></div>
        <div id="ex-dbg-zones"></div>
      </div>
      <div class="pane">
        <div class="story-box ${initialMsg.type || 'narration'}" id="ex-msg-box">
          <div class="dlg-row">
            <div class="dlg-portrait left hidden" id="ex-pt-left"><img alt="天野 澪" /></div>
            <div class="dlg-main">
              <div class="speaker-row">
                <span class="speaker-tag ${initialMsg.type || ''}" id="ex-msg-tag">${escapeHtml(initialMsg.tag)}</span>
                <span style="font-family:var(--font-mono);font-size:10px;color:var(--dim);" id="ex-found-tag">絵をタップして調査</span>
              </div>
              <p class="story-text" id="ex-msg-text"></p>
              <div id="ex-action-slot"></div>
            </div>
            <div class="dlg-portrait right hidden" id="ex-pt-right"><img alt="N.O.A." /></div>
          </div>
        </div>
        <div class="move-bar">
          <div class="move-head">
            <span>移動（繋がっている場所）</span>
            <span id="ex-pos-label">現在地: ${escapeHtml(areaCfg.name)}</span>
          </div>
          <div class="move-grid" id="ex-move-grid"></div>
        </div>
        <div class="explore-panel">
          <div id="ex-use-slot"></div>
          <div class="pouch-row" id="ex-pouch"></div>
          <div class="cam-album-row">
            <button class="cam-trigger-btn" id="ex-cam-btn" type="button"><span class="cam-signal-dot"></span><span>📷 カメラ</span></button>
            <button class="album-chip-btn" id="ex-echo-chip" type="button" title="撮影した1997年の写真を見る">🖼 写真 0/6</button>
            <button class="hint-chip-btn" id="ex-hint-btn" type="button">💡 ヒント</button>
          </div>
          <div class="hint-text hidden" id="ex-hint-box">${escapeHtml(getHint())}</div>
        </div>
      </div>
    `;

    const wrap = document.getElementById('ex-wrap');
    const light = document.getElementById('ex-light');
    const dbgLayer = document.getElementById('ex-dbg-zones');
    const moveGrid = document.getElementById('ex-move-grid');
    const msgBox = document.getElementById('ex-msg-box');
    const msgTag = document.getElementById('ex-msg-tag');
    const foundTag = document.getElementById('ex-found-tag');
    const msgText = document.getElementById('ex-msg-text');
    const actionSlot = document.getElementById('ex-action-slot');
    const pouch = document.getElementById('ex-pouch');
    const useSlot = document.getElementById('ex-use-slot');
    const hintBtn = document.getElementById('ex-hint-btn');
    const hintBox = document.getElementById('ex-hint-box');
    const camBtn = document.getElementById('ex-cam-btn');
    const echoChipBtn = document.getElementById('ex-echo-chip');
    const ptLeft = document.getElementById('ex-pt-left');
    const ptRight = document.getElementById('ex-pt-right');

    if (echoChipBtn) echoChipBtn.addEventListener('click', () => openEchoLogModal(areaId));

    const refreshDbgZones = () => {
      dbgLayer.innerHTML = zones.map(z => {
        const isKey = z.isKey !== undefined ? z.isKey : (z.keyWhen ? evalWhen(z.keyWhen) : false);
        return `<div class="dbg-zone ${isKey ? 'key-zone' : ''}" style="left:${z.x1}%;top:${z.y1}%;width:${z.x2 - z.x1}%;height:${z.y2 - z.y1}%;">${escapeHtml(z.label)}</div>`;
      }).join('');
    };
    refreshDbgZones();

    moveGrid.innerHTML = '';
    (areaCfg.exits || []).forEach(ex => {
      const b = document.createElement('button');
      b.className = 'move-btn' + (State.visited[ex.to] ? ' visited' : '') + (ex.offline ? ' offline-tag' : '');
      b.innerHTML = `<span>${ex.dir} ${escapeHtml(ex.label)}</span><span class="mv-sub">${escapeHtml(ex.via)}</span>`;
      b.addEventListener('click', () => {
        if (ex.lockFlag && !State.flags[ex.lockFlag]) {
          AudioFX.metalClink();
          showMessage({
            tag: '天野 澪', type: 'mio', label: '施錠中',
            text: ex.lockedMsg || '固く鍵がかかっていて開かない。先に鍵を見つけて扉に使おう。'
          });
          return;
        }
        moveToArea(ex.to);
      });
      moveGrid.appendChild(b);
    });

    let activeImgSlot = 0, curImgSrc = imgSrc;
    const imgA = document.getElementById('ex-img-a');
    const imgB = document.getElementById('ex-img-b');
    const setImage = (newSrc) => {
      if (!newSrc || newSrc === curImgSrc) return;
      curImgSrc = newSrc;
      const front = activeImgSlot === 0 ? imgB : imgA;
      const back = activeImgSlot === 0 ? imgA : imgB;
      front.src = newSrc; front.classList.remove('fade-out'); back.classList.add('fade-out');
      activeImgSlot = 1 - activeImgSlot;
    };

    let curTw = null, twFullText = '', twOnDone = null, twTyping = false;
    const stopTw = () => { if (curTw) { clearTimeout(curTw); curTw = null; } };
    const finishTw = () => {
      if (!twTyping) return;
      stopTw(); twTyping = false; msgText.textContent = twFullText;
      if (twOnDone) { const fn = twOnDone; twOnDone = null; fn(); }
    };
    msgBox.addEventListener('click', () => { if (twTyping) finishTw(); });

    const typeText = (text, onDone, speaker = 'narration') => {
      stopTw(); twFullText = text || ''; twOnDone = onDone || null; twTyping = true; msgText.textContent = '';
      let i = 0;
      const step = () => {
        if (!twTyping) return;
        if (i >= twFullText.length) {
          twTyping = false;
          if (twOnDone) { const fn = twOnDone; twOnDone = null; fn(); }
          return;
        }
        const ch = twFullText[i++];
        msgText.textContent += ch;
        AudioFX.textBlip(speaker, ch);
        const delay = (ch === '。' || ch === '！' || ch === '？' || ch === '\n') ? 120 : (ch === '、' || ch === '…' || ch === '―') ? 75 : 28;
        curTw = setTimeout(step, delay);
      };
      step();
    };

    const showMessage = ({ tag, type, text, label, actionHtml, onAction, instant }) => {
      const side = getPortraitSide(type, tag);
      msgBox.className = 'story-box ' + (type || 'narration') + (side === 'right' ? ' side-right' : '');
      msgTag.className = 'speaker-tag ' + (type || '');
      msgTag.textContent = tag || '天野 澪';
      foundTag.textContent = label || '';
      applyPortraitPair(ptLeft, ptRight, side);
      msgText.scrollTop = 0;
      // Show action buttons immediately (no waiting for typewriter to finish!)
      actionSlot.innerHTML = actionHtml || '';
      if (onAction) {
        const btn = actionSlot.querySelector('button');
        if (btn) btn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          finishTw();
          onAction();
        });
      }
      if (instant) {
        stopTw(); twTyping = false; msgText.textContent = text || '';
      } else {
        typeText(text, null, type || 'narration');
      }
    };

    if (camBtn) {
      camBtn.addEventListener('click', () => {
        AudioFX.unlock();
        const st = getAreaCameraState(areaId);
        if (st.mode === 'shoot' && st.echo) {
          openCameraViewfinder(st.echo, { showMessage });
        } else if (st.mode === 'inspect' && st.echo) {
          AudioFX.click();
          openEchoFlashback(st.echo, { showMessage, isNew: false });
        } else if (st.mode === 'unspotted') {
          AudioFX.click();
          showMessage({
            tag: 'N.O.A. カメラ', type: 'mio', label: '対象未特定',
            text: '闇雲に撮っても何も写らなさそうだ……。まずは絵の中で気になる場所をタップして、思念反応のある箇所を探してみよう。'
          });
        } else {
          AudioFX.click();
          const noSigMsg = areaCfg.cameraEmptyMsg || (areaId === 's1'
            ? 'ここではまだ強い思念反応が検知されない。まずは絵の中の気になる場所や駅舎の中を調べてみよう。'
            : 'この場所の思念写真はすでに撮影・解析済みだ。「🖼 写真」からいつでも見返せる。');
          showMessage({
            tag: 'N.O.A. カメラ', type: 'mio', label: '反応なし', text: noSigMsg,
            actionHtml: echoCount() > 0 ? `<button class="btn btn-ghost btn-sm" style="width:100%;">🖼 写真アルバムを開く</button>` : '',
            onAction: echoCount() > 0 ? () => openEchoLogModal(areaId) : undefined
          });
        }
      });
    }

    const refreshPouch = () => { renderCommonInventory(pouch, useSlot, showMessage); refreshDbgZones(); };
    State.refreshExploreBar = () => {
      refreshDbgZones();
      if (hintBox) hintBox.textContent = getHint();
    };
    refreshPouch();
    updateEchoChip();
    showMessage({ tag: initialMsg.tag, type: initialMsg.type, text: initialMsg.text, label: '絵をタップして調査' });

    let hintOpen = false;
    hintBtn.addEventListener('click', () => {
      AudioFX.click(); hintOpen = !hintOpen;
      hintBox.textContent = getHint();
      hintBox.classList.toggle('hidden', !hintOpen);
      hintBtn.classList.toggle('open', hintOpen);
      hintBtn.textContent = hintOpen ? '💡 閉じる' : '💡 ヒント';
    });

    const spawnRipple = (px, py, kind) => {
      const rp = document.createElement('div');
      rp.className = 'tap-ripple ' + (kind || '');
      rp.style.left = px + '%'; rp.style.top = py + '%';
      wrap.appendChild(rp); setTimeout(() => rp.remove(), 600);
    };
    const updateLight = (e) => {
      const r = wrap.getBoundingClientRect();
      light.style.setProperty('--lx', clamp(((e.clientX - r.left) / r.width) * 100, 0, 100).toFixed(1) + '%');
      light.style.setProperty('--ly', clamp(((e.clientY - r.top) / r.height) * 100, 0, 100).toFixed(1) + '%');
    };

    let downPos = null, fbIdx = 0;
    const onDown = (e) => { AudioFX.unlock(); downPos = { x: e.clientX, y: e.clientY }; updateLight(e); wrap.classList.add('shining'); };
    const onMove = (e) => { if (downPos) updateLight(e); };
    const onUp = (e) => {
      wrap.classList.remove('shining');
      if (!downPos) return;
      const dist = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
      downPos = null; if (dist > 28) return;
      const r = wrap.getBoundingClientRect();
      const px = clamp(((e.clientX - r.left) / r.width) * 100, 0, 100);
      const py = clamp(((e.clientY - r.top) / r.height) * 100, 0, 100);
      State.tapCounts[areaId] = (State.tapCounts[areaId] || 0) + 1;
      log(`tap ${areaId}: x=${px.toFixed(1)}% y=${py.toFixed(1)}%`);

      const hit = zones.find(z => px >= z.x1 && px <= z.x2 && py >= z.y1 && py <= z.y2);
      if (hit) {
        const res = hit.onInspect({ areaId, showMessage, refreshPouch, setImage, equipped: State.equippedItem });
        const kind = res && res.kind ? res.kind : '';
        spawnRipple(px, py, kind);
        if (kind === 'key-event') { vibrate([25, 30, 25]); }
        else if (kind === 'clue') { if (!res || !res.silent) AudioFX.noaPing(); vibrate(18); }
        else { if (!res || !res.silent) AudioFX.click(); }
      } else {
        spawnRipple(px, py, ''); AudioFX.click();
        showMessage({ tag: '観察', type: 'narration', label: '', text: fallbackTexts[fbIdx % fallbackTexts.length] });
        fbIdx++;
      }
      hintBox.textContent = getHint();
    };
    wrap.addEventListener('pointerdown', onDown);
    wrap.addEventListener('pointermove', onMove);
    wrap.addEventListener('pointerup', onUp);
    wrap.addEventListener('pointercancel', () => { downPos = null; wrap.classList.remove('shining'); });

    // Fleeting silent ghost apparition (while Ritsu is unpurified)
    let lastGhostAt = 0;
    const spawnGhostGlimpse = (force = false) => {
      if (!force && State.flags.spiritReleased) return;
      const now = performance.now();
      if (!force && now - lastGhostAt < 10500) return;
      lastGhostAt = now;
      const pos = areaCfg.ghostSpot || { x: 60, y: 52 };
      const el = document.createElement('div');
      const isRaw = hasAnyDeductionItem() && !State.flags.spiritReleased;
      el.className = 'ghost-glimpse' + (isRaw ? ' raw' : '');
      el.style.left = (pos.x + (Math.random() - 0.5) * 6) + '%';
      el.style.top = pos.y + '%';
      el.innerHTML = `<svg viewBox="0 0 80 130" width="78" height="128" aria-hidden="true">
        <defs><radialGradient id="ghAura" cx="50%" cy="38%" r="55%">
          <stop offset="0%" stop-color="${isRaw ? '#ff9d9d' : '#c6f1ff'}" stop-opacity="0.85"/>
          <stop offset="100%" stop-color="#3a7a92" stop-opacity="0"/>
        </radialGradient></defs>
        <ellipse cx="40" cy="52" rx="34" ry="50" fill="url(#ghAura)"/>
        <ellipse cx="41" cy="27" rx="11" ry="13" fill="rgba(220,244,252,0.72)"/>
        <path d="M29 22c2-11 22-12 24 0 2 9-1 18-3 22-4-4-6-10-12-10s-7 6-9 10c-2-5-2-14 0-22z" fill="rgba(26,42,52,0.85)"/>
        <circle cx="37" cy="28" r="1.4" fill="#eefcff"/><circle cx="44" cy="28" r="1.4" fill="#eefcff"/>
        <path d="M28 42c6-4 20-4 26 0l4 46c-8 10-26 12-34 0l4-46z" fill="rgba(195,234,246,0.46)"/>
        <path d="M30 48c-8 6-14 14-21 20l-4-2 2 5 5 1 2-3c7-5 14-12 20-16z" fill="rgba(228,248,255,0.78)"/>
        <path d="M51 48c5 8 7 18 8 28" stroke="rgba(205,236,246,0.42)" stroke-width="5" stroke-linecap="round" fill="none"/>
      </svg>`;
      wrap.appendChild(el);
      if (!force) setBPM(State.bpm + 4);
      setTimeout(() => el.remove(), 1120);
    };
    window.__spawnGhostTest = () => spawnGhostGlimpse(true);

    let ghostTimer = null;
    const scheduleGhost = (delayMs) => {
      if (ghostTimer) clearTimeout(ghostTimer);
      if (State.flags.spiritReleased) return;
      ghostTimer = setTimeout(() => {
        if (State.step === areaId && !State.flags.spiritReleased) {
          spawnGhostGlimpse(false); scheduleGhost(18000 + Math.random() * 9000);
        }
      }, delayMs);
    };
    scheduleGhost(areaId === 's3' ? 7500 : areaId === 's2' ? 11000 : 15000);
    const tapGhostHook = () => {
      if (State.flags.spiritReleased) return;
      const c = State.tapCounts[areaId];
      if ((areaId === 's2' && c === 3) || (areaId === 's3' && c === 2) || Math.random() < 0.2) {
        setTimeout(() => { if (State.step === areaId) spawnGhostGlimpse(false); }, 320);
      }
    };
    wrap.addEventListener('pointerup', tapGhostHook);

    const stopFx = attachAmbientFX(document.getElementById('ex-fx'), fxType);
    State.cleanupFn = () => {
      if (ghostTimer) clearTimeout(ghostTimer);
      wrap.removeEventListener('pointerup', tapGhostHook);
      stopTw(); stopFx();
      wrap.removeEventListener('pointerdown', onDown);
      wrap.removeEventListener('pointermove', onMove);
      wrap.removeEventListener('pointerup', onUp);
    };
    return { showMessage, refreshPouch, setImage };
  }

  /* =========================================================
     Deliver Sequence & Deduction Mode
     ========================================================= */
  function openDeliverPanel(areaId, setImageFn) {
    const pane = document.getElementById('stage').querySelector('.pane');
    const d = EP.delivery;
    State.step = 'deliver';
    pane.innerHTML = `
      <div class="mail-box">
        <div style="font-size:13px;color:var(--amber);font-weight:700;">${escapeHtml(d.title)}</div>
        <p style="margin:0;font-size:12.5px;color:var(--muted);">${escapeHtml(d.desc)}</p>
        <div class="mail-cards">
          <div class="mail-chip" id="chip-a">${escapeHtml(d.cardA.title)}<br><span style="font-size:10px;opacity:0.75;">${escapeHtml(d.cardA.sub)}</span></div>
          <div class="mail-chip" id="chip-b">${escapeHtml(d.cardB.title)}<br><span style="font-size:10px;opacity:0.75;">${escapeHtml(d.cardB.sub)}</span></div>
        </div>
        <button class="btn btn-amber" style="width:100%;" id="btn-deliver">${escapeHtml(d.btnLabel)}</button>
        <button class="btn btn-ghost btn-sm" id="btn-deliver-back">まだ調べてみる</button>
      </div>
    `;
    document.getElementById('btn-deliver-back').addEventListener('click', () => { AudioFX.click(); renderArea(areaId); });
    document.getElementById('btn-deliver').addEventListener('click', () => {
      State.flags.spiritReleased = true; State.flags.decryptedLog = true;
      document.getElementById('chip-a')?.classList.add('merged');
      document.getElementById('chip-b')?.classList.add('merged');
      AudioFX.purifyChord(); flash(0.65, 600); setBPM(76); vibrate([30, 60, 40]);
      if (setImageFn && d.cutImage) setImageFn(getImage(d.cutImage));
      setTimeout(() => {
        pane.innerHTML = '';
        const cfg = EP.areas[areaId];
        createStoryPlayer(pane, d.story, () => {
          transitionTo(areaId, (cfg && cfg.transitionLabel) || '部屋へ戻る', () => renderArea(areaId));
        }, '閉じる');
      }, 340);
    });
  }

  function renderDeductionMode(returnArea = 's5') {
    cleanupStage();
    const ded = EP.deduction;
    State.step = 'deduce'; State.loc = `${ded.barLabel} // ${ded.barSub}`;
    State.signal = 'offline'; State.usbActive = false;
    setBPM(86); AudioFX.setRainMode('deduce'); AudioFX.setBgmMood('deduce'); updateHUD();

    const stage = document.getElementById('stage');
    stage.innerHTML = `
      <div class="scene-bar">
        <span class="scene-bar-left"><strong>${escapeHtml(ded.barLabel)}</strong> ${escapeHtml(ded.barSub)}</span>
        <button class="hud-btn" id="ded-back">中断</button>
      </div>
      <div class="deduce-hero" id="ded-hero">
        <img src="${getImage(ded.portrait)}" alt="${escapeHtml(ded.portraitAlt || '')}" />
        <div class="deduce-hero-scrim"></div>
        <div class="deduce-top-row">
          <span class="deduce-badge" id="ded-badge">STEP 1 / ${ded.questions.length}</span>
          <span class="echo-chip ${analyzedCount() >= EP.echoes.order.length ? 'full' : ''}">写真解析 ${analyzedCount()}/${EP.echoes.order.length}</span>
        </div>
        <div class="deduce-step-bar"><div class="deduce-step-fill" id="ded-fill" style="width:0%"></div></div>
      </div>
      <div class="pane" style="gap:10px;">
        <div class="deduce-q-box" id="ded-msg-box">
          <div class="deduce-q-head">
            <span class="deduce-q-pill" id="ded-q-pill">QUESTION 1</span>
            <span class="deduce-q-sub" id="ded-sub"></span>
          </div>
          <p class="story-text" id="ded-text"></p>
        </div>
        <div class="deduce-divider" id="ded-divider">答えをタップして選択</div>
        <div class="deduce-choices" id="ded-choices"></div>
      </div>
    `;
    document.getElementById('ded-back').addEventListener('click', () => { AudioFX.click(); moveToArea(returnArea); });

    const badge = document.getElementById('ded-badge');
    const fill = document.getElementById('ded-fill');
    const qBox = document.getElementById('ded-msg-box');
    const qPill = document.getElementById('ded-q-pill');
    const sub = document.getElementById('ded-sub');
    const divider = document.getElementById('ded-divider');
    const textEl = document.getElementById('ded-text');
    const choicesEl = document.getElementById('ded-choices');
    const heroEl = document.getElementById('ded-hero');

    let qIdx = 0, twTimer = null, twFull = '', typing = false, locked = false;
    const finishTw = () => { if (!typing) return; typing = false; if (twTimer) { clearTimeout(twTimer); twTimer = null; } textEl.textContent = twFull; };
    qBox.addEventListener('click', finishTw);
    const typeMsg = (msg) => {
      if (twTimer) { clearTimeout(twTimer); twTimer = null; }
      twFull = msg; typing = true; textEl.textContent = ''; let i = 0;
      const tick = () => {
        if (!typing) return;
        if (i >= twFull.length) { typing = false; return; }
        const ch = twFull[i++]; textEl.textContent += ch; AudioFX.textBlip('mio', ch);
        const delay = (ch === '。' || ch === '！' || ch === '？' || ch === '\n') ? 105 : (ch === '、' || ch === '…') ? 62 : 24;
        twTimer = setTimeout(tick, delay);
      };
      tick();
    };

    const renderSolved = () => {
      State.flags.deductionSolved = true;
      heroEl.classList.add('solved');
      qBox.className = 'deduce-q-box state-ok';
      qPill.textContent = '✓ 推理完了';
      badge.textContent = 'SOLVED // 整理完了';
      sub.textContent = '解放の方法が判明！';
      divider.textContent = '整理された真相';
      fill.style.width = '100%';
      AudioFX.setBgmMood('platform'); AudioFX.purifyChord(); flash(0.45, 420); vibrate([25, 40, 25]);
      typeMsg(ded.solvedMsg);
      const total = EP.echoes.order.length;
      const yearLbl = ded.photoYearLabel || '1997写真';
      const tlTitle = ded.timelineTitle || '1997.10.14 ―― 整理された真相';
      const bonusHtml = analyzedCount() >= total
        ? `<div style="font-size:11.5px;color:#9de6bc;border-top:1px dashed rgba(157,230,188,0.35);padding-top:7px;margin-top:3px;"><strong>✓ 全${total}枚の記憶を完全復元（${escapeHtml(yearLbl)} ${total}/${total}）</strong><br>${escapeHtml(ded.bonusFull)}</div>`
        : `<div style="font-size:11px;color:var(--muted);padding-top:4px;">※ 未解析の${escapeHtml(yearLbl)}はあと ${total - analyzedCount()} 枚あります（${total}/${total}で完全復号）。</div>`;
      const tlRows = ded.timeline.map(r => `<div class="tl-row"><span class="tl-time">${escapeHtml(r.time)}</span><span><span class="${escapeHtml(r.whoClass)}">${escapeHtml(r.who)}</span>：${escapeHtml(r.text)}</span></div>`).join('');
      choicesEl.innerHTML = `<div class="timeline-card"><div style="font-family:var(--font-mono);font-size:10.5px;letter-spacing:0.1em;color:var(--amber);">${escapeHtml(tlTitle)}</div>${tlRows}${bonusHtml}</div><button class="btn btn-amber" style="width:100%;" id="ded-go-next">${escapeHtml(ded.nextLabel)}</button>`;
      document.getElementById('ded-go-next').addEventListener('click', () => { AudioFX.click(); moveToArea(ded.nextArea || 's5'); });
    };

    const OPT_KEYS = ['A', 'B', 'C', 'D'];
    const renderQ = () => {
      locked = false;
      const q = ded.questions[qIdx];
      qBox.className = 'deduce-q-box';
      qPill.textContent = `問い ${qIdx + 1} / ${ded.questions.length}`;
      badge.textContent = `STEP ${qIdx + 1} / ${ded.questions.length}`;
      sub.textContent = q.title.replace(/^推理\s*\d+\s*\/\s*\d+：\s*/, '');
      divider.textContent = '答えをタップして選択';
      fill.style.width = `${Math.round((qIdx / ded.questions.length) * 100)}%`;
      typeMsg(q.ask);
      choicesEl.innerHTML = '';
      q.choices.forEach((ch, idx) => {
        const b = document.createElement('button');
        b.className = 'deduce-card';
        b.innerHTML = `
          <span class="deduce-opt-key">${OPT_KEYS[idx] || (idx + 1)}</span>
          <span class="deduce-opt-body">
            <span class="deduce-card-tag ${ch.tagCls || ''}">[${escapeHtml(ch.tag)}]</span>
            <span class="deduce-card-text">${escapeHtml(ch.text)}</span>
          </span>
          <span class="deduce-opt-arrow">›</span>
        `;
        b.addEventListener('click', () => {
          if (locked) return;
          if (ch.ok) {
            locked = true; b.classList.add('picked-ok');
            qBox.className = 'deduce-q-box state-ok';
            qPill.textContent = '✓ 正解';
            AudioFX.lockClick(true); vibrate([20, 30, 20]); typeMsg(q.okMsg);
            fill.style.width = `${Math.round(((qIdx + 1) / ded.questions.length) * 100)}%`;
            setTimeout(() => { qIdx++; if (qIdx >= ded.questions.length) renderSolved(); else renderQ(); }, 1450);
          } else {
            b.classList.remove('picked-ng'); void b.offsetWidth; b.classList.add('picked-ng');
            qBox.className = 'deduce-q-box state-ng';
            qPill.textContent = '✗ もう一度';
            AudioFX.click(); setBPM(State.bpm + 4); vibrate(45); typeMsg(q.ngMsg);
          }
        });
        choicesEl.appendChild(b);
      });
    };
    renderQ();
    State.cleanupFn = () => { if (twTimer) clearTimeout(twTimer); };
  }

  /* =========================================================
     Area Renderer & Special s4 Platform Logic
     ========================================================= */
  function moveToArea(areaId) {
    if (State.area === areaId && State.step === areaId) { toast('すでにここにいる'); return; }
    AudioFX.click();
    State.visited[areaId] = true; State.area = areaId;
    const cfg = EP.areas[areaId];
    transitionTo(areaId, cfg ? cfg.transitionLabel : areaId, () => renderArea(areaId));
  }

  function renderArea(areaId) {
    cleanupStage();
    const cfg = EP.areas[areaId];
    if (!cfg) return;
    const climaxArea = (EP.meta && EP.meta.climaxArea) || 's4';
    if (areaId === climaxArea && EP.s4Special) { renderScene4Special(areaId, cfg, EP.s4Special); return; }

    const prevSig = State.lastSignal;
    State.step = areaId; State.area = areaId;
    State.time = cfg.time; State.loc = cfg.loc;
    State.signal = cfg.signal; State.usbActive = false;
    State.lastSignal = State.signal;
    const bpm = (cfg.bpmWhenDelivered && State.flags.spiritReleased) ? cfg.bpmWhenDelivered : cfg.bpm;
    setBPM(bpm); AudioFX.setRainMode(cfg.rainMode || 'inside');
    let playedDrop = false;
    if (cfg.firstEnterFlag && !State.flags[cfg.firstEnterFlag]) {
      State.flags[cfg.firstEnterFlag] = true;
      playedDrop = true;
      AudioFX.signalDrop(); vibrate([60, 40, 80]);
      if (cfg.firstEnterGlitch) {
        const app = document.getElementById('app'); app.classList.add('glitch-flash'); setTimeout(() => app.classList.remove('glitch-flash'), 450);
      }
    }
    updateHUD();
    handleSignalTransition(prevSig, State.signal, playedDrop);

    const imgRule = pickRule(cfg.imageRules);
    const initRule = pickRule(cfg.initialMsgRules) || { tag: '観察', type: 'narration', text: '' };

    const zones = (cfg.zones || []).map(z => ({
      label: z.label,
      keyWhen: z.keyWhen,
      x1: z.x1, y1: z.y1, x2: z.x2, y2: z.y2,
      onInspect: (ctx) => {
        const matched = pickRule(z.cases);
        if (!matched) return { kind: '' };
        runActions(matched.do, ctx);
        return { kind: matched.kind || '', silent: !!matched.silent };
      }
    }));

    buildExploreScene({
      areaId,
      imgSrc: getImage(imgRule ? imgRule.img : ''),
      imgAlt: cfg.imgAlt,
      fxType: cfg.fxType,
      badgeNo: cfg.badgeNo,
      badgeLabel: cfg.badgeLabel,
      zones,
      fallbackTexts: cfg.fallbackTexts || [],
      initialMsg: { tag: initRule.tag, type: initRule.type, text: fmt(initRule.text) },
      getHint: () => { const r = pickRule(cfg.hintRules); return r ? fmt(r.text) : ''; }
    });
  }

  function renderScene4Special(areaId, cfg, sp) {
    const prevSig = State.lastSignal;
    const echoId = sp.echoId || 'postbox';
    const backArea = sp.backArea || 's2';
    const vesselLbl = (EP.meta && EP.meta.soulName) || (EP.meta && EP.meta.vesselLabel) || '魂';
    State.step = areaId; State.area = areaId; State.time = cfg.time; State.loc = cfg.loc;
    const s4HasSoul = (State.flags.spiritReleased || hasAnyDeductionItem()) && !State.flags.vesselSaved;
    const isRawSoul = s4HasSoul && !State.flags.spiritReleased;
    State.signal = s4HasSoul ? (sp.climaxSignal || 'online') : (sp.idleSignal || cfg.signal || 'online');
    State.usbActive = s4HasSoul || State.flags.vesselSaved;
    State.lastSignal = State.signal;
    setBPM(isRawSoul ? 108 : s4HasSoul ? 88 : (cfg.bpm || 80));
    AudioFX.setRainMode(cfg.rainMode || 'platform');
    let playedReconnect = false;
    if (s4HasSoul && !State.flags.climaxReconnectedOnce) {
      State.flags.climaxReconnectedOnce = true;
      playedReconnect = true;
      if (isRawSoul) AudioFX.revealSting(); else AudioFX.noaPing();
      vibrate([40, 30, 40]);
      const app = document.getElementById('app'); app.classList.add('glitch-flash'); setTimeout(() => app.classList.remove('glitch-flash'), 450);
    }
    updateHUD();
    handleSignalTransition(prevSig, State.signal, playedReconnect);

    const openFinalChoice = () => {
      const pane = document.getElementById('stage').querySelector('.pane');
      pane.innerHTML = '';
      const box = document.createElement('div');
      box.className = 'story-box clue';
      if (isRawSoul) {
        const c = sp.choiceRaw;
        box.innerHTML = `
          <div class="speaker-row"><span class="speaker-tag mio">天野 澪</span><span style="font-family:var(--font-mono);font-size:10px;color:var(--danger);">${escapeHtml(c.eyebrow)}</span></div>
          <p class="story-text">${escapeHtml(c.text)}</p>
          <div style="display:flex;flex-direction:column;gap:8px;margin-top:4px;">
            <button class="btn btn-amber btn-sm" id="ch-back-purify">${escapeHtml(c.backLabel)}</button>
            <button class="btn btn-ghost btn-sm" style="border-color:rgba(212,77,77,0.55);color:#ffb5b5;" id="ch-capture-raw">${escapeHtml(c.captureLabel)}</button>
          </div>
        `;
        pane.appendChild(box);
        document.getElementById('ch-back-purify').addEventListener('click', () => { AudioFX.click(); moveToArea(backArea); });
        document.getElementById('ch-capture-raw').addEventListener('click', () => {
          State.flags.finalChoice = 'raw'; AudioFX.revealSting(); setBPM(122); flash(0.32, 260);
          createStoryPlayer(pane, c.lines, () => launchMinigame('mg4'), c.doneLabel);
        });
      } else {
        const c = sp.choicePurified;
        box.innerHTML = `
          <div class="speaker-row"><span class="speaker-tag mio">天野 澪</span><span style="font-family:var(--font-mono);font-size:10px;color:var(--cyan);">${escapeHtml(c.eyebrow)}</span></div>
          <p class="story-text">${escapeHtml(c.text)}</p>
          <div style="display:flex;flex-direction:column;gap:8px;margin-top:4px;">
            ${c.options.map(o => `<button class="btn ${o.btnClass} btn-sm" data-oid="${o.id}">${escapeHtml(o.label)}</button>`).join('')}
          </div>
        `;
        pane.appendChild(box);
        box.querySelectorAll('[data-oid]').forEach(btn => {
          btn.addEventListener('click', () => {
            const opt = c.options.find(x => x.id === btn.dataset.oid);
            State.flags.finalChoice = opt.id;
            if (opt.sfx && AudioFX[opt.sfx]) AudioFX[opt.sfx]();
            if (opt.bpm) setBPM(opt.bpm);
            if (opt.flash) flash(opt.flash, 240);
            createStoryPlayer(pane, opt.lines, () => launchMinigame('mg4'), opt.doneLabel);
          });
        });
      }
    };

    const extraZones = (cfg.zones || []).map(z => ({
      label: z.label, x1: z.x1, y1: z.y1, x2: z.x2, y2: z.y2,
      onInspect: (ctx) => { const m = pickRule(z.cases); if (m) runActions(m.do, ctx); return { kind: m ? (m.kind || '') : '' }; }
    }));

    const pb = sp.postboxZone;
    const spotIdleText = sp.spotIdleText || '蔦の絡まった古い赤いポスト。近づいた瞬間、スマホが微かに震えて強い思念反応が出た……！ 1997年の気配がここに残っているみたいだ。';
    const spotSoulText = sp.spotSoulText || `赤いポストの足元から、強い思念反応が出ている……。『${vesselLbl}』に向き合う前に、まずカメラでここを撮ってみようか。`;
    const shootBtnLabel = sp.shootBtnLabel || '📷 ポスト前をカメラで撮る';
    const photoLabel = sp.photoLabel || '赤いポストの写真';
    const inspectTitle = sp.inspectTitle || '古い赤いポスト';
    const zones = [
      {
        label: pb.label, isKey: s4HasSoul, x1: pb.x1, y1: pb.y1, x2: pb.x2, y2: pb.y2,
        onInspect: ({ showMessage }) => {
          if (!s4HasSoul) {
            if (!State.echoes[echoId]) {
              State.echoSpotted[echoId] = true;
              updateEchoChip();
              AudioFX.noaPing();
              showMessage({
                tag: '天野 澪', type: 'mio', label: '思念反応検知',
                text: spotIdleText,
                actionHtml: `<button class="btn btn-primary" style="width:100%;">${escapeHtml(shootBtnLabel)}</button>`,
                onAction: () => openCameraViewfinder(echoId, {
                  showMessage, label: photoLabel,
                  actionLabel: sp.postboxIdleAction, actionClass: 'btn-ghost btn-sm',
                  actionHtml: `<button class="btn btn-ghost btn-sm" style="width:100%;">${escapeHtml(sp.postboxIdleAction)}</button>`,
                  onAction: () => showMessage({ tag: '観察', type: 'narration', label: inspectTitle, text: sp.postboxIdleText })
                })
              });
            } else if (!State.echoAnalyzed[echoId]) {
              showMessage({
                tag: '観察', type: 'narration', label: inspectTitle,
                text: `${sp.postboxIdleText}\n（撮影した過去写真は、下部の「🖼 写真」から見比べて解析できます。）`
              });
            } else {
              showMessage({ tag: '観察', type: 'narration', label: inspectTitle, text: sp.postboxIdleText });
            }
            return { kind: 'key-event', silent: true };
          }
          State.flags.climaxSpiritSpotted = true;
          const showSoulPrompt = () => {
            if (isRawSoul) {
              AudioFX.revealSting();
              showMessage({ tag: '警告・未成仏', type: 'clue', label: '激しい自我ノイズ', text: sp.soulRawText, actionHtml: `<button class="btn btn-amber" style="width:100%;">どうするか選ぶ…</button>`, onAction: openFinalChoice });
            } else {
              AudioFX.noaPing();
              showMessage({ tag: '天野 澪', type: 'clue', label: '自我の抜けた残像', text: sp.soulPurifiedText, actionHtml: `<button class="btn btn-amber" style="width:100%;">残像の前に立ち止まる…</button>`, onAction: openFinalChoice });
            }
          };
          if (!State.echoes[echoId]) {
            State.echoSpotted[echoId] = true;
            updateEchoChip();
            AudioFX.noaPing();
            showMessage({
              tag: '天野 澪', type: 'mio', label: '思念反応検知',
              text: spotSoulText,
              actionHtml: `<button class="btn btn-primary" style="width:100%;">${escapeHtml(shootBtnLabel)}</button>`,
              onAction: () => openCameraViewfinder(echoId, {
                showMessage, label: photoLabel,
                actionLabel: `目の前の『${vesselLbl}』に向き合う`, actionClass: 'btn-amber',
                actionHtml: `<button class="btn btn-amber" style="width:100%;">目の前の『${vesselLbl}』に向き合う</button>`,
                onAction: showSoulPrompt
              })
            });
          } else {
            showSoulPrompt();
          }
          return { kind: 'key-event', silent: true };
        }
      },
      ...extraZones
    ];

    buildExploreScene({
      areaId,
      imgSrc: getImage(s4HasSoul ? sp.imgSoul : sp.imgIdle),
      imgAlt: s4HasSoul ? (sp.imgAltSoul || '青白い魂が浮かんでいる') : cfg.imgAlt,
      fxType: s4HasSoul ? 'wisp' : (cfg.fxType || 'rain'),
      badgeNo: cfg.badgeNo,
      badgeLabel: isRawSoul ? sp.badgeRaw : (s4HasSoul ? sp.badgePurified : sp.badgeIdle),
      initialMsg: isRawSoul ? sp.initRaw : (s4HasSoul ? sp.initPurified : sp.initIdle),
      getHint: () => isRawSoul ? sp.hintRaw : (s4HasSoul ? sp.hintPurified : sp.hintIdle),
      fallbackTexts: [...cfg.fallbackTexts, s4HasSoul ? 'スマホに挿さったUSBメモリが、かすかに熱を帯びている……。' : (sp.idleFallback || '静かな空気だけが漂っている。')],
      zones
    });
  }

  /* =========================================================
     Title, Prologue, Minigame Dispatcher & Ending
     ========================================================= */
  function renderTitle() {
    State.step = 'title'; State.time = EP.meta.titleTime || '02:38'; State.signal = 'online'; State.usbActive = false;
    updateHUD();
    const stage = document.getElementById('stage');
    const epTabsHtml = EPISODE_CATALOG.map(ep => `
      <button type="button" class="ep-tab ${ep.id === currentEpId ? 'active' : ''}" data-ep-select="${ep.id}">
        ${ep.isNew ? '<span class="ep-tab-new">NEW</span>' : ''}
        <span class="ep-tab-num">${escapeHtml(ep.num)}</span>
        <span class="ep-tab-title">${escapeHtml(ep.title)}</span>
        <span class="ep-tab-sub">${escapeHtml(ep.sub)}</span>
      </button>
    `).join('');
    stage.innerHTML = `
      <div class="title-screen">
        <img class="title-bg" src="${getImage(EP.meta.titleBg)}" alt="${escapeHtml(EP.meta.episodeTitle)}" />
        <div class="title-scrim"></div>
        <canvas class="title-rain" id="title-rain"></canvas>
        <div class="title-content">
          <div class="eyebrow">${escapeHtml(EP.meta.eyebrow)}</div>
          <h1 class="title-logo">${escapeHtml(EP.meta.title)}</h1>
          <p class="title-ep">${escapeHtml(EP.meta.episodeTitle)}</p>
          <p class="title-sub">${escapeHtml(EP.meta.subtitle).replaceAll('\n', '<br>')}</p>
          <div class="ep-selector" id="ep-selector">${epTabsHtml}</div>
          <button class="btn btn-primary" id="btn-start">${escapeHtml(EP.meta.startLabel)}</button>
          <div class="audio-notice">
            <div class="audio-notice-row">
              <span>※ 音テストで確認できます</span>
              <button class="hud-btn active" id="title-sound-test">音テスト</button>
            </div>
            <div class="audio-diag" id="title-audio-diag">音声状態: 未初期化（タップで起動）</div>
          </div>
        </div>
      </div>
    `;
    const stopRain = attachAmbientFX(document.getElementById('title-rain'), EP.meta.titleFx || 'rain');
    AudioFX.updateStatusUI();
    document.getElementById('title-sound-test').addEventListener('click', () => AudioFX.testBoth());
    document.querySelectorAll('[data-ep-select]').forEach(btn => {
      btn.addEventListener('click', () => {
        const targetEp = btn.dataset.epSelect;
        if (targetEp === currentEpId) return;
        AudioFX.click();
        stopRain();
        loadEpisode(targetEp, { autoStart: false });
      });
    });
    document.getElementById('btn-start').addEventListener('click', () => {
      AudioFX.unlock(); AudioFX.setRainMode(EP.meta.startRainMode || 'outside'); AudioFX.noaPing(); vibrate(30);
      stopRain(); transitionTo('prologue', EP.meta.startCurtain || 'USB MOUNTING...', renderPrologue);
    });
  }

  function renderPrologue() {
    cleanupStage();
    const pr = EP.prologue;
    const beats = pr.beats || [];
    const first = beats[0] || { img: "cut_usb", time: "00:42", loc: "", act: "序章" };
    State.step = "prologue"; State.time = first.time; State.loc = first.loc;
    State.signal = "online"; State.usbActive = false;
    setBPM(first.bpm || 74); AudioFX.setRainMode(first.rainMode || "outside"); updateHUD();

    const stage = document.getElementById("stage");
    stage.innerHTML = `
      <div class="scene-bar">
        <span class="scene-bar-left"><strong id="pro-act-badge">序章</strong> <span id="pro-act-title">${escapeHtml(first.act || "きっかけ")}</span></span>
        <button class="hud-btn active" id="pro-skip" type="button">スキップ ▸</button>
      </div>
      <div class="pro-frame" id="pro-frame">
        <img class="pro-img" id="pro-img-a" src="${getImage(first.img)}" alt="" />
        <img class="pro-img fade-out" id="pro-img-b" src="${getImage(first.img)}" alt="" />
        <canvas class="fx-canvas" id="pro-fx"></canvas>
        <div class="pro-vignette"></div>
        <div class="pro-progress"><div class="pro-progress-fill" id="pro-fill"></div></div>
      </div>
      <div class="pane" id="pro-pane" style="justify-content:center;padding-top:16px;padding-bottom:24px;"></div>
    `;

    const doSkip = () => {
      AudioFX.click();
      transitionTo(pr.skipTarget, pr.skipLabel, () => renderArea(pr.skipTarget));
    };
    document.getElementById("pro-skip").addEventListener("click", doSkip);

    const frame = document.getElementById("pro-frame");
    const imgA = document.getElementById("pro-img-a");
    const imgB = document.getElementById("pro-img-b");
    const fxCanvas = document.getElementById("pro-fx");
    const fill = document.getElementById("pro-fill");
    const actTitle = document.getElementById("pro-act-title");
    const pane = document.getElementById("pro-pane");

    let activeSlot = 0, curImgKey = first.img, curFxType = first.fx || "rain";
    let stopFx = attachAmbientFX(fxCanvas, curFxType);

    const swapImg = (imgKey) => {
      const targetSrc = getImage(imgKey);
      if (imgKey === curImgKey) return;
      curImgKey = imgKey;
      const front = activeSlot === 0 ? imgB : imgA;
      const back = activeSlot === 0 ? imgA : imgB;
      front.classList.remove("zoom");
      front.src = targetSrc;
      front.classList.remove("fade-out");
      back.classList.add("fade-out");
      void front.offsetWidth;
      requestAnimationFrame(() => front.classList.add("zoom"));
      activeSlot = 1 - activeSlot;
    };
    requestAnimationFrame(() => imgA.classList.add("zoom"));

    let bi = 0, twTimer = null;
    const renderBeat = () => {
      if (twTimer) { clearTimeout(twTimer); twTimer = null; }
      const item = beats[bi];
      State.time = item.time; State.loc = item.loc;
      if (item.type === "noa" || item.type === "log") State.usbActive = true;
      if (item.bpm) setBPM(item.bpm);
      if (item.rainMode) AudioFX.setRainMode(item.rainMode);
      updateHUD();

      if (actTitle && item.act) actTitle.textContent = item.act;
      if (fill) fill.style.width = `${Math.round(((bi + 1) / beats.length) * 100)}%`;

      swapImg(item.img);

      const nextFx = item.fx || "rain";
      if (nextFx !== curFxType) {
        curFxType = nextFx;
        if (stopFx) stopFx();
        stopFx = attachAmbientFX(fxCanvas, curFxType);
      }

      if (item.flash) {
        const a = typeof item.flash === "number" ? item.flash : 0.28;
        flash(a, item.flashDur || 240);
      }
      if (item.sfx && AudioFX[item.sfx]) AudioFX[item.sfx]();
      else if (item.type === "noa") AudioFX.noaPing();

      if (item.glitch) {
        const app = document.getElementById("app");
        app.classList.add("glitch-flash");
        setTimeout(() => app.classList.remove("glitch-flash"), 460);
      }
      if (item.shake) {
        frame.classList.remove("pro-shake");
        void frame.offsetWidth;
        frame.classList.add("pro-shake");
      }
      if (item.vibrate) vibrate(item.vibrate);

      const isLast = bi >= beats.length - 1;
      const sp = EP.speakers[item.type] || EP.speakers.narration;
      const tag = item.tag || sp.tag || "モノローグ";
      const side = getPortraitSide(item.type, tag);
      const box = document.createElement("div");
      box.className = "story-box " + (item.type || "narration") + (side === "right" ? " side-right" : "");
      const leftPt = side === "left" ? `<div class="dlg-portrait left"><img src="${getImage("face_mio")}" alt="天野 澪" /></div>` : "";
      const rightPt = side === "right" ? `<div class="dlg-portrait right"><img src="${getImage("face_noa")}" alt="N.O.A." /></div>` : "";
      box.innerHTML = `<div class="dlg-row">${leftPt}<div class="dlg-main"><div class="speaker-row"><span class="speaker-tag ${item.type || ""}">${escapeHtml(tag)}</span></div><p class="story-text"></p><div class="story-footer"><span>${bi + 1} / ${beats.length}</span><span class="sp-hint">…</span></div></div>${rightPt}</div>`;
      pane.innerHTML = "";
      pane.appendChild(box);

      const pEl = box.querySelector(".story-text"), hintEl = box.querySelector(".sp-hint");
      const btn = document.createElement("button");
      btn.className = "btn " + (item.btnClass || "btn-primary");
      btn.textContent = pr.doneLabel || "進む";
      btn.classList.add("hidden");
      btn.addEventListener("click", doSkip);
      if (isLast) pane.appendChild(btn);

      if (!isLast) {
        const sub = document.createElement("div");
        sub.className = "pro-skip-hint";
        sub.textContent = "枠タップで次へ ／ 右上の「スキップ」で本編へ";
        pane.appendChild(sub);
      }

      let typing = true, i = 0;
      const full = item.text || "";
      const finish = () => {
        if (!typing) return;
        typing = false;
        if (twTimer) { clearTimeout(twTimer); twTimer = null; }
        pEl.textContent = full;
        hintEl.textContent = isLast ? "下のボタンで本編へ" : "タップで次へ ▸";
        if (isLast) btn.classList.remove("hidden");
      };
      const tick = () => {
        if (!typing) return;
        if (i >= full.length) { finish(); return; }
        const ch = full[i++];
        pEl.textContent += ch;
        AudioFX.textBlip(item.type || "narration", ch);
        const delay = (ch === "。" || ch === "！" || ch === "？" || ch === "\n") ? 115 : (ch === "、" || ch === "…" || ch === "―") ? 70 : 27;
        twTimer = setTimeout(tick, delay);
      };
      tick();
      box.style.cursor = "pointer";
      box.addEventListener("click", () => {
        if (typing) { finish(); return; }
        if (!isLast) { AudioFX.click(); bi++; renderBeat(); }
      });
    };

    renderBeat();
    State.cleanupFn = () => {
      if (twTimer) clearTimeout(twTimer);
      if (stopFx) stopFx();
    };
  }

  function launchMinigame(id) {
    const fn = window.MiniGames && window.MiniGames[id];
    if (!fn) { toast(`未実装のミニゲーム: ${id}`); return; }
    fn({
      State, episode: EP, getImage,
      cleanupStage, updateHUD, setBPM, clamp, toast, flash, vibrate, transitionTo, createStoryPlayer,
      moveToArea, showItemGet, renderEnding,
      giveItem: (itemId) => { State.items[itemId] = true; },
      getFlag: (k) => !!State.flags[k],
      setFlag: (k, v) => { State.flags[k] = v; },
    });
  }

  function renderEnding() {
    cleanupStage();
    const end = EP.ending;
    const meta = EP.meta || {};
    State.step = 'ending'; State.time = end.time; State.loc = end.loc;
    State.signal = 'online'; State.usbActive = true; State.flags.vesselSaved = true;
    const purified = !!State.flags.spiritReleased;
    setBPM(purified ? 82 : 104); AudioFX.setRainMode('quiet');
    if (purified) AudioFX.endingTheme(); else AudioFX.revealSting();
    updateHUD();

    const routeBadge = purified
      ? `<span class="pill sig-online">${escapeHtml(end.badgePurified)}</span>`
      : `<span class="pill sig-offline">${escapeHtml(end.badgeRaw)}</span>`;
    const chKey = !purified ? 'raw' : (State.flags.finalChoice || 'default');
    const choiceNote = end.choiceNotes[chKey] || end.choiceNotes.default;
    const logExtra = purified ? (end.logExtras[State.flags.finalChoice] || '') : '';
    const totalEcho = EP.echoes.order.length;
    const totalSouls = meta.totalSouls || 5;
    const vesselBase = meta.vesselCountBase || 0;
    const vesselNum = vesselBase + 1;
    const remainCount = Math.max(0, totalSouls - vesselNum);
    const vesselLbl = meta.soulName || meta.vesselLabel || `第${vesselNum}の魂`;
    const clearEyebrow = end.clearEyebrow || `EPISODE ${String(vesselNum).padStart(2, '0')} CLEAR`;
    const coreFill = purified ? '#6fd3d8' : '#e03535';
    const coreStroke = purified ? '#c9f8fb' : '#ff9a9a';
    const silLine = end.silhouetteLine || `画面端の${totalSouls}つの魂コアのうち、${vesselNum}つ目が${purified ? '静かに青白く（抜け殻として）' : '冷たく赤く'}点灯した。`;
    const remainLine = end.remainLine || `あと${remainCount}つの魂が揃えば、このAIは本当に『完全な意識』を手に入れてしまう――。`;
    const soulSvgNodes = Array.from({ length: totalSouls }, (_, i) => {
      const cx = 24 + i * 43;
      const isPast = i < vesselBase;
      const isCur = i === vesselBase;
      const fill = isCur ? coreFill : isPast ? '#d49b5a' : '#1b2630';
      const stroke = isCur ? coreStroke : isPast ? '#f3cfa0' : '#465a6b';
      const r = isCur ? 11.5 : isPast ? 9.5 : 8.5;
      const halo = isCur
        ? `<circle cx="${cx}" cy="34" r="19" fill="${coreFill}" opacity="0.18"><animate attributeName="r" values="16;22;16" dur="${purified ? '2.4s' : '0.95s'}" repeatCount="indefinite"/><animate attributeName="opacity" values="0.10;0.28;0.10" dur="${purified ? '2.4s' : '0.95s'}" repeatCount="indefinite"/></circle>`
        : '';
      const anim = isCur
        ? `<animate attributeName="opacity" values="${purified ? '0.72;1;0.72' : '0.78;1;0.78'}" dur="${purified ? '2.2s' : '0.85s'}" repeatCount="indefinite"/>`
        : '';
      return `${halo}<circle cx="${cx}" cy="34" r="${r}" fill="${fill}" stroke="${stroke}" stroke-width="1.8">${anim}</circle><text x="${cx}" y="60" text-anchor="middle" fill="${isCur || isPast ? '#d7e6f0' : '#5e7385'}" font-size="9.5" font-family="monospace">${i + 1}</text>`;
    }).join('');
    const catEntry = getCatalogEntry(currentEpId);
    const nextEpId = meta.nextEpisodeId !== undefined ? meta.nextEpisodeId : (catEntry ? catEntry.nextEpisodeId : null);
    const nextCat = nextEpId ? getCatalogEntry(nextEpId) : null;
    const nextBtnLabel = meta.nextEpisodeBtn || (catEntry && catEntry.nextEpisodeBtn) || (nextCat ? `${nextCat.title}へ進む →` : '次のエピソードへ進む →');
    const nextEpBtnHtml = nextEpId
      ? `<button class="btn btn-amber" style="width:100%;" id="end-next-ep">${escapeHtml(nextBtnLabel)}</button>`
      : '';

    document.getElementById('stage').innerHTML = `
      <div class="pane">
        <div class="ending-card">
          <div class="eyebrow">${escapeHtml(clearEyebrow)}</div>
          <div style="display:flex;flex-wrap:wrap;gap:6px;justify-content:center;">
            ${routeBadge}
            <span class="echo-chip ${analyzedCount() >= totalEcho ? 'full' : ''}">写真解析 ${analyzedCount()}/${totalEcho}</span>
          </div>
          <div class="silhouette-stage">
            <svg width="220" height="72" viewBox="0 0 220 72" aria-label="5つの魂コア">
              <line x1="24" y1="34" x2="196" y2="34" stroke="rgba(140,175,196,0.28)" stroke-width="1.5" stroke-dasharray="4 4"/>
              ${soulSvgNodes}
            </svg>
          </div>
          <p style="margin:0;font-family:var(--font-serif);font-size:13.5px;line-height:1.85;color:var(--text);">
            ${escapeHtml(silLine)}<br>
            ${escapeHtml(choiceNote)}<br>
            ${escapeHtml(remainLine)}
          </p>
          <div style="width:100%;height:1px;background:var(--line);margin:4px 0;"></div>
          <div style="font-family:var(--font-serif);font-size:17px;letter-spacing:0.12em;">${escapeHtml(end.title)}</div>
          <div style="font-size:12px;color:var(--amber);">${escapeHtml(end.next)}</div>
          ${nextEpBtnHtml}
          <div class="btn-row" style="width:100%;">
            <button class="btn btn-ghost btn-sm" id="end-log">復号ログを見る</button>
            <button class="btn btn-ghost btn-sm" id="end-photo">撮影写真を見る</button>
          </div>
          <button class="btn btn-primary" style="width:100%;" id="end-replay">タイトルへ戻る（エピソード選択）</button>
        </div>
      </div>
    `;
    const logFile = end.logFileName || '1997.10.14_log';
    const logImgKey = end.logImg || 'cut_1997';
    const photoBgKey = (EP.mg4 && EP.mg4.bgImg) || 'scene4';
    document.getElementById('end-log').addEventListener('click', () => {
      AudioFX.click();
      if (!purified) {
        openModal(`復号データ：${logFile}`, `<div class="paper-card" style="font-family:var(--font-mono);font-size:12px;"><div class="paper-date">FILE: ${escapeHtml(logFile)} / CORRUPTED</div><span style="color:#8b2c2c;font-weight:700;">[復号失敗：未成仏のまま封印されたため破損]</span><br><br>${escapeHtml(end.logCorrupted)}</div>`);
      } else {
        const allNote = analyzedCount() >= totalEcho ? end.logAllEchoes : `<br><br><span style="color:#666;">[過去写真解析：${analyzedCount()}/${totalEcho}]（すべて解析すると完全復号）</span>`;
        openModal(`復号データ：${logFile}`, `<img class="inv-preview-img" src="${getImage(logImgKey)}" alt="" style="margin-bottom:10px;" /><div class="paper-card" style="font-family:var(--font-mono);font-size:12px;"><div class="paper-date">FILE: ${escapeHtml(logFile)} / RECOVERED</div>${end.logRecovered}${logExtra}${allNote}</div>`);
      }
    });
    document.getElementById('end-photo').addEventListener('click', () => {
      AudioFX.click();
      openModal(`USB保存写真（${vesselNum} / 5）`, `<div class="photo-frame"><img src="${State.capturedPhotoUrl || getImage(photoBgKey)}" alt="保存済み写真" /><div class="photo-meta"><span>第${vesselNum}の魂：${escapeHtml(vesselLbl)}</span><span>${purified ? '自我ノイズ：0%（抜け殻）' : `自我ノイズ：${escapeHtml(meta.rawNoiseLabel || '98%')}（未成仏）`}</span></div></div>`);
    });
    if (nextEpId) {
      document.getElementById('end-next-ep').addEventListener('click', () => {
        AudioFX.click();
        loadEpisode(nextEpId, { autoStart: false });
      });
    }
    document.getElementById('end-replay').addEventListener('click', () => {
      AudioFX.click(); resetProgress(); transitionTo('title', 'REBOOTING...', renderTitle);
    });
  }

  /* =========================================================
     Bootstrap, Episode Loader & Global Controls
     ========================================================= */
  function preloadEpisodeImages() {
    const urls = Object.values(IMAGES || {});
    let idx = 0;
    const next = () => {
      if (idx >= urls.length) return;
      const img = new Image();
      img.decoding = 'async';
      img.src = urls[idx++];
      setTimeout(next, 60);
    };
    setTimeout(next, 250);
  }

  function syncDebugDrawer() {
    const drawer = document.getElementById('debug-drawer');
    if (!drawer || !EP) return;
    ['s1', 's2', 's3', 's4', 's5'].forEach(aid => {
      const btn = drawer.querySelector(`[data-jump="${aid}"]`);
      if (btn && EP.areas && EP.areas[aid]) btn.textContent = EP.areas[aid].name || aid;
    });
    const phoneBtn = document.getElementById('dbg-phone-test');
    if (phoneBtn) {
      if (EP.keypads && EP.keypads.piano) phoneBtn.textContent = 'ピアノ テスト';
      else phoneBtn.textContent = '公衆電話 テスト';
    }
  }

  function wireControls() {
    document.getElementById('ig-msg-box').addEventListener('click', () => { if (igTwTyping) igFinishTw(); });
    document.getElementById('ig-action').addEventListener('click', () => {
      AudioFX.click(); igFinishTw();
      // Auto-close item-get overlay before opening letter/action so modals never double-stack
      document.getElementById('item-get-overlay').classList.add('hidden');
      const act = igOnAction; const cls = igOnClose;
      igOnAction = null; igOnClose = null;
      if (cls) cls();
      if (act) act();
    });

    // Camera viewfinder controls
    document.getElementById('cvf-close').addEventListener('click', () => {
      if (cvfShooting) return;
      AudioFX.click();
      cvfActiveId = null;
      document.getElementById('camera-vf-overlay').classList.add('hidden');
    });
    document.getElementById('cvf-shutter').addEventListener('click', fireCameraShutter);
    document.getElementById('cvf-frame').addEventListener('click', fireCameraShutter);

    // Interactive photo inspector controls
    document.getElementById('ef-frame').addEventListener('click', handleEfPhotoTap);
    document.getElementById('ef-compare-btn').addEventListener('click', () => {
      AudioFX.click();
      setEfComparing(!efComparing);
    });
    document.getElementById('ef-dlg-scroll').addEventListener('scroll', updateEfScrollHint, { passive: true });
    document.getElementById('ef-scroll-hint').addEventListener('click', () => {
      const sc = document.getElementById('ef-dlg-scroll');
      if (sc) sc.scrollBy({ top: 140, behavior: 'smooth' });
    });
    document.getElementById('ef-voice-box').addEventListener('click', () => { if (efTwTyping) efFinishTw(); });
    document.getElementById('ef-discover-box').addEventListener('click', () => { if (efTwTyping) efFinishTw(); });
    document.getElementById('ef-action').addEventListener('click', () => { AudioFX.click(); if (efOnAction) efOnAction(); });
    document.getElementById('ef-ok').addEventListener('click', () => {
      AudioFX.click(); efStopTw(); efOnAction = null; efCurrentId = null;
      document.getElementById('echo-flash-overlay').classList.add('hidden');
      updateEchoChip();
    });
    document.getElementById('ig-ok').addEventListener('click', () => {
      AudioFX.click(); igFinishTw();
      document.getElementById('item-get-overlay').classList.add('hidden');
      const fn = igOnClose; igOnClose = null; igOnAction = null; if (fn) fn();
    });

    document.getElementById('btn-sound').addEventListener('click', () => {
      AudioFX.unlock(); const next = !AudioFX.enabled; AudioFX.setEnabled(next);
      if (next) AudioFX.noaPing();
      toast(next ? `音声ON (${AudioFX.lastDiag})` : 'ミュートにしました');
    });

    const dbgDrawer = document.getElementById('debug-drawer');
    document.getElementById('btn-dbg').addEventListener('click', () => dbgDrawer.classList.toggle('hidden'));
    document.getElementById('dbg-close').addEventListener('click', () => dbgDrawer.classList.add('hidden'));
    document.getElementById('modal-close').addEventListener('click', closeModal);
    document.getElementById('modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });

    document.getElementById('dbg-hotspots').addEventListener('click', (e) => {
      State.debugHotspots = !State.debugHotspots;
      document.getElementById('app').classList.toggle('debug-mode', State.debugHotspots);
      e.currentTarget.textContent = `判定枠: ${State.debugHotspots ? 'ON' : 'OFF'}`;
      toast(`判定枠：${State.debugHotspots ? '表示' : '非表示'}`);
    });
    document.getElementById('dbg-audio-test').addEventListener('click', () => AudioFX.testBoth());
    document.getElementById('dbg-jingle-test').addEventListener('click', () => {
      AudioFX.unlock(); AudioFX.setEnabled(true); AudioFX.itemGetJingle('amber');
      toast('タラリーン♪（アイテム獲得ジングル試聴）');
    });
    document.getElementById('dbg-ghost-test').addEventListener('click', () => {
      AudioFX.unlock(); dbgDrawer.classList.add('hidden');
      if (window.__spawnGhostTest) window.__spawnGhostTest();
      else toast('探索画面で押すと幽霊の残像が出現します');
    });
    document.getElementById('dbg-phone-test').addEventListener('click', () => {
      AudioFX.unlock(); dbgDrawer.classList.add('hidden');
      if (EP.keypads && EP.keypads.piano) {
        openKeypadModal('piano', () => toast('ピアノ共鳴テスト成功！'));
      } else {
        openKeypadModal('payphone', () => {
          openCameraViewfinder('phone', { forceShoot: true });
        });
      }
    });
    document.getElementById('dbg-deduce-test').addEventListener('click', () => {
      AudioFX.unlock(); dbgDrawer.classList.add('hidden');
      getDeductionItems().forEach(k => { State.items[k] = true; }); State.flags.deductionSolved = false;
      EP.echoes.order.forEach(k => { State.echoes[k] = true; State.echoAnalyzed[k] = true; });
      const retArea = (EP.deduction && EP.deduction.nextArea) || 's5';
      transitionTo('deduce', 'MEMORY SYNC // 状況推理', () => renderDeductionMode(retArea));
    });

    dbgDrawer.querySelectorAll('[data-jump]').forEach(btn => {
      btn.addEventListener('click', () => {
        AudioFX.unlock(); const target = btn.dataset.jump; dbgDrawer.classList.add('hidden');
        if (target === 'title') renderTitle();
        else if (target === 'mg1') launchMinigame('mg1');
        else if (target === 'mg2b') { State.items.key = true; State.items.spray = true; launchMinigame('mg2b'); }
        else if (target === 'mg4') { State.flags.spiritReleased = true; launchMinigame('mg4'); }
        else if (target === 'ending') renderEnding();
        else if (EP.areas[target]) { State.visited[target] = true; State.area = target; renderArea(target); }
      });
    });
  }

  async function loadEpisode(epId, { autoStart = false } = {}) {
    currentEpId = epId || DEFAULT_EP_ID;
    try {
      const res = await fetch(`episodes/${currentEpId}.json`, { cache: 'no-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      EP = await res.json();
      if (window.NoaTextEditor) window.NoaTextEditor.onEpisodeLoad(currentEpId, EP);
      IMAGES = EP.images || {};
      document.title = `${EP.meta.title || 'N.O.A.'} ${EP.meta.episodeTitle || ''}`;
      resetProgress();
      if (AudioFX.setAmbienceProfile) {
        AudioFX.setAmbienceProfile(EP.meta.ambience || 'rain_station');
        AudioFX.setRainMode(EP.meta.titleRainMode || EP.meta.startRainMode || 'inside');
      }
      syncDebugDrawer();
      try {
        const u = new URL(location.href);
        u.searchParams.set('ep', currentEpId);
        history.replaceState(null, '', u.toString());
      } catch (_) {}
      if (autoStart) {
        transitionTo('prologue', EP.meta.startCurtain || 'LOADING...', renderPrologue);
      } else {
        renderTitle();
      }
      preloadEpisodeImages();
      log(`loaded episode: ${currentEpId}`);
    } catch (err) {
      document.getElementById('stage').innerHTML = `<div class="pane" style="justify-content:center;align-items:center;text-align:center;"><div class="story-box"><strong>シナリオ読み込みエラー</strong><p class="story-text">episodes/${escapeHtml(currentEpId)}.json を読み込めませんでした。\n${escapeHtml(err.message)}</p></div></div>`;
    }
  }

  async function loadCatalog() {
    try {
      const res = await fetch('episodes/index.json', { cache: 'no-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const cat = await res.json();
      if (Array.isArray(cat.episodes) && cat.episodes.length > 0) {
        EPISODE_CATALOG = cat.episodes;
      }
      if (cat.defaultEpisode) DEFAULT_EP_ID = cat.defaultEpisode;
    } catch (_) {
      if (!EPISODE_CATALOG.length) {
        EPISODE_CATALOG = [{ id: 'ep01', num: 'EP.01', title: '第1話『起動』', sub: '旧・廃駅舎 ／ 第1の魂', nextEpisodeId: 'ep02' }];
      }
    }
  }

  async function boot() {
    AudioFX.bindHost({ getState: () => State, toast });
    wireControls();
    await loadCatalog();
    const epId = new URLSearchParams(location.search).get('ep') || DEFAULT_EP_ID;
    await loadEpisode(epId, { autoStart: false });
  }

  boot();
})();
