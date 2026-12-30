/* ============================================================
   N.O.A. — Live In-Game Text Editor (DBG / ?edit=1)
   Lets the author inspect, edit, revert, copy diffs, and export
   episode JSON directly while playing, with zero impact on normal play.
   ============================================================ */
(function () {
  'use strict';

  const ENABLE_KEY = 'noa_text_edit_enabled_v1';
  const STORE_PREFIX = 'noa_text_edits_v1:';

  let enabled = false;
  let currentEpId = null;
  let epRef = null;
  let origEp = null;
  let edits = {}; // path -> { path, before, after, ts }
  let memos = []; // { id, screen, snippet, note, ts }
  let activeTab = 'pick'; // 'pick' | 'edit' | 'list'
  let activeTarget = null; // { label, domEl, path, value, rawText, candidates }
  let lastPickedList = [];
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
    memos = [];
    if (!epId) return;
    try {
      const raw = localStorage.getItem(storageKey(epId));
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        edits = (parsed.edits && typeof parsed.edits === 'object') ? parsed.edits : {};
        memos = Array.isArray(parsed.memos) ? parsed.memos : [];
      }
    } catch (_) {}
  }

  function saveStored() {
    if (!currentEpId) return;
    try {
      localStorage.setItem(storageKey(currentEpId), JSON.stringify({ edits, memos }));
    } catch (_) {}
    updateFabBadge();
  }

  function cloneDeep(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  // Parse path like "echoes.defs.lamp.inspect.missHint" or "areas.s1.zones[0].actions[1].text"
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
        if (typeof cur === 'string') {
          setByPath(epRef, entry.path, entry.after);
        }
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

  const SKIP_TOP_KEYS = new Set(['images', 'initialFlags']);
  const SKIP_PROP_KEYS = new Set([
    'id', 'type', 'sfx', 'img', 'presentImg', 'memoryImg', 'portrait', 'voice',
    'accent', 'btnClass', 'actionClass', 'action', 'signal', 'rainMode', 'fxType',
    'area', 'target', 'kind', 'answer', 'code', 'key', 'lockFlag', 'badgeNo',
    'nextEpisodeId', 'echo', 'when', 'setFlags', 'flag', 'notFlag', 'item', 'notItem',
    'inArea', 'src', 'icon'
  ]);

  // Search EP JSON for strings matching query text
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
        } else if (qNorm.length >= 6 && (vNorm.includes(qNorm) || qNorm.includes(vNorm) && vNorm.length >= 8)) {
          if (!seen.has(path)) { seen.add(path); sub.push({ path, value: node, match: '部分一致' }); }
        }
        return;
      }
      if (Array.isArray(node)) {
        for (let i = 0; i < node.length; i++) {
          walk(node[i], `${path}[${i}]`, depth + 1, lastKey);
        }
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

  // Collect currently visible editable text fields prioritized by topmost active overlay
  function collectVisibleTargets() {
    const candidates = [];
    const seenEl = new Set();

    function push(label, el, screenName) {
      if (!el || seenEl.has(el) || !isVisible(el)) return;
      const text = (el.textContent || '').trim();
      if (!text) return;
      seenEl.add(el);
      const matches = findPathsInEp(text);
      candidates.push({
        label,
        screenName,
        domEl: el,
        rawText: text,
        matches
      });
    }

    // 1. Echo Illustrated Episode Overlay
    const eep = document.getElementById('echo-ep-overlay');
    if (isVisible(eep)) {
      push('エピソード本文', document.getElementById('eep-text'), 'エピソード再生');
      push('エピソード話者', document.getElementById('eep-tag'), 'エピソード再生');
      push('エピソード見出し', document.getElementById('eep-beat-pill'), 'エピソード再生');
      push('場所ラベル', document.getElementById('eep-place'), 'エピソード再生');
      return candidates;
    }

    // 2. Photo Inspector Overlay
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

    // 3. Camera Viewfinder Overlay
    const cvf = document.getElementById('camera-vf-overlay');
    if (isVisible(cvf)) {
      push('撮影プロンプト', document.getElementById('cvf-prompt'), 'カメラ');
      push('撮影場所', document.getElementById('cvf-place'), 'カメラ');
      push('撮影タグ', document.getElementById('cvf-tag'), 'カメラ');
      return candidates;
    }

    // 4. Item Acquired Overlay
    const ig = document.getElementById('item-get-overlay');
    if (isVisible(ig)) {
      push('アイテム取得メッセージ', document.getElementById('ig-msg-text'), 'アイテム取得');
      push('メッセージ見出し', document.getElementById('ig-msg-label'), 'アイテム取得');
      push('アイテム説明', document.getElementById('ig-desc'), 'アイテム取得');
      push('アイテム名', document.getElementById('ig-title'), 'アイテム取得');
      push('アクションボタン', document.getElementById('ig-action'), 'アイテム取得');
      return candidates;
    }

    // 5. Generic Modal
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

    // 6. Stage screens (Deduction / Prologue / Exploration / Ending)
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

    // Main exploration dialogue box
    const exText = document.getElementById('ex-msg-text');
    if (isVisible(exText)) {
      push('会話・説明テキスト', exText, '探索');
      const exLabel = document.getElementById('ex-msg-label') || stage.querySelector('#ex-msg-box .speaker-label');
      push('会話ラベル', exLabel, '探索');
      const actBtn = document.getElementById('msg-act-btn');
      push('CTAボタン文言', actBtn, '探索');
    }

    // Any other story-box text (s4Special, delivery, ending, etc.)
    stage.querySelectorAll('.story-box .story-text').forEach((el, i) => {
      push(`本文テキスト #${i + 1}`, el, 'シーン');
    });

    // Ending / title summaries
    stage.querySelectorAll('.ending-card h2, .ending-card h3, .ending-card p, .title-sub, .title-lead').forEach((el, i) => {
      push(`見出し・説明 #${i + 1}`, el, 'タイトル/終了');
    });

    // Push banner / toast if currently visible
    const npb = document.getElementById('noa-push-banner');
    if (isVisible(npb)) {
      push('N.O.A.通知本文', document.getElementById('npb-body'), '通知');
    }

    return candidates;
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function countChanges() {
    return Object.keys(edits).length + memos.length;
  }

  function updateFabBadge() {
    if (!fab) return;
    const n = countChanges();
    fab.textContent = n > 0 ? `✏️ 編集 (${n})` : '✏️ 編集';
    const dbgBtn = document.getElementById('dbg-text-edit');
    if (dbgBtn) {
      dbgBtn.textContent = `✏️ テキスト編集: ${enabled ? 'ON' : 'OFF'}${n > 0 ? ` (${n}件)` : ''}`;
      dbgBtn.classList.toggle('active', enabled);
    }
  }

  function buildUI() {
    if (fab) return;

    fab = document.createElement('button');
    fab.id = 'te-fab';
    fab.className = 'te-fab hidden';
    fab.type = 'button';
    fab.setAttribute('aria-label', '表示中テキストを編集');
    fab.addEventListener('click', (e) => {
      e.stopPropagation();
      openEditor();
    });
    document.body.appendChild(fab);

    backdrop = document.createElement('div');
    backdrop.id = 'te-backdrop';
    backdrop.className = 'te-backdrop hidden';
    backdrop.innerHTML = `
      <div class="te-sheet" id="te-sheet" role="dialog" aria-label="テキスト編集">
        <div class="te-head">
          <div class="te-head-title">
            <strong>テキスト編集</strong>
            <span class="te-ep-badge" id="te-ep-badge">ep01</span>
          </div>
          <button class="te-icon-btn" id="te-close" type="button">閉じる</button>
        </div>
        <div class="te-tabs">
          <button class="te-tab active" data-tab="pick" type="button">画面から選ぶ</button>
          <button class="te-tab" data-tab="edit" type="button">編集中</button>
          <button class="te-tab" data-tab="list" type="button">変更一覧 (<span id="te-list-count">0</span>)</button>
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
        renderSheet();
      });
    });

    document.body.appendChild(backdrop);
    bodyEl = backdrop.querySelector('#te-body');
  }

  function openEditor() {
    buildUI();
    lastPickedList = collectVisibleTargets();
    // Auto-jump directly to edit tab if there is exactly 1 primary text item
    if (lastPickedList.length === 1) {
      selectCandidate(lastPickedList[0]);
    } else {
      activeTab = 'pick';
      renderSheet();
    }
    backdrop.classList.remove('hidden');
  }

  function closeEditor() {
    if (backdrop) backdrop.classList.add('hidden');
  }

  function selectCandidate(cand, chosenPath) {
    const matchObj = chosenPath
      ? cand.matches.find(m => m.path === chosenPath)
      : (cand.matches[0] || null);
    activeTarget = {
      label: cand.label,
      screenName: cand.screenName,
      domEl: cand.domEl,
      rawText: cand.rawText,
      matches: cand.matches,
      path: matchObj ? matchObj.path : null,
      value: matchObj ? matchObj.value : cand.rawText
    };
    activeTab = 'edit';
    renderSheet();
  }

  function formatDiffText() {
    const lines = [];
    lines.push(`【N.O.A. テキスト修正リスト: ${currentEpId || 'unknown'}】`);
    const editArr = Object.values(edits);
    if (editArr.length > 0) {
      lines.push(`\n## JSON直接修正 (${editArr.length}件)`);
      editArr.forEach((e, i) => {
        lines.push(`${i + 1}. \`${e.path}\``);
        lines.push(`   - 前: ${JSON.stringify(e.before)}`);
        lines.push(`   - 後: ${JSON.stringify(e.after)}`);
      });
    }
    if (memos.length > 0) {
      lines.push(`\n## 自由メモ・確認依頼 (${memos.length}件)`);
      memos.forEach((m, i) => {
        lines.push(`${i + 1}. [${m.screen}] ${m.snippet}`);
        lines.push(`   - メモ: ${m.note}`);
      });
    }
    return lines.join('\n');
  }

  async function copyDiff() {
    const txt = formatDiffText();
    try {
      await navigator.clipboard.writeText(txt);
      showToast('変更差分をコピーしました！');
    } catch (_) {
      const ta = document.createElement('textarea');
      ta.value = txt;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      showToast('変更差分をコピーしました！');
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
    const entry = edits[path];
    if (!entry) return;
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
    if (!confirm(`${currentEpId} のローカル編集・メモをすべて破棄して元に戻しますか？`)) return;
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
    memos = [];
    saveStored();
    renderSheet();
    showToast('この話の編集をリセットしました');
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
            会話や写真解析、推理モードが開いている状態で ✏️ を押してください。
          </div>
          <div class="te-row-actions">
            <button class="te-btn te-btn-ghost" id="te-add-memo-free" type="button">自由メモだけ残す</button>
          </div>
        `;
        bodyEl.querySelector('#te-add-memo-free').addEventListener('click', () => {
          activeTarget = { label: '自由メモ', screenName: currentEpId || '', domEl: null, rawText: '', matches: [], path: null, value: '' };
          activeTab = 'edit';
          renderSheet();
        });
        return;
      }
      bodyEl.innerHTML = `
        <p class="te-hint">直したいテキストをタップしてください：</p>
        <div class="te-pick-list">
          ${lastPickedList.map((c, idx) => {
            const matched = c.matches.length > 0;
            const preview = c.rawText.replace(/\n/g, ' ').slice(0, 72);
            return `
              <button class="te-pick-item" data-idx="${idx}" type="button">
                <div class="te-pick-meta">
                  <span class="te-pick-label">${escapeHtml(c.label)}</span>
                  <span class="te-pill ${matched ? 'ok' : 'memo'}">${matched ? `JSON一致 (${c.matches.length})` : 'メモ対応'}</span>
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
        btn.addEventListener('click', () => selectCandidate(lastPickedList[Number(btn.dataset.idx)]));
      });
      bodyEl.querySelector('#te-refresh-pick').addEventListener('click', () => {
        lastPickedList = collectVisibleTargets();
        renderSheet();
      });
      bodyEl.querySelector('#te-add-memo-free').addEventListener('click', () => {
        activeTarget = { label: '自由メモ', screenName: currentEpId || '', domEl: null, rawText: '', matches: [], path: null, value: '' };
        activeTab = 'edit';
        renderSheet();
      });
      return;
    }

    if (activeTab === 'edit') {
      if (!activeTarget) {
        bodyEl.innerHTML = `<div class="te-empty">まず「画面から選ぶ」で対象テキストを選んでください。</div>`;
        return;
      }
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
          : `<div class="te-path-chip warn">JSON箇所を自動特定できませんでした（修正メモとして保存できます）</div>`;

      bodyEl.innerHTML = `
        <div class="te-edit-meta">
          <span class="te-pick-label">${escapeHtml(activeTarget.screenName)} / ${escapeHtml(activeTarget.label)}</span>
        </div>
        ${multiMatchHtml}
        <label class="te-field-label">${hasMatch ? '修正後のテキスト（改行もそのまま反映）' : '修正案・気になる点のメモ'}</label>
        <textarea class="te-textarea" id="te-textarea" rows="5">${escapeHtml(activeTarget.value)}</textarea>
        <div class="te-row-actions">
          <button class="te-btn te-btn-primary" id="te-save" type="button">${hasMatch ? '保存して画面に反映' : 'メモを保存'}</button>
          ${hasMatch && edits[activeTarget.path] ? `<button class="te-btn te-btn-danger" id="te-revert-cur" type="button">元に戻す</button>` : ''}
        </div>
      `;

      const sel = bodyEl.querySelector('#te-path-select');
      const ta = bodyEl.querySelector('#te-textarea');
      if (sel) {
        sel.addEventListener('change', () => {
          const found = activeTarget.matches.find(m => m.path === sel.value);
          if (found) {
            activeTarget.path = found.path;
            activeTarget.value = found.value;
            ta.value = found.value;
          }
        });
      }

      const revBtn = bodyEl.querySelector('#te-revert-cur');
      if (revBtn) {
        revBtn.addEventListener('click', () => {
          const origVal = origEp ? getByPath(origEp, activeTarget.path) : null;
          revertOne(activeTarget.path);
          if (activeTarget.domEl && typeof origVal === 'string') {
            activeTarget.domEl.textContent = origVal;
          }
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
          saveStored();
          showToast('反映＆保存しました！');
          closeEditor();
        } else {
          const note = nextVal.trim();
          if (!note) {
            showToast('メモを入力してください');
            return;
          }
          memos.push({
            id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            screen: `${activeTarget.screenName} / ${activeTarget.label}`,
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
      ...memos.map(m => `
        <div class="te-diff-card memo">
          <div class="te-diff-head">
            <span>[メモ] ${escapeHtml(m.screen)}</span>
            <button class="te-mini-btn" data-del-memo="${escapeHtml(m.id)}" type="button">削除</button>
          </div>
          ${m.snippet ? `<div class="te-diff-before">${escapeHtml(m.snippet)}</div>` : ''}
          <div class="te-diff-after">${escapeHtml(m.note)}</div>
        </div>
      `)
    ].join('');

    bodyEl.innerHTML = `
      <div class="te-list-actions">
        <button class="te-btn te-btn-primary" id="te-copy-diff" type="button" ${countChanges() === 0 ? 'disabled' : ''}>変更だけコピー</button>
        <button class="te-btn te-btn-ghost" id="te-export-json" type="button">${escapeHtml(currentEpId)}.json 保存</button>
      </div>
      ${countChanges() > 0 ? itemsHtml : `<div class="te-empty">まだこの話の変更はありません。</div>`}
      ${countChanges() > 0 ? `<button class="te-btn te-btn-danger" id="te-reset-all" type="button" style="width:100%;margin-top:8px;">この話の編集を全リセット</button>` : ''}
    `;

    bodyEl.querySelector('#te-copy-diff').addEventListener('click', copyDiff);
    bodyEl.querySelector('#te-export-json').addEventListener('click', downloadJson);
    const resetBtn = bodyEl.querySelector('#te-reset-all');
    if (resetBtn) resetBtn.addEventListener('click', resetAll);
    bodyEl.querySelectorAll('[data-revert]').forEach(btn => {
      btn.addEventListener('click', () => revertOne(btn.dataset.revert));
    });
    bodyEl.querySelectorAll('[data-del-memo]').forEach(btn => {
      btn.addEventListener('click', () => {
        memos = memos.filter(m => m.id !== btn.dataset.delMemo);
        saveStored();
        renderSheet();
      });
    });
  }

  function setEnabled(next) {
    enabled = Boolean(next);
    try { localStorage.setItem(ENABLE_KEY, enabled ? '1' : '0'); } catch (_) {}
    buildUI();
    fab.classList.toggle('hidden', !enabled);
    updateFabBadge();
    if (!enabled) closeEditor();
    showToast(enabled ? '✏️ テキスト編集モード ON' : 'テキスト編集モード OFF');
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

    // Desktop shortcut: press E to edit visible text when edit mode is ON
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
