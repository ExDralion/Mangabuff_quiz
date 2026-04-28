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
    }
  });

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
      injectScript();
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

  function tryAutoAnswer() {
    if (isPaused()) {
      log('DBG', 'Бот на паузе, пропускаем');
      return;
    }

    const qEl = findQuestionEl();
    if (!qEl) return;

    const qText = qEl.textContent.trim();
    const qNorm = norm(qText);
    if (qNorm === lastQ) return;

    const matched = findQuestionMatch(qText);
    const correct = matched?.value?.correct || null;
    const matchedKey = matched?.key || null;

    if (!correct) {
      log('WARN', `Нет в базе: "${qText.slice(0, 70)}" (база: ${Object.keys(state.db).length})`);
      return;
    }

    log('OK', `Найден ответ: "${correct}"`, { q: qText.slice(0, 60), key: matchedKey, mode: matched.mode });

    const answers = findAnswerEls();
    if (!answers.length) {
      log('ERR', 'Кнопки ответов не найдены на странице');
      return;
    }

    const answerMatch = findAnswerMatch(correct, answers);
    if (!answerMatch) {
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

    log('OK', `Клик через ${wait}ms -> "${text}"`, { mode: answerMatch.mode });
    setTimeout(() => {
      answerMatch.element.click();
      lastClick = Date.now();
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
  const observer = new MutationObserver(() => {
    clearTimeout(debounce);
    debounce = setTimeout(tryAutoAnswer, 400);
  });

  async function start() {
    if (!document.body) {
      setTimeout(start, 50);
      return;
    }

    await loadState();
    injectScript();
    observer.observe(document.body, { childList: true, subtree: true });
    log('INFO', `Запущен | ${location.href} | база: ${Object.keys(state.db).length} вопр.`);
    setTimeout(tryAutoAnswer, 1500);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();
