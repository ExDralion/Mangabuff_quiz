// content.js
(function () {
  'use strict';

  const STORAGE_KEY = 'mangabuff_quiz_db';
  const LOG_KEY = 'mangabuff_quiz_log';
  const COOLDOWN_KEY = 'mangabuff_quiz_cooldown';
  const PAUSED_KEY = 'mangabuff_quiz_paused';
  const COOLDOWN_DEFAULT = 3500;
  const MAX_LOGS = 600;

  const state = {
    db: {},
    logs: [],
    cooldown: COOLDOWN_DEFAULT,
    paused: false,
    panelStatus: 'Загрузка',
    panelDetail: '',
    lastAnswer: '',
  };

  function storageGet(keys) {
    return new Promise((resolve) => {
      chrome.storage.local.get(keys, (result) => resolve(result || {}));
    });
  }

  function storageSet(value) {
    return new Promise((resolve) => {
      chrome.storage.local.set(value, () => resolve());
    });
  }

  function norm(s) {
    return (s || '').trim().toLowerCase().replace(/\s+/g, ' ');
  }

  function canonical(s) {
    return norm(s).replace(/[.,!?;:()"'\-–—«»/\\[\]{}]+/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function getCooldown() {
    return Number.isFinite(state.cooldown) ? state.cooldown : COOLDOWN_DEFAULT;
  }

  function isPaused() {
    return !!state.paused;
  }

  function appendLog(level, msg, data) {
    const colors = {
      INFO: '#2196F3',
      OK: '#4CAF50',
      WARN: '#FF9800',
      ERR: '#f44336',
      DBG: '#9C27B0',
      INJECT: '#00BCD4',
    };
    const style = `color:${colors[level] || '#aaa'};font-weight:bold`;
    if (data !== undefined) {
      console.log(`%c[QH][${level}] ${msg}`, style, data);
    } else {
      console.log(`%c[QH][${level}] ${msg}`, style);
    }

    state.logs.push({
      t: new Date().toISOString(),
      level,
      msg,
      data: data ?? null,
    });
    if (state.logs.length > MAX_LOGS) {
      state.logs.splice(0, state.logs.length - MAX_LOGS);
    }
    storageSet({ [LOG_KEY]: state.logs }).catch(() => {});
  }

  function log(level, msg, data) {
    appendLog(level, msg, data);
    updatePanel();
  }

  function saveDB() {
    return storageSet({ [STORAGE_KEY]: state.db });
  }

  async function loadState() {
    const stored = await storageGet({
      [STORAGE_KEY]: {},
      [LOG_KEY]: [],
      [COOLDOWN_KEY]: COOLDOWN_DEFAULT,
      [PAUSED_KEY]: false,
    });
    state.db = stored[STORAGE_KEY] && typeof stored[STORAGE_KEY] === 'object' ? stored[STORAGE_KEY] : {};
    state.logs = Array.isArray(stored[LOG_KEY]) ? stored[LOG_KEY] : [];
    state.cooldown = Number.isFinite(stored[COOLDOWN_KEY]) ? stored[COOLDOWN_KEY] : COOLDOWN_DEFAULT;
    state.paused = !!stored[PAUSED_KEY];
  }

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    if (changes[STORAGE_KEY]) {
      state.db = changes[STORAGE_KEY].newValue || {};
    }
    if (changes[LOG_KEY]) {
      state.logs = Array.isArray(changes[LOG_KEY].newValue) ? changes[LOG_KEY].newValue : [];
    }
    if (changes[COOLDOWN_KEY]) {
      const next = changes[COOLDOWN_KEY].newValue;
      state.cooldown = Number.isFinite(next) ? next : COOLDOWN_DEFAULT;
    }
    if (changes[PAUSED_KEY]) {
      state.paused = !!changes[PAUSED_KEY].newValue;
      updatePanel();
    }
  });

  function injectPanel() {
    if (document.getElementById('qh-panel')) return;

    const style = document.createElement('style');
    style.id = 'qh-panel-style';
    style.textContent = `
      #qh-panel {
        position:fixed; right:18px; bottom:18px; width:290px; z-index:99999;
        background:#0f0f1a; border:1px solid #2a2a4a; border-radius:14px;
        box-shadow:0 10px 34px rgba(0,0,0,.35); color:#e8e7ff;
        font-family:'Segoe UI',system-ui,sans-serif; overflow:hidden;
      }
      #qh-panel.qh-min .qh-body{display:none}
      .qh-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 12px;background:#151528}
      .qh-title{font-weight:900;color:#c084fc;font-size:13px}
      .qh-actions{display:flex;gap:6px;align-items:center}
      .qh-icon-btn{border:1px solid #34345f;background:#1a1a2e;color:#c4b5fd;border-radius:8px;padding:4px 7px;font-size:11px;font-weight:800;cursor:pointer}
      .qh-body{padding:11px 12px 12px}
      .qh-status{display:inline-flex;align-items:center;gap:7px;border-radius:99px;padding:5px 9px;background:#1e1e3a;color:#a5b4fc;font-size:11px;font-weight:800;margin-bottom:8px}
      .qh-status.ok{background:#12351f;color:#4ade80}.qh-status.warn{background:#3b2508;color:#fbbf24}.qh-status.err{background:#3b1212;color:#f87171}
      .qh-dot{width:7px;height:7px;border-radius:50%;background:currentColor}
      .qh-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-bottom:8px}
      .qh-stat{background:#18182c;border:1px solid #2a2a4a;border-radius:8px;padding:7px 5px;text-align:center}
      .qh-stat .v{font-size:14px;font-weight:900;color:#fff}.qh-stat .l{font-size:9px;color:#7777a8;text-transform:uppercase;margin-top:2px}
      .qh-line{font-size:11px;color:#b9b6e8;line-height:1.35;margin-top:6px;word-break:break-word}
      .qh-muted{color:#7777a8}
      @media (max-width:640px){#qh-panel{left:10px;right:10px;bottom:10px;width:auto}}
    `;
    document.head.appendChild(style);

    const panel = document.createElement('div');
    panel.id = 'qh-panel';
    panel.innerHTML = `
      <div class="qh-head">
        <div>
          <div class="qh-title">Quiz Helper</div>
          <div class="qh-muted" style="font-size:10px">MangaBuff</div>
        </div>
        <div class="qh-actions">
          <button class="qh-icon-btn" id="qh-pause">Пауза</button>
          <button class="qh-icon-btn" id="qh-min">_</button>
        </div>
      </div>
      <div class="qh-body">
        <div class="qh-status" id="qh-status"><span class="qh-dot"></span><span id="qh-status-text">Загрузка</span></div>
        <div class="qh-grid">
          <div class="qh-stat"><div class="v" id="qh-db">0</div><div class="l">База</div></div>
          <div class="qh-stat"><div class="v" id="qh-cd">0</div><div class="l">КД</div></div>
          <div class="qh-stat"><div class="v" id="qh-log">0</div><div class="l">Логи</div></div>
        </div>
        <div class="qh-line"><span class="qh-muted">Вопрос:</span> <span id="qh-question">-</span></div>
        <div class="qh-line"><span class="qh-muted">Ответ:</span> <span id="qh-answer">-</span></div>
        <div class="qh-line"><span class="qh-muted">Деталь:</span> <span id="qh-detail">-</span></div>
      </div>
    `;
    document.body.appendChild(panel);

    document.getElementById('qh-pause')?.addEventListener('click', () => {
      storageSet({ [PAUSED_KEY]: !state.paused }).catch(() => {});
    });
    document.getElementById('qh-min')?.addEventListener('click', () => {
      panel.classList.toggle('qh-min');
    });

    updatePanel();
  }

  function setPanel(status, detail = '', answer = state.lastAnswer) {
    state.panelStatus = status;
    state.panelDetail = detail;
    state.lastAnswer = answer || '';
    updatePanel();
  }

  function updatePanel() {
    const panel = document.getElementById('qh-panel');
    if (!panel) return;

    const qText = document.querySelector('.quiz__question')?.textContent.trim() || '-';
    const statusEl = document.getElementById('qh-status');
    const statusText = document.getElementById('qh-status-text');
    const isErr = /ошибка|не найден|нет|пропускаем/i.test(state.panelStatus);
    const isWarn = state.paused || /ждем|пауза|ожид/i.test(state.panelStatus);
    if (statusEl) statusEl.className = `qh-status ${isErr ? 'err' : isWarn ? 'warn' : 'ok'}`;
    if (statusText) statusText.textContent = state.paused ? 'Пауза' : state.panelStatus;

    const pauseBtn = document.getElementById('qh-pause');
    if (pauseBtn) pauseBtn.textContent = state.paused ? 'Старт' : 'Пауза';
    const dbEl = document.getElementById('qh-db');
    if (dbEl) dbEl.textContent = String(Object.keys(state.db).length);
    const cdEl = document.getElementById('qh-cd');
    if (cdEl) cdEl.textContent = `${Math.round(getCooldown() / 1000)}с`;
    const logEl = document.getElementById('qh-log');
    if (logEl) logEl.textContent = String(state.logs.length);
    const qEl = document.getElementById('qh-question');
    if (qEl) qEl.textContent = qText.length > 120 ? `${qText.slice(0, 117)}...` : qText;
    const aEl = document.getElementById('qh-answer');
    if (aEl) aEl.textContent = state.lastAnswer || '-';
    const dEl = document.getElementById('qh-detail');
    if (dEl) dEl.textContent = state.panelDetail || '-';
  }

  let injected = false;
  function injectScript() {
    if (injected) return;
    injected = true;
    const s = document.createElement('script');
    s.src = chrome.runtime.getURL('injected.js');
    s.onload = () => {
      log('OK', 'injected.js загружен');
      s.remove();
    };
    s.onerror = () => {
      log('ERR', 'injected.js не загружен');
      injected = false;
    };
    (document.head || document.documentElement).appendChild(s);
  }

  let lastUrl = location.href;
  function checkNav() {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      injected = false;
      cancelPendingClick('навигация');
      lastQ = null;
      injectScript();
      updatePanel();
      log('INFO', 'SPA-навигация: ' + location.href);
    }
  }

  window.addEventListener('popstate', checkNav);
  const pushState = history.pushState.bind(history);
  history.pushState = function (...args) {
    pushState(...args);
    checkNav();
  };

  function findQuestionEl() {
    const exact = document.querySelector('.quiz__question');
    if (exact) {
      const text = exact.textContent.trim();
      log('DBG', `Вопрос [quiz__question]: "${text.slice(0, 80)}"`);
      return exact;
    }

    const all = document.querySelectorAll('p,h1,h2,h3,h4,span,div');
    const candidates = [];
    for (const el of all) {
      if (typeof el.className === 'string' && el.className.includes('answer')) continue;
      if (typeof el.className === 'string' && el.className.includes('comment')) continue;
      const direct = [...el.childNodes]
        .filter((node) => node.nodeType === Node.TEXT_NODE)
        .map((node) => node.textContent.trim())
        .join(' ')
        .trim();
      if (direct.length > 10 && direct.length < 300 && direct.includes('?')) {
        candidates.push({ el, text: direct });
      }
    }

    if (candidates.length > 0) {
      candidates.sort((a, b) => a.text.length - b.text.length);
      log('DBG', `Вопрос [fallback]: "${candidates[0].text.slice(0, 80)}"`, {
        class: candidates[0].el.className,
      });
      return candidates[0].el;
    }

    log('WARN', 'Вопрос не найден');
    return null;
  }

  function findAnswerEls() {
    const wrapper = document.querySelector('.quiz__answers');
    if (wrapper) {
      const children = [...wrapper.children].filter((el) => {
        const text = el.textContent.trim();
        return text.length > 0 && text.length < 200;
      });
      if (children.length >= 2) {
        log(
          'DBG',
          `Ответы [quiz__answers children]: ${children.length} шт`,
          children.map((el) => el.textContent.trim())
        );
        return children;
      }
    }

    const fallbackSel = '[class*="answer-item"],[class*="option"],[class*="variant"],[class*="choice"]';
    const fallback = [...document.querySelectorAll(fallbackSel)].filter((el) => {
      const text = el.textContent.trim();
      return text.length > 0 && text.length < 200;
    });
    if (fallback.length >= 2) {
      log(
        'DBG',
        `Ответы [fallback selector]: ${fallback.length} шт`,
        fallback.map((el) => el.textContent.trim())
      );
      return fallback;
    }

    log('WARN', 'Ответы не найдены');
    return [];
  }

  function findQuestionMatch(questionText) {
    const qNorm = norm(questionText);
    const qCanon = canonical(questionText);
    const keys = Object.keys(state.db);

    const exactMatches = keys.filter((key) => norm(key) === qNorm);
    if (exactMatches.length === 1) {
      return { key: exactMatches[0], value: state.db[exactMatches[0]], mode: 'exact' };
    }
    if (exactMatches.length > 1) {
      log('WARN', 'Найдено несколько точных совпадений вопроса, пропускаем', exactMatches);
      return null;
    }

    const canonicalMatches = keys.filter((key) => canonical(key) === qCanon);
    if (canonicalMatches.length === 1) {
      return { key: canonicalMatches[0], value: state.db[canonicalMatches[0]], mode: 'canonical' };
    }
    if (canonicalMatches.length > 1) {
      log('WARN', 'Найдено несколько канонических совпадений вопроса, пропускаем', canonicalMatches);
      return null;
    }

    return null;
  }

  function findAnswerMatch(correct, answers) {
    const correctNorm = norm(correct);
    const correctCanon = canonical(correct);

    const exactMatches = answers.filter((el) => norm(el.textContent.trim()) === correctNorm);
    if (exactMatches.length === 1) {
      return { element: exactMatches[0], mode: 'exact' };
    }
    if (exactMatches.length > 1) {
      log('WARN', 'Найдено несколько точных совпадений ответа, пропускаем', exactMatches.map((el) => el.textContent.trim()));
      return null;
    }

    const canonicalMatches = answers.filter((el) => canonical(el.textContent.trim()) === correctCanon);
    if (canonicalMatches.length === 1) {
      return { element: canonicalMatches[0], mode: 'canonical' };
    }
    if (canonicalMatches.length > 1) {
      log('WARN', 'Найдено несколько канонических совпадений ответа, пропускаем', canonicalMatches.map((el) => el.textContent.trim()));
      return null;
    }

    return null;
  }

  let lastQ = null;
  let lastClick = 0;
  let pendingClickTimer = null;
  let pendingQuestionNorm = null;

  function cancelPendingClick(reason) {
    if (!pendingClickTimer) return;
    clearTimeout(pendingClickTimer);
    pendingClickTimer = null;
    pendingQuestionNorm = null;
    log('DBG', `Отменен ожидающий клик: ${reason}`);
  }

  function tryAutoAnswer() {
    if (isPaused()) {
      cancelPendingClick('пауза');
      setPanel('Пауза', 'Автоклик остановлен');
      log('DBG', 'Бот на паузе, пропускаем');
      return;
    }

    const qEl = findQuestionEl();
    if (!qEl) {
      setPanel('Вопрос не найден', 'DOM вопроса не найден');
      return;
    }

    const qText = qEl.textContent.trim();
    const qNorm = norm(qText);
    if (pendingClickTimer && pendingQuestionNorm !== qNorm) {
      cancelPendingClick('вопрос изменился');
    }
    if (qNorm === lastQ) return;

    const matched = findQuestionMatch(qText);
    const correct = matched?.value?.correct || null;
    const matchedKey = matched?.key || null;

    if (!correct) {
      setPanel('Нет в базе', qText.slice(0, 80));
      log('WARN', `Нет в базе: "${qText.slice(0, 70)}" (база: ${Object.keys(state.db).length})`);
      return;
    }

    setPanel('Ответ найден', `mode: ${matched.mode}`, correct);
    log('OK', `Найден ответ: "${correct}"`, { q: qText.slice(0, 60), key: matchedKey, mode: matched.mode });

    const answers = findAnswerEls();
    if (!answers.length) {
      setPanel('Ответы не найдены', 'Нет кнопок вариантов');
      log('ERR', 'Кнопки ответов не найдены на странице');
      return;
    }

    const answerMatch = findAnswerMatch(correct, answers);
    if (!answerMatch) {
      setPanel('Кнопка не найдена', correct, correct);
      log('ERR', `Кнопка "${correct}" не найдена точно`, {
        available: answers.map((el) => el.textContent.trim()),
      });
      return;
    }

    const text = answerMatch.element.textContent.trim();
    lastQ = qNorm;
    answerMatch.element.style.cssText += 'outline:3px solid #4CAF50!important;background:rgba(76,175,80,0.15)!important;';

    const cd = getCooldown();
    const elapsed = Date.now() - lastClick;
    const wait = Math.max(cd, cd - elapsed + 100) + Math.floor(Math.random() * 500);

    cancelPendingClick('новый ответ найден');
    pendingQuestionNorm = qNorm;
    setPanel('Ждем клик', `${Math.round(wait)}ms`, text);
    log('OK', `Клик через ${wait}ms -> "${text}"`, { mode: answerMatch.mode });
    pendingClickTimer = setTimeout(() => {
      pendingClickTimer = null;
      const currentQuestion = findQuestionEl()?.textContent.trim() || '';
      if (isPaused() || norm(currentQuestion) !== qNorm || !answerMatch.element.isConnected) {
        pendingQuestionNorm = null;
        setPanel('Клик отменен', 'Вопрос сменился или бот на паузе', text);
        log('WARN', `Устаревший клик отменен: "${text}"`);
        return;
      }
      answerMatch.element.click();
      lastClick = Date.now();
      pendingQuestionNorm = null;
      setPanel('Кликнуто', text, text);
      log('OK', `Кликнуто: "${text}"`);
    }, wait);
  }

  async function handleQuizAnswer(detail) {
    if (!detail || !detail.question || !detail.correct) {
      log('WARN', 'Получено неполное событие ответа', detail);
      return;
    }

    const isNew = !state.db[detail.question];
    state.db[detail.question] = {
      correct: detail.correct,
      answers: Array.isArray(detail.answers) ? detail.answers : [],
      id: detail.id ?? null,
    };
    await saveDB();

    setPanel('Ответ сохранен', detail.question.slice(0, 80), detail.correct);
    log('OK', `Перехвачен: "${detail.question.slice(0, 60)}" -> "${detail.correct}"`, {
      isNew,
      source: detail.source || null,
    });
    setTimeout(tryAutoAnswer, 200);
  }

  window.addEventListener('__quizLog__', (e) => {
    const detail = e.detail || {};
    appendLog(detail.level || 'INJECT', detail.msg || 'log', detail.data);
  });

  window.addEventListener('__quizAnswer__', (e) => {
    handleQuizAnswer(e.detail).catch((error) => {
      log('ERR', 'Ошибка сохранения ответа', String(error));
    });
  });

  let debounce = null;
  const observer = new MutationObserver((mutations) => {
    if (mutations.every((mutation) => mutation.target?.closest?.('#qh-panel'))) return;
    clearTimeout(debounce);
    debounce = setTimeout(tryAutoAnswer, 400);
  });

  async function start() {
    if (!document.body) {
      setTimeout(start, 50);
      return;
    }

    await loadState();
    injectPanel();
    injectScript();
    observer.observe(document.body, { childList: true, subtree: true });
    setPanel('Запущен', `${Object.keys(state.db).length} вопросов в базе`);
    log('INFO', `Запущен | ${location.href} | база: ${Object.keys(state.db).length} вопр.`);
    setTimeout(tryAutoAnswer, 1500);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();
