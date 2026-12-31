/* ============================================================
   N.O.A. — Live In-Game Text & Image Review Editor (DBG / ?edit=1)
   Lets the author inspect, edit texts, comment on displayed images,
   revert changes, copy diffs, and export episode JSON while playing,
   with zero impact on normal play.
   ============================================================ */
(function () {
  'use strict';

  const ENABLE_KEY = 'noa_text_edit_enabled_v1';
  const STORE_PREFIX = 'noa_text_edits_v1:';
  const IMG_TAGS = ['画風/色味', '文字崩れ', '人物/表情', '構図/差分', '当たり判定', '要差し替え'];

  let enabled = false;
  let currentEpId = null;
  let epRef = null;
  let origEp = null;
  let edits = {};        // path -> { path, before, after, ts }
  let textComments = []; // { id, path, screen, label, text, comment, ts }
  let imgComments = [];  // { id, screen, label, imgKey, src, tags, comment, ts }
  let memos = [];        // { id, screen, snippet, note, ts }
  let activeTab = 'pick'; // 'pick' | 'images' | 'edit' | 'list'
  let activeTarget = null;
  let lastPickedList = [];
  let lastImageList = [];
  let appendingTarget = null; // { kind: 'textComment'|'imgComment'|'memo', id }
  const liveDomByPath = new Map();

  // DOM refs
  let fab = null;
  let backdrop = null;
  let bodyEl = null;
  let tabBtns = {};

  function showToast(msg) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.remove('show'), 2200);
  }

  function storageKey(epId) {
    return `${STORE_PREFIX}${epId}`;
  }

  function loadStored(epId) {
    edits = {};
    textComments = [];
    imgComments = [];
    memos = [];
    if (!epId) return;
    try {
      const raw = localStorage.getItem(storageKey(epId));
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        edits = (parsed.edits && typeof parsed.edits === 'object') ? parsed.edits : {};
        textComments = Array.isArray(parsed.textComments) ? parsed.textComments : [];
        imgComments = Array.isArray(parsed.imgComments) ? parsed.imgComments : [];
        memos = Array.isArray(parsed.memos) ? parsed.memos : [];
      }
    } catch (_) {}
  }

  function saveStored() {
    if (!currentEpId) return;
    try {
      localStorage.setItem(storageKey(currentEpId), JSON.stringify({ edits, textComments, imgComments, memos }));
    } catch (_) {}
    updateFabBadge();
  }

  function cloneDeep(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function parsePath(pathStr) {
    const tokens = [];
    const re = /([^.[\]]+)|\[(\d+)\]/g;
    let m;
    while ((m = re.exec(pathStr))) {
      if (m[1] !== undefined) tokens.push(m[1]);
      else tokens.push(Number(m[2]));
    }
    return tokens;
  }

  function getByPath(root, pathStr) {
    let cur = root;
    for (const k of parsePath(pathStr)) {
      if (cur == null || !(k in cur)) return undefined;
      cur = cur[k];
    }
    return cur;
  }

  function setByPath(root, pathStr, value) {
    const tokens = parsePath(pathStr);
    let cur = root;
    for (let i = 0; i < tokens.length - 1; i++) {
      const k = tokens[i];
      if (cur == null || !(k in cur)) return false;
      cur = cur[k];
    }
    const last = tokens[tokens.length - 1];
    if (cur == null || !(last in cur)) return false;
    cur[last] = value;
    return true;
  }

  function applyStoredEdits() {
    if (!epRef || !origEp) return;
    Object.values(edits).forEach(entry => {
      if (entry && entry.path && typeof entry.after === 'string') {
        const cur = getByPath(epRef, entry.path);
        if (typeof cur === 'string') setByPath(epRef, entry.path, entry.after);
      }
    });
  }

  function norm(s) {
    return String(s || '')
      .replace(/\r\n/g, '\n')
      .replace(/\u3000/g, ' ')
      .replace(/[ \t]+/g, ' ')
      .trim();
  }

  function stripQuotes(s) {
    return norm(s).replace(/^[「『"']+/, '').replace(/[」』"']+$/, '').trim();
  }

  function toRelSrc(imgEl) {
    const raw = imgEl.getAttribute('src') || imgEl.currentSrc || '';
    if (!raw || raw.startsWith('data:')) return raw;
    try {
      const u = new URL(imgEl.src || raw, location.href);
      const base = new URL('./', location.href).pathname;
      let p = u.pathname;
      if (p.startsWith(base)) p = p.slice(base.length);
      return p.replace(/^\/+/, '');
    } catch (_) {
      return raw.split('?')[0];
    }
  }

  function findImageKey(relSrc) {
    if (!epRef || !epRef.images || !relSrc) return null;
    const target = relSrc.split('?')[0].replace(/^\.\//, '');
    for (const [k, v] of Object.entries(epRef.images)) {
      if (typeof v === 'string' && v.replace(/^\.\//, '') === target) return k;
    }
    return null;
  }

  const SKIP_TOP_KEYS = new Set(['images', 'initialFlags']);
  const SKIP_PROP_KEYS = new Set([
    'id', 'type', 'sfx', 'img', 'presentImg', 'memoryImg', 'portrait', 'voice',
    'accent', 'btnClass', 'actionClass', 'action', 'signal', 'rainMode', 'fxType',
    'area', 'target', 'kind', 'answer', 'code', 'key', 'lockFlag', 'badgeNo',
    'nextEpisodeId', 'echo', 'when', 'setFlags', 'flag', 'notFlag', 'item', 'notItem',
    'inArea', 'src', 'icon'
  ]);

  function findPathsInEp(queryRaw) {
    if (!epRef) return [];
    const qNorm = norm(queryRaw);
    const qCore = stripQuotes(queryRaw);
    if (!qNorm) return [];

    const exact = [];
    const prefix = [];
    const sub = [];
    const seen = new Set();

    function walk(node, path, depth, lastKey) {
      if (node == null) return;
      if (typeof node === 'string') {
        if (SKIP_PROP_KEYS.has(lastKey)) return;
        const vNorm = norm(node);
        const vCore = stripQuotes(node);
        if (!vNorm) return;

        if (vNorm === qNorm || (qCore.length >= 2 && vCore === qCore)) {
          if (!seen.has(path)) { seen.add(path); exact.push({ path, value: node, match: '完全一致' }); }
        } else if (qNorm.length >= 4 && (vNorm.startsWith(qNorm) || (qCore.length >= 4 && vCore.startsWith(qCore)))) {
          if (!seen.has(path)) { seen.add(path); prefix.push({ path, value: node, match: '前方一致（表示途中）' }); }
        } else if (qNorm.length >= 6 && (vNorm.includes(qNorm) || (qNorm.includes(vNorm) && vNorm.length >= 8))) {
          if (!seen.has(path)) { seen.add(path); sub.push({ path, value: node, match: '部分一致' }); }
        }
        return;
      }
      if (Array.isArray(node)) {
        for (let i = 0; i < node.length; i++) walk(node[i], `${path}[${i}]`, depth + 1, lastKey);
        return;
      }
      if (typeof node === 'object') {
        for (const [k, v] of Object.entries(node)) {
          if (depth === 0 && SKIP_TOP_KEYS.has(k)) continue;
          if (k === 'when' || k === 'setFlags') continue;
          const nextPath = path ? `${path}.${k}` : k;
          walk(v, nextPath, depth + 1, k);
        }
      }
    }

    walk(epRef, '', 0, '');
    return [...exact, ...prefix, ...sub].slice(0, 12);
  }

  function isVisible(el) {
    if (!el) return false;
    if (el.classList && el.classList.contains('hidden')) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  function isActiveImg(el) {
    if (!el || !isVisible(el)) return false;
    if (el.classList && el.classList.contains('fade-out')) return false;
    const raw = el.getAttribute('src') || el.currentSrc || '';
    if (!raw) return false;
    // Skip hidden wrapper portraits
    if (el.closest('.dlg-portrait.hidden')) return false;
    return true;
  }

  function collectVisibleTargets() {
    const candidates = [];
    const seenEl = new Set();

    function push(label, el, screenName) {
      if (!el || seenEl.has(el) || !isVisible(el)) return;
      const text = (el.textContent || '').trim();
      if (!text) return;
      seenEl.add(el);
      candidates.push({
        label,
        screenName,
        domEl: el,
        rawText: text,
        matches: findPathsInEp(text)
      });
    }

    const eep = document.getElementById('echo-ep-overlay');
    if (isVisible(eep)) {
      push('エピソード本文', document.getElementById('eep-text'), 'エピソード再生');
      push('エピソード話者', document.getElementById('eep-tag'), 'エピソード再生');
      push('エピソード見出し', document.getElementById('eep-beat-pill'), 'エピソード再生');
      push('場所ラベル', document.getElementById('eep-place'), 'エピソード再生');
      return candidates;
    }

    const ef = document.getElementById('echo-flash-overlay');
    if (isVisible(ef)) {
      push('気づき本文', document.getElementById('ef-discover-text'), '写真解析');
      push('気づき見出し', document.getElementById('ef-discover-label'), '写真解析');
      push('残留思念テキスト', document.getElementById('ef-voice-text'), '写真解析');
      push('写真キャプション', document.getElementById('ef-caption'), '写真解析');
      push('マーカーラベル', document.getElementById('ef-marker-tag'), '写真解析');
      push('状態ヒント', document.getElementById('ef-status-pill'), '写真解析');
      return candidates;
    }

    const cvf = document.getElementById('camera-vf-overlay');
    if (isVisible(cvf)) {
      push('撮影プロンプト', document.getElementById('cvf-prompt'), 'カメラ');
      push('撮影場所', document.getElementById('cvf-place'), 'カメラ');
      push('撮影タグ', document.getElementById('cvf-tag'), 'カメラ');
      return candidates;
    }

    const ig = document.getElementById('item-get-overlay');
    if (isVisible(ig)) {
      push('アイテム取得メッセージ', document.getElementById('ig-msg-text'), 'アイテム取得');
      push('メッセージ見出し', document.getElementById('ig-msg-label'), 'アイテム取得');
      push('アイテム説明', document.getElementById('ig-desc'), 'アイテム取得');
      push('アイテム名', document.getElementById('ig-title'), 'アイテム取得');
      push('アクションボタン', document.getElementById('ig-action'), 'アイテム取得');
      return candidates;
    }

    const modal = document.getElementById('modal');
    if (isVisible(modal)) {
      push('モーダル見出し', document.getElementById('modal-title'), 'モーダル');
      modal.querySelectorAll('#modal-body p, #modal-body h4, #modal-body .note-body, #modal-body button').forEach((el, i) => {
        if ((el.textContent || '').trim().length >= 3) {
          push(`モーダル内 #${i + 1}`, el, 'モーダル');
        }
      });
      return candidates;
    }

    const stage = document.getElementById('stage');
    if (!stage) return candidates;

    const dedText = document.getElementById('ded-text');
    if (isVisible(dedText)) {
      push('推理の問題文', dedText, '状況推理');
      push('推理のサブ見出し', document.getElementById('ded-sub'), '状況推理');
      stage.querySelectorAll('#ded-choices button').forEach((btn, i) => {
        push(`推理の選択肢 ${i + 1}`, btn, '状況推理');
      });
      stage.querySelectorAll('.timeline-row, .timeline-card div').forEach((el, i) => {
        if ((el.textContent || '').trim().length >= 4 && !el.querySelector('*')) {
          push(`年表・解説 #${i + 1}`, el, '状況推理');
        }
      });
      return candidates;
    }

    const proPane = document.getElementById('pro-pane');
    if (isVisible(proPane)) {
      push('序章セリフ', proPane.querySelector('.story-text'), 'プロローグ');
      push('序章パート見出し', document.getElementById('pro-act-title'), 'プロローグ');
      return candidates;
    }

    const exText = document.getElementById('ex-msg-text');
    if (isVisible(exText)) {
      push('会話・説明テキスト', exText, '探索');
      const exLabel = document.getElementById('ex-msg-label') || stage.querySelector('#ex-msg-box .speaker-label');
      push('会話ラベル', exLabel, '探索');
      push('CTAボタン文言', document.getElementById('msg-act-btn'), '探索');
    }

    stage.querySelectorAll('.story-box .story-text').forEach((el, i) => {
      push(`本文テキスト #${i + 1}`, el, 'シーン');
    });

    stage.querySelectorAll('.ending-card h2, .ending-card h3, .ending-card p, .title-sub, .title-lead').forEach((el, i) => {
      push(`見出し・説明 #${i + 1}`, el, 'タイトル/終了');
    });

    const npb = document.getElementById('noa-push-banner');
    if (isVisible(npb)) {
      push('N.O.A.通知本文', document.getElementById('npb-body'), '通知');
    }

    return candidates;
  }

  function collectVisibleImages() {
    const out = [];
    const seenSrc = new Set();

    function push(label, el, screenName, allowHiddenOpacity) {
      if (!el) return;
      if (allowHiddenOpacity) {
        if (el.classList && el.classList.contains('hidden')) return;
        const r = el.getBoundingClientRect();
        if (!(r.width > 0 && r.height > 0)) return;
      } else if (!isActiveImg(el)) {
        return;
      }
      const raw = el.getAttribute('src') || el.currentSrc || '';
      if (!raw) return;
      const rel = toRelSrc(el);
      if (seenSrc.has(rel)) return;
      seenSrc.add(rel);
      const isData = rel.startsWith('data:');
      const imgKey = isData ? null : findImageKey(rel);
      out.push({
        label,
        screenName,
        src: rel,
        previewSrc: el.currentSrc || el.src || raw,
        imgKey,
        isData
      });
    }

    const eep = document.getElementById('echo-ep-overlay');
    if (isVisible(eep)) {
      push('エピソードCG', document.getElementById('eep-img'), 'エピソード再生');
      push('顔絵（左）', document.querySelector('#eep-pt-left img'), 'エピソード再生');
      push('顔絵（右）', document.querySelector('#eep-pt-right img'), 'エピソード再生');
      return out;
    }

    const ef = document.getElementById('echo-flash-overlay');
    if (isVisible(ef)) {
      push('過去写真（比較元）', document.getElementById('ef-img'), '写真解析', true);
      push('現代写真（比較先）', document.getElementById('ef-present-img'), '写真解析', true);
      push('顔絵（思念側）', document.querySelector('#ef-pt-left img'), '写真解析');
      push('顔絵（気づき側）', document.querySelector('#ef-disc-pt img'), '写真解析');
      return out;
    }

    const cvf = document.getElementById('camera-vf-overlay');
    if (isVisible(cvf)) {
      push('ファインダー背景（現代）', document.getElementById('cvf-present-img'), 'カメラ', true);
      push('ファインダー残像（過去）', document.getElementById('cvf-ghost-img'), 'カメラ', true);
      return out;
    }

    const ig = document.getElementById('item-get-overlay');
    if (isVisible(ig)) {
      push('アイテム画像', document.querySelector('#ig-visual img'), 'アイテム取得');
      push('顔絵（左）', document.querySelector('#ig-pt-left img'), 'アイテム取得');
      push('顔絵（右）', document.querySelector('#ig-pt-right img'), 'アイテム取得');
      return out;
    }

    const modal = document.getElementById('modal');
    if (isVisible(modal)) {
      modal.querySelectorAll('#modal-body img').forEach((el, i) => {
        push(`モーダル画像 #${i + 1}`, el, 'モーダル');
      });
      return out;
    }

    const stage = document.getElementById('stage');
    if (!stage) return out;

    const proFrame = document.getElementById('pro-frame');
    if (isVisible(proFrame)) {
      push('序章カット', document.getElementById('pro-img-a'), 'プロローグ');
      push('序章カット', document.getElementById('pro-img-b'), 'プロローグ');
      stage.querySelectorAll('.dlg-portrait img').forEach((el) => {
        const side = el.closest('.dlg-portrait.right') ? '右' : '左';
        push(`顔絵（${side}）`, el, 'プロローグ');
      });
      return out;
    }

    const dedHero = document.getElementById('ded-hero');
    if (isVisible(dedHero)) {
      push('推理モード背景・顔', dedHero.querySelector('img'), '状況推理');
      return out;
    }

    const locText = (document.getElementById('hud-loc')?.textContent || '').trim() || '探索';
    push('背景シーン', document.getElementById('ex-img-a'), locText);
    push('背景シーン', document.getElementById('ex-img-b'), locText);
    push('顔絵（左）', document.querySelector('#ex-pt-left img'), locText);
    push('顔絵（右）', document.querySelector('#ex-pt-right img'), locText);

    const titleBg = stage.querySelector('.title-bg');
    if (titleBg) push('タイトル背景', titleBg, 'タイトル');

    stage.querySelectorAll('img').forEach((el, i) => {
      if (el.closest('.dlg-portrait')) {
        const side = el.closest('.dlg-portrait.right') ? '右' : '左';
        push(`顔絵（${side}）`, el, locText);
      } else {
        push(`画面内画像 #${i + 1}`, el, locText);
      }
    });

    return out;
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function countChanges() {
    return Object.keys(edits).length + textComments.length + imgComments.length + memos.length;
  }

  function updateFabBadge() {
    if (!fab) return;
    const n = countChanges();
    fab.textContent = n > 0 ? `✏️ 編集 (${n})` : '✏️ 編集';
    const dbgBtn = document.getElementById('dbg-text-edit');
    if (dbgBtn) {
      dbgBtn.textContent = `✏️ テキスト・絵編集: ${enabled ? 'ON' : 'OFF'}${n > 0 ? ` (${n}件)` : ''}`;
      dbgBtn.classList.toggle('active', enabled);
    }
  }

  function buildUI() {
    if (fab) return;

    fab = document.createElement('button');
    fab.id = 'te-fab';
    fab.className = 'te-fab hidden';
    fab.type = 'button';
    fab.setAttribute('aria-label', '表示中のテキスト・絵に編集やコメントをする');
    fab.addEventListener('click', (e) => {
      e.stopPropagation();
      openEditor();
    });
    document.body.appendChild(fab);

    backdrop = document.createElement('div');
    backdrop.id = 'te-backdrop';
    backdrop.className = 'te-backdrop hidden';
    backdrop.innerHTML = `
      <div class="te-sheet" id="te-sheet" role="dialog" aria-label="テキスト・絵の編集">
        <div class="te-head">
          <div class="te-head-title">
            <strong>テキスト・絵 編集</strong>
            <span class="te-ep-badge" id="te-ep-badge">ep01</span>
          </div>
          <button class="te-icon-btn" id="te-close" type="button">閉じる</button>
        </div>
        <div class="te-tabs four">
          <button class="te-tab active" data-tab="pick" type="button">テキスト</button>
          <button class="te-tab" data-tab="images" type="button">絵コメント</button>
          <button class="te-tab" data-tab="edit" type="button">編集中</button>
          <button class="te-tab" data-tab="list" type="button">一覧 (<span id="te-list-count">0</span>)</button>
        </div>
        <div class="te-body" id="te-body"></div>
      </div>
    `;
    backdrop.addEventListener('click', (e) => {
      e.stopPropagation();
      if (e.target === backdrop) closeEditor();
    });
    backdrop.querySelector('#te-sheet').addEventListener('click', (e) => e.stopPropagation());
    backdrop.querySelector('#te-close').addEventListener('click', closeEditor);
    backdrop.querySelectorAll('.te-tab').forEach(btn => {
      tabBtns[btn.dataset.tab] = btn;
      btn.addEventListener('click', () => {
        activeTab = btn.dataset.tab;
        if (activeTab === 'pick') lastPickedList = collectVisibleTargets();
        if (activeTab === 'images') lastImageList = collectVisibleImages();
        renderSheet();
      });
    });

    document.body.appendChild(backdrop);
    bodyEl = backdrop.querySelector('#te-body');
  }

  function openEditor(defaultTab) {
    buildUI();
    lastPickedList = collectVisibleTargets();
    lastImageList = collectVisibleImages();
    if (defaultTab) {
      activeTab = defaultTab;
      renderSheet();
    } else if (lastPickedList.length === 1 && lastImageList.length === 0) {
      selectTextCandidate(lastPickedList[0]);
    } else {
      activeTab = 'pick';
      renderSheet();
    }
    backdrop.classList.remove('hidden');
  }

  function closeEditor() {
    appendingTarget = null;
    if (backdrop) backdrop.classList.add('hidden');
  }

  function selectTextCandidate(cand, chosenPath) {
    const matchObj = chosenPath
      ? cand.matches.find(m => m.path === chosenPath)
      : (cand.matches[0] || null);
    activeTarget = {
      kind: 'text',
      label: cand.label,
      screenName: cand.screenName,
      domEl: cand.domEl,
      rawText: cand.rawText,
      matches: cand.matches,
      path: matchObj ? matchObj.path : null,
      value: matchObj ? matchObj.value : cand.rawText,
      commentDraft: ''
    };
    activeTab = 'edit';
    renderSheet();
  }

  function selectImageCandidate(imgInfo) {
    activeTarget = {
      kind: 'image',
      label: imgInfo.label,
      screenName: imgInfo.screenName,
      src: imgInfo.src,
      previewSrc: imgInfo.previewSrc,
      imgKey: imgInfo.imgKey,
      isData: imgInfo.isData,
      tags: [],
      comment: ''
    };
    activeTab = 'edit';
    renderSheet();
  }

  function captureContext() {
    const dbgText = (document.getElementById('dbg-state')?.textContent || '').trim();
    const stateMatch = dbgText.match(/state:([^\s|]+)/);
    const stateId = stateMatch ? stateMatch[1] : '';
    const hudTime = (document.getElementById('hud-time')?.textContent || '').trim();
    const hudLoc = (document.getElementById('hud-loc')?.textContent || '').trim();

    const texts = collectVisibleTargets();
    const imgs = collectVisibleImages();
    const firstMatched = texts.find(t => t.matches && t.matches.length > 0);
    const firstText = firstMatched || texts[0] || null;
    const primaryImg = imgs.find(im => !im.isData && im.imgKey && !im.label.startsWith('顔絵')) || imgs.find(im => !im.isData && im.imgKey) || null;

    const parts = [];
    if (firstMatched && firstMatched.matches[0]) {
      parts.push(firstMatched.matches[0].path);
    } else if (stateId) {
      parts.push(stateId);
    }

    const eep = document.getElementById('echo-ep-overlay');
    const ef = document.getElementById('echo-flash-overlay');
    const cvf = document.getElementById('camera-vf-overlay');
    const ig = document.getElementById('item-get-overlay');
    const proPane = document.getElementById('pro-pane');

    let screenName = currentEpId || 'scene';
    if (isVisible(eep)) {
      screenName = 'エピソード再生';
      const step = (document.getElementById('eep-step')?.textContent || '').trim();
      const dt = (document.getElementById('eep-date')?.textContent || '').trim();
      if (!firstMatched && step) parts.push(`echo-ep ${step}`);
      if (dt) parts.push(dt);
    } else if (isVisible(ef)) {
      screenName = '写真解析';
      const dt = (document.getElementById('ef-date')?.textContent || '').trim();
      if (!firstMatched) parts.push('photo');
      if (dt) parts.push(dt);
    } else if (isVisible(cvf)) {
      screenName = 'カメラ';
      const pl = (document.getElementById('cvf-place')?.textContent || '').trim();
      if (pl) parts.push(pl);
    } else if (isVisible(ig)) {
      screenName = 'アイテム取得';
      const title = (document.getElementById('ig-title')?.textContent || '').trim();
      if (title) parts.push(title);
    } else if (isVisible(proPane)) {
      screenName = 'プロローグ';
      if (hudTime) parts.push(hudTime);
      if (hudLoc) parts.push(hudLoc);
    } else {
      screenName = stateId ? `探索 (${stateId})` : (currentEpId || '探索');
      if (hudTime) parts.push(hudTime);
      if (hudLoc) parts.push(hudLoc);
    }

    if (primaryImg && primaryImg.imgKey) {
      parts.push(primaryImg.imgKey);
    }

    const ctxId = parts.filter(Boolean).join(' | ');
    const snippet = firstText ? firstText.rawText.replace(/\n/g, ' ').slice(0, 60) : '';
    return { screenName, ctxId, snippet };
  }

  function openFreeMemo() {
    const ctx = captureContext();
    activeTarget = {
      kind: 'text',
      label: '自由メモ',
      screenName: ctx.screenName,
      ctxId: ctx.ctxId,
      domEl: null,
      rawText: ctx.snippet,
      matches: [],
      path: null,
      value: '',
      commentDraft: ''
    };
    activeTab = 'edit';
    renderSheet();
  }

  function formatDiffText() {
    const lines = [];
    lines.push(`【N.O.A. 修正リスト: ${currentEpId || 'unknown'}】`);
    const editArr = Object.values(edits);
    if (editArr.length > 0) {
      lines.push(`\n## テキスト修正 (${editArr.length}件)`);
      editArr.forEach((e, i) => {
        lines.push(`${i + 1}. \`${e.path}\``);
        lines.push(`   - 前: ${JSON.stringify(e.before)}`);
        lines.push(`   - 後: ${JSON.stringify(e.after)}`);
      });
    }
    if (textComments.length > 0) {
      lines.push(`\n## テキストへのコメント (${textComments.length}件)`);
      textComments.forEach((c, i) => {
        lines.push(`${i + 1}. \`${c.path}\` [${c.screen} / ${c.label}]`);
        if (c.text) lines.push(`   - 対象: ${JSON.stringify(c.text.slice(0, 80))}`);
        lines.push(`   - コメント: ${c.comment.replace(/\n/g, '\n     ')}`);
      });
    }
    if (imgComments.length > 0) {
      lines.push(`\n## 絵・アセットへのコメント (${imgComments.length}件)`);
      imgComments.forEach((c, i) => {
        const keyPart = c.imgKey ? ` (key: \`${c.imgKey}\`)` : '';
        const srcLabel = c.isData ? '撮影キャプチャ画像' : `\`${c.src}\``;
        lines.push(`${i + 1}. ${srcLabel}${keyPart} [${c.screen} / ${c.label}]`);
        if (c.tags && c.tags.length > 0) lines.push(`   - タグ: ${c.tags.join('・')}`);
        lines.push(`   - コメント: ${c.comment.replace(/\n/g, '\n     ')}`);
      });
    }
    if (memos.length > 0) {
      lines.push(`\n## 自由メモ (${memos.length}件)`);
      memos.forEach((m, i) => {
        const locPart = m.ctxId ? `${currentEpId || ''} / ${m.ctxId}` : m.screen;
        lines.push(`${i + 1}. [${locPart}] ${m.snippet ? `「${m.snippet}」` : ''}`);
        lines.push(`   - メモ: ${m.note.replace(/\n/g, '\n     ')}`);
      });
    }
    return lines.join('\n');
  }

  async function copyDiff() {
    const txt = formatDiffText();
    try {
      await navigator.clipboard.writeText(txt);
      showToast('修正＆コメント一覧をコピーしました！');
    } catch (_) {
      const ta = document.createElement('textarea');
      ta.value = txt;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      showToast('修正＆コメント一覧をコピーしました！');
    }
  }

  function downloadJson() {
    if (!epRef) return;
    const blob = new Blob([JSON.stringify(epRef, null, 2) + '\n'], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${currentEpId || 'episode'}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`${currentEpId}.json を保存しました`);
  }

  function restoreLiveDom(path, val) {
    if (typeof val !== 'string') return;
    const el = liveDomByPath.get(path);
    if (el && el.isConnected) el.textContent = val;
  }

  function revertOne(path) {
    if (!edits[path]) return;
    if (epRef && origEp) {
      const origVal = getByPath(origEp, path);
      if (typeof origVal === 'string') {
        setByPath(epRef, path, origVal);
        restoreLiveDom(path, origVal);
      }
    }
    delete edits[path];
    saveStored();
    renderSheet();
    showToast('元に戻しました');
  }

  function resetAll() {
    if (!confirm(`${currentEpId} のテキスト編集・コメント・メモをすべて破棄しますか？`)) return;
    Object.keys(edits).forEach(path => {
      if (epRef && origEp) {
        const origVal = getByPath(origEp, path);
        if (typeof origVal === 'string') {
          setByPath(epRef, path, origVal);
          restoreLiveDom(path, origVal);
        }
      }
    });
    edits = {};
    textComments = [];
    imgComments = [];
    memos = [];
    appendingTarget = null;
    saveStored();
    renderSheet();
    showToast('この話の編集をリセットしました');
  }

  function renderAppendBox(kind, id) {
    if (!appendingTarget || appendingTarget.kind !== kind || appendingTarget.id !== id) return '';
    return `
      <div class="te-append-box">
        <textarea class="te-textarea te-append-ta" id="te-append-ta" rows="2" placeholder="追記する内容を入力…"></textarea>
        <div class="te-row-actions">
          <button class="te-btn te-btn-primary te-btn-sm" id="te-append-save" type="button">追記を保存</button>
          <button class="te-btn te-btn-ghost te-btn-sm" id="te-append-cancel" type="button">キャンセル</button>
        </div>
      </div>
    `;
  }

  function renderExistingTextComments(path) {
    const list = textComments.filter(c => c.path === path);
    if (!list.length) return '';
    return `
      <div class="te-existing-list">
        ${list.map(c => `
          <div class="te-existing-item">
            <div class="te-existing-text">${escapeHtml(c.comment)}</div>
            <button class="te-mini-btn" data-del-tcmt="${escapeHtml(c.id)}" type="button">削除</button>
          </div>
        `).join('')}
      </div>
    `;
  }

  function renderExistingImgComments(src) {
    const list = imgComments.filter(c => c.src === src);
    if (!list.length) return '';
    return `
      <label class="te-field-label">登録済みコメント（${list.length}件）</label>
      <div class="te-existing-list">
        ${list.map(c => `
          <div class="te-existing-item img">
            <div class="te-existing-text">${c.tags && c.tags.length ? `[${escapeHtml(c.tags.join('・'))}] ` : ''}${escapeHtml(c.comment)}</div>
            <button class="te-mini-btn" data-del-icmt="${escapeHtml(c.id)}" type="button">削除</button>
          </div>
        `).join('')}
      </div>
    `;
  }

  function renderSheet() {
    if (!backdrop || !bodyEl) return;
    backdrop.querySelector('#te-ep-badge').textContent = currentEpId || '-';
    backdrop.querySelector('#te-list-count').textContent = String(countChanges());
    Object.entries(tabBtns).forEach(([k, btn]) => {
      btn.classList.toggle('active', k === activeTab);
    });

    if (activeTab === 'pick') {
      if (!lastPickedList.length) {
        bodyEl.innerHTML = `
          <div class="te-empty">
            この画面に編集できるテキストが見つかりませんでした。<br/>
            絵へのコメントは「絵コメント」タブから残せます。
          </div>
          <div class="te-row-actions">
            <button class="te-btn te-btn-primary" id="te-jump-images" type="button">絵コメントへ</button>
            <button class="te-btn te-btn-ghost" id="te-add-memo-free" type="button">自由メモ</button>
          </div>
        `;
        bodyEl.querySelector('#te-jump-images').addEventListener('click', () => {
          lastImageList = collectVisibleImages();
          activeTab = 'images';
          renderSheet();
        });
        bodyEl.querySelector('#te-add-memo-free').addEventListener('click', openFreeMemo);
        return;
      }
      bodyEl.innerHTML = `
        <p class="te-hint">編集・コメントしたいテキストをタップしてください：</p>
        <div class="te-pick-list">
          ${lastPickedList.map((c, idx) => {
            const matched = c.matches.length > 0;
            const cCount = matched
              ? textComments.filter(tc => c.matches.some(m => m.path === tc.path)).length
              : 0;
            const preview = c.rawText.replace(/\n/g, ' ').slice(0, 72);
            return `
              <button class="te-pick-item" data-idx="${idx}" type="button">
                <div class="te-pick-meta">
                  <span class="te-pick-label">${escapeHtml(c.label)}</span>
                  <span class="te-pill-group">
                    ${cCount > 0 ? `<span class="te-pill cmt">💬 ${cCount}</span>` : ''}
                    <span class="te-pill ${matched ? 'ok' : 'memo'}">${matched ? `JSON一致 (${c.matches.length})` : 'メモ対応'}</span>
                  </span>
                </div>
                <div class="te-pick-preview">${escapeHtml(preview)}${c.rawText.length > 72 ? '…' : ''}</div>
              </button>
            `;
          }).join('')}
        </div>
        <div class="te-row-actions" style="margin-top:10px;">
          <button class="te-btn te-btn-ghost" id="te-refresh-pick" type="button">再スキャン</button>
          <button class="te-btn te-btn-ghost" id="te-add-memo-free" type="button">自由メモ</button>
        </div>
      `;
      bodyEl.querySelectorAll('.te-pick-item').forEach(btn => {
        btn.addEventListener('click', () => selectTextCandidate(lastPickedList[Number(btn.dataset.idx)]));
      });
      bodyEl.querySelector('#te-refresh-pick').addEventListener('click', () => {
        lastPickedList = collectVisibleTargets();
        renderSheet();
      });
      bodyEl.querySelector('#te-add-memo-free').addEventListener('click', openFreeMemo);
      return;
    }

    if (activeTab === 'images') {
      if (!lastImageList.length) {
        bodyEl.innerHTML = `
          <div class="te-empty">
            この画面で検出できる画像がありませんでした。<br/>
            背景シーン・過去写真・エピソードCG・アイテム・顔絵の表示中にお試しください。
          </div>
          <div class="te-row-actions">
            <button class="te-btn te-btn-ghost" id="te-refresh-img" type="button">再スキャン</button>
          </div>
        `;
        bodyEl.querySelector('#te-refresh-img').addEventListener('click', () => {
          lastImageList = collectVisibleImages();
          renderSheet();
        });
        return;
      }
      bodyEl.innerHTML = `
        <p class="te-hint">コメントしたい絵をタップしてください：</p>
        <div class="te-img-list">
          ${lastImageList.map((im, idx) => {
            const cCount = imgComments.filter(c => c.src === im.src).length;
            const fileName = im.isData ? '撮影キャプチャ画像' : im.src.split('/').pop();
            return `
              <button class="te-img-item" data-idx="${idx}" type="button">
                <img class="te-img-thumb" src="${escapeHtml(im.previewSrc)}" alt="" />
                <div class="te-img-meta">
                  <div class="te-pick-meta">
                    <span class="te-pick-label">${escapeHtml(im.label)}</span>
                    ${cCount > 0 ? `<span class="te-pill img">${cCount}件</span>` : ''}
                  </div>
                  <div class="te-img-file">${escapeHtml(fileName)}</div>
                  ${im.imgKey ? `<div class="te-img-key">key: ${escapeHtml(im.imgKey)}</div>` : ''}
                </div>
              </button>
            `;
          }).join('')}
        </div>
        <div class="te-row-actions" style="margin-top:8px;">
          <button class="te-btn te-btn-ghost" id="te-refresh-img" type="button">再スキャン</button>
        </div>
      `;
      bodyEl.querySelectorAll('.te-img-item').forEach(btn => {
        btn.addEventListener('click', () => selectImageCandidate(lastImageList[Number(btn.dataset.idx)]));
      });
      bodyEl.querySelector('#te-refresh-img').addEventListener('click', () => {
        lastImageList = collectVisibleImages();
        renderSheet();
      });
      return;
    }

    if (activeTab === 'edit') {
      if (!activeTarget) {
        bodyEl.innerHTML = `<div class="te-empty">「テキスト」または「絵コメント」タブから対象を選んでください。</div>`;
        return;
      }

      if (activeTarget.kind === 'image') {
        const displayPath = activeTarget.isData ? '撮影キャプチャ画像' : activeTarget.src;
        bodyEl.innerHTML = `
          <div class="te-edit-meta">
            <span class="te-pick-label">${escapeHtml(activeTarget.screenName)} / ${escapeHtml(activeTarget.label)}</span>
          </div>
          <div class="te-img-preview-wrap">
            <img class="te-img-preview" src="${escapeHtml(activeTarget.previewSrc)}" alt="" />
          </div>
          <div class="te-path-chip img">
            <code>${escapeHtml(displayPath)}</code>
            ${activeTarget.imgKey ? ` (key: <code>${escapeHtml(activeTarget.imgKey)}</code>)` : ''}
          </div>
          ${renderExistingImgComments(activeTarget.src)}
          <label class="te-field-label">分類タグ（任意・複数可）</label>
          <div class="te-tag-row" id="te-tag-row">
            ${IMG_TAGS.map(t => `<button class="te-tag-btn ${activeTarget.tags.includes(t) ? 'on' : ''}" data-tag="${escapeHtml(t)}" type="button">${escapeHtml(t)}</button>`).join('')}
          </div>
          <label class="te-field-label">この絵に対するコメント（追記）</label>
          <textarea class="te-textarea" id="te-textarea" rows="4" placeholder="例：左上の文字が読めない／現代絵と位置が少しズレている／もう少し暗くしたい">${escapeHtml(activeTarget.comment || '')}</textarea>
          <div class="te-row-actions">
            <button class="te-btn te-btn-primary" id="te-save-img" type="button">コメントを保存</button>
          </div>
        `;
        bodyEl.querySelectorAll('[data-del-icmt]').forEach(btn => {
          btn.addEventListener('click', () => {
            imgComments = imgComments.filter(c => c.id !== btn.dataset.delIcmt);
            saveStored();
            renderSheet();
          });
        });
        bodyEl.querySelectorAll('.te-tag-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            const tag = btn.dataset.tag;
            if (activeTarget.tags.includes(tag)) {
              activeTarget.tags = activeTarget.tags.filter(t => t !== tag);
              btn.classList.remove('on');
            } else {
              activeTarget.tags.push(tag);
              btn.classList.add('on');
            }
          });
        });
        bodyEl.querySelector('#te-textarea').addEventListener('input', (e) => {
          activeTarget.comment = e.target.value;
        });
        bodyEl.querySelector('#te-save-img').addEventListener('click', () => {
          const comment = bodyEl.querySelector('#te-textarea').value.trim();
          if (!comment) {
            showToast('コメントを入力してください');
            return;
          }
          imgComments.push({
            id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            screen: activeTarget.screenName,
            label: activeTarget.label,
            imgKey: activeTarget.imgKey,
            src: activeTarget.src,
            isData: activeTarget.isData,
            tags: [...activeTarget.tags],
            comment,
            ts: Date.now()
          });
          saveStored();
          showToast('絵コメントを保存しました！');
          activeTarget = null;
          activeTab = 'list';
          renderSheet();
        });
        return;
      }

      // Text / Memo edit
      const hasMatch = Boolean(activeTarget.path);
      const multiMatchHtml = activeTarget.matches.length > 1
        ? `
          <label class="te-field-label">一致したJSON箇所（${activeTarget.matches.length}件）</label>
          <select class="te-select" id="te-path-select">
            ${activeTarget.matches.map(m => `
              <option value="${escapeHtml(m.path)}" ${m.path === activeTarget.path ? 'selected' : ''}>
                [${escapeHtml(m.match)}] ${escapeHtml(m.path)}
              </option>
            `).join('')}
          </select>
        `
        : hasMatch
          ? `<div class="te-path-chip">JSON: <code>${escapeHtml(activeTarget.path)}</code></div>`
          : `
            <label class="te-field-label">シーン／カットID（自動取得・編集可）</label>
            <input class="te-input" id="te-ctx-input" type="text" value="${escapeHtml(activeTarget.ctxId || '')}" placeholder="例：prologue.beats[2] | 22:32" />
            ${activeTarget.rawText ? `<div class="te-diff-quote">${escapeHtml(activeTarget.rawText.slice(0, 72))}${activeTarget.rawText.length > 72 ? '…' : ''}</div>` : ''}
          `;

      const commentSectionHtml = hasMatch ? `
        <div class="te-divider"></div>
        <div class="te-cmt-section">
          <label class="te-field-label">このテキストへのコメント（任意・追記可）</label>
          <div id="te-existing-comments">${renderExistingTextComments(activeTarget.path)}</div>
          <textarea class="te-textarea te-cmt-ta" id="te-comment-ta" rows="2" placeholder="例：言い回しをもう少し怖くしたい／前後の展開と整合性を確認したい">${escapeHtml(activeTarget.commentDraft || '')}</textarea>
          <div class="te-row-actions">
            <button class="te-btn te-btn-cmt" id="te-add-comment" type="button">💬 コメントを追記</button>
          </div>
        </div>
      ` : '';

      bodyEl.innerHTML = `
        <div class="te-edit-meta">
          <span class="te-pick-label">${escapeHtml(activeTarget.screenName)} / ${escapeHtml(activeTarget.label)}</span>
        </div>
        ${multiMatchHtml}
        <label class="te-field-label">${hasMatch ? '修正後のテキスト（改行もそのまま反映）' : '修正案・気になる点のメモ'}</label>
        <textarea class="te-textarea" id="te-textarea" rows="${hasMatch ? 4 : 5}">${escapeHtml(activeTarget.value)}</textarea>
        <div class="te-row-actions">
          <button class="te-btn te-btn-primary" id="te-save" type="button">${hasMatch ? '保存して画面に反映' : 'メモを保存'}</button>
          ${hasMatch && edits[activeTarget.path] ? `<button class="te-btn te-btn-danger" id="te-revert-cur" type="button">元に戻す</button>` : ''}
        </div>
        ${commentSectionHtml}
      `;

      const sel = bodyEl.querySelector('#te-path-select');
      const ta = bodyEl.querySelector('#te-textarea');
      const cmtTa = bodyEl.querySelector('#te-comment-ta');
      const existingWrap = bodyEl.querySelector('#te-existing-comments');

      function bindDelTextComments() {
        if (!existingWrap) return;
        existingWrap.querySelectorAll('[data-del-tcmt]').forEach(btn => {
          btn.addEventListener('click', () => {
            textComments = textComments.filter(c => c.id !== btn.dataset.delTcmt);
            saveStored();
            existingWrap.innerHTML = renderExistingTextComments(activeTarget.path);
            backdrop.querySelector('#te-list-count').textContent = String(countChanges());
            bindDelTextComments();
          });
        });
      }
      bindDelTextComments();

      if (cmtTa) {
        cmtTa.addEventListener('input', () => {
          activeTarget.commentDraft = cmtTa.value;
        });
      }

      if (sel) {
        sel.addEventListener('change', () => {
          const found = activeTarget.matches.find(m => m.path === sel.value);
          if (found) {
            activeTarget.path = found.path;
            activeTarget.value = found.value;
            ta.value = found.value;
            if (existingWrap) {
              existingWrap.innerHTML = renderExistingTextComments(activeTarget.path);
              bindDelTextComments();
            }
          }
        });
      }

      const revBtn = bodyEl.querySelector('#te-revert-cur');
      if (revBtn) {
        revBtn.addEventListener('click', () => {
          revertOne(activeTarget.path);
        });
      }

      function pushTextComment(note) {
        textComments.push({
          id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          path: activeTarget.path,
          screen: activeTarget.screenName,
          label: activeTarget.label,
          text: (ta.value || activeTarget.rawText || '').trim(),
          comment: note,
          ts: Date.now()
        });
      }

      const addCmtBtn = bodyEl.querySelector('#te-add-comment');
      if (addCmtBtn && cmtTa) {
        addCmtBtn.addEventListener('click', () => {
          const note = cmtTa.value.trim();
          if (!note) {
            showToast('コメントを入力してください');
            return;
          }
          pushTextComment(note);
          cmtTa.value = '';
          activeTarget.commentDraft = '';
          saveStored();
          backdrop.querySelector('#te-list-count').textContent = String(countChanges());
          if (existingWrap) {
            existingWrap.innerHTML = renderExistingTextComments(activeTarget.path);
            bindDelTextComments();
          }
          showToast('コメントを追記しました！');
        });
      }

      bodyEl.querySelector('#te-save').addEventListener('click', () => {
        const nextVal = ta.value;
        if (hasMatch) {
          const origVal = origEp ? getByPath(origEp, activeTarget.path) : getByPath(epRef, activeTarget.path);
          if (nextVal === origVal) {
            delete edits[activeTarget.path];
          } else {
            edits[activeTarget.path] = {
              path: activeTarget.path,
              before: typeof origVal === 'string' ? origVal : activeTarget.value,
              after: nextVal,
              ts: Date.now()
            };
          }
          setByPath(epRef, activeTarget.path, nextVal);
          if (activeTarget.domEl) {
            activeTarget.domEl.textContent = nextVal;
            liveDomByPath.set(activeTarget.path, activeTarget.domEl);
          }
          activeTarget.value = nextVal;
          const pendingComment = cmtTa ? cmtTa.value.trim() : '';
          if (pendingComment) {
            pushTextComment(pendingComment);
            activeTarget.commentDraft = '';
          }
          saveStored();
          showToast(pendingComment ? '反映＆コメント保存しました！' : '反映＆保存しました！');
          closeEditor();
        } else {
          const note = nextVal.trim();
          if (!note) {
            showToast('メモを入力してください');
            return;
          }
          const ctxVal = (bodyEl.querySelector('#te-ctx-input')?.value || activeTarget.ctxId || '').trim();
          memos.push({
            id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            screen: `${activeTarget.screenName} / ${activeTarget.label}`,
            ctxId: ctxVal,
            snippet: (activeTarget.rawText || '').slice(0, 60),
            note,
            ts: Date.now()
          });
          saveStored();
          showToast('メモを保存しました！');
          closeEditor();
        }
      });
      return;
    }

    // activeTab === 'list'
    const editArr = Object.values(edits);
    const itemsHtml = [
      ...editArr.map(e => `
        <div class="te-diff-card">
          <div class="te-diff-head">
            <code>${escapeHtml(e.path)}</code>
            <button class="te-mini-btn" data-revert="${escapeHtml(e.path)}" type="button">戻す</button>
          </div>
          <div class="te-diff-before">- ${escapeHtml(e.before)}</div>
          <div class="te-diff-after">+ ${escapeHtml(e.after)}</div>
        </div>
      `),
      ...textComments.map(c => `
        <div class="te-diff-card cmt">
          <div class="te-diff-head">
            <span>[コメント] <code>${escapeHtml(c.path)}</code></span>
            <span class="te-mini-group">
              <button class="te-mini-btn" data-append-kind="textComment" data-append-id="${escapeHtml(c.id)}" type="button">追記</button>
              <button class="te-mini-btn" data-del-tcmt="${escapeHtml(c.id)}" type="button">削除</button>
            </span>
          </div>
          ${c.text ? `<div class="te-diff-quote">${escapeHtml(c.text.slice(0, 72))}${c.text.length > 72 ? '…' : ''}</div>` : ''}
          <div class="te-diff-after">${escapeHtml(c.comment)}</div>
          ${renderAppendBox('textComment', c.id)}
        </div>
      `),
      ...imgComments.map(c => {
        const fname = c.isData ? '撮影キャプチャ画像' : c.src.split('/').pop();
        return `
          <div class="te-diff-card img">
            <div class="te-diff-head">
              <span>[絵] ${escapeHtml(fname)}${c.imgKey ? ` (${escapeHtml(c.imgKey)})` : ''}</span>
              <span class="te-mini-group">
                <button class="te-mini-btn" data-append-kind="imgComment" data-append-id="${escapeHtml(c.id)}" type="button">追記</button>
                <button class="te-mini-btn" data-del-img="${escapeHtml(c.id)}" type="button">削除</button>
              </span>
            </div>
            ${c.tags && c.tags.length > 0 ? `<div class="te-diff-tags">${c.tags.map(t => `<span class="te-pill img">${escapeHtml(t)}</span>`).join(' ')}</div>` : ''}
            <div class="te-diff-after">${escapeHtml(c.comment)}</div>
            ${renderAppendBox('imgComment', c.id)}
          </div>
        `;
      }),
      ...memos.map(m => `
        <div class="te-diff-card memo">
          <div class="te-diff-head">
            <span>[メモ] ${escapeHtml(m.ctxId || m.screen)}</span>
            <span class="te-mini-group">
              <button class="te-mini-btn" data-append-kind="memo" data-append-id="${escapeHtml(m.id)}" type="button">追記</button>
              <button class="te-mini-btn" data-del-memo="${escapeHtml(m.id)}" type="button">削除</button>
            </span>
          </div>
          ${m.snippet ? `<div class="te-diff-quote">${escapeHtml(m.snippet)}</div>` : ''}
          <div class="te-diff-after">${escapeHtml(m.note)}</div>
          ${renderAppendBox('memo', m.id)}
        </div>
      `)
    ].join('');

    bodyEl.innerHTML = `
      <div class="te-list-actions">
        <button class="te-btn te-btn-primary" id="te-copy-diff" type="button" ${countChanges() === 0 ? 'disabled' : ''}>変更だけコピー</button>
        <button class="te-btn te-btn-ghost" id="te-export-json" type="button">${escapeHtml(currentEpId)}.json 保存</button>
      </div>
      <button class="te-btn te-btn-ghost" id="te-list-add-memo" type="button" style="width:100%;">＋ 自由メモを追加</button>
      ${countChanges() > 0 ? itemsHtml : `<div class="te-empty">まだこの話の変更・コメントはありません。</div>`}
      ${countChanges() > 0 ? `<button class="te-btn te-btn-danger" id="te-reset-all" type="button" style="width:100%;margin-top:8px;">この話の編集を全リセット</button>` : ''}
    `;

    bodyEl.querySelector('#te-copy-diff').addEventListener('click', copyDiff);
    bodyEl.querySelector('#te-export-json').addEventListener('click', downloadJson);
    bodyEl.querySelector('#te-list-add-memo').addEventListener('click', openFreeMemo);
    const resetBtn = bodyEl.querySelector('#te-reset-all');
    if (resetBtn) resetBtn.addEventListener('click', resetAll);
    bodyEl.querySelectorAll('[data-revert]').forEach(btn => {
      btn.addEventListener('click', () => revertOne(btn.dataset.revert));
    });
    bodyEl.querySelectorAll('[data-del-tcmt]').forEach(btn => {
      btn.addEventListener('click', () => {
        textComments = textComments.filter(c => c.id !== btn.dataset.delTcmt);
        if (appendingTarget && appendingTarget.id === btn.dataset.delTcmt) appendingTarget = null;
        saveStored();
        renderSheet();
      });
    });
    bodyEl.querySelectorAll('[data-del-img]').forEach(btn => {
      btn.addEventListener('click', () => {
        imgComments = imgComments.filter(c => c.id !== btn.dataset.delImg);
        if (appendingTarget && appendingTarget.id === btn.dataset.delImg) appendingTarget = null;
        saveStored();
        renderSheet();
      });
    });
    bodyEl.querySelectorAll('[data-del-memo]').forEach(btn => {
      btn.addEventListener('click', () => {
        memos = memos.filter(m => m.id !== btn.dataset.delMemo);
        if (appendingTarget && appendingTarget.id === btn.dataset.delMemo) appendingTarget = null;
        saveStored();
        renderSheet();
      });
    });
    bodyEl.querySelectorAll('[data-append-id]').forEach(btn => {
      btn.addEventListener('click', () => {
        const kind = btn.dataset.appendKind;
        const id = btn.dataset.appendId;
        if (appendingTarget && appendingTarget.kind === kind && appendingTarget.id === id) {
          appendingTarget = null;
        } else {
          appendingTarget = { kind, id };
        }
        renderSheet();
        const appTa = bodyEl.querySelector('#te-append-ta');
        if (appTa) appTa.focus();
      });
    });
    const appSave = bodyEl.querySelector('#te-append-save');
    if (appSave) {
      appSave.addEventListener('click', () => {
        const extra = (bodyEl.querySelector('#te-append-ta')?.value || '').trim();
        if (!extra) {
          showToast('追記する内容を入力してください');
          return;
        }
        if (appendingTarget.kind === 'textComment') {
          const item = textComments.find(c => c.id === appendingTarget.id);
          if (item) {
            item.comment = `${item.comment}\n[追記] ${extra}`;
            item.ts = Date.now();
          }
        } else if (appendingTarget.kind === 'imgComment') {
          const item = imgComments.find(c => c.id === appendingTarget.id);
          if (item) {
            item.comment = `${item.comment}\n[追記] ${extra}`;
            item.ts = Date.now();
          }
        } else if (appendingTarget.kind === 'memo') {
          const item = memos.find(m => m.id === appendingTarget.id);
          if (item) {
            item.note = `${item.note}\n[追記] ${extra}`;
            item.ts = Date.now();
          }
        }
        appendingTarget = null;
        saveStored();
        renderSheet();
        showToast('コメントを追記しました！');
      });
    }
    const appCancel = bodyEl.querySelector('#te-append-cancel');
    if (appCancel) {
      appCancel.addEventListener('click', () => {
        appendingTarget = null;
        renderSheet();
      });
    }
  }

  function setEnabled(next) {
    enabled = Boolean(next);
    try { localStorage.setItem(ENABLE_KEY, enabled ? '1' : '0'); } catch (_) {}
    buildUI();
    fab.classList.toggle('hidden', !enabled);
    updateFabBadge();
    if (!enabled) closeEditor();
    showToast(enabled ? '✏️ テキスト・絵編集モード ON' : '編集モード OFF');
  }

  function onEpisodeLoad(epId, ep) {
    currentEpId = epId;
    epRef = ep;
    origEp = cloneDeep(ep);
    liveDomByPath.clear();
    loadStored(epId);
    applyStoredEdits();
    updateFabBadge();
  }

  function init() {
    buildUI();
    const qEdit = new URLSearchParams(location.search).get('edit');
    if (qEdit === '1' || qEdit === 'true') {
      enabled = true;
    } else {
      try { enabled = localStorage.getItem(ENABLE_KEY) === '1'; } catch (_) { enabled = false; }
    }
    fab.classList.toggle('hidden', !enabled);

    const dbgBtn = document.getElementById('dbg-text-edit');
    if (dbgBtn) {
      dbgBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        setEnabled(!enabled);
      });
    }

    document.addEventListener('keydown', (e) => {
      if (!enabled) return;
      if (e.key !== 'e' && e.key !== 'E') return;
      const tag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : '';
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      if (backdrop && !backdrop.classList.contains('hidden')) return;
      e.preventDefault();
      openEditor();
    });

    updateFabBadge();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  window.NoaTextEditor = {
    onEpisodeLoad,
    setEnabled,
    isEnabled: () => enabled,
    openEditor,
    closeEditor
  };
})();
