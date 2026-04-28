function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

function download(text, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name;
  a.click();
}

const STORAGE_KEY = 'mangabuff_quiz_db';
const LOG_KEY = 'mangabuff_quiz_log';
const COOLDOWN_KEY = 'mangabuff_quiz_cooldown';
const PAUSED_KEY = 'mangabuff_quiz_paused';
const COOLDOWN_DEFAULT = 3500;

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

function storageRemove(keys) {
  return new Promise((resolve) => {
    chrome.storage.local.remove(keys, () => resolve());
  });
}

let toastTimer = null;
function toast(msg, type) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = 'show' + (type === 'ok' ? ' tok' : type === 'warn' ? ' twrn' : type === 'err' ? ' terr' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.className = '';
  }, 2500);
}

let quizTabId = null;
let running = false;
let dbCache = {};
let logCache = [];

async function findQuizTab() {
  return new Promise((resolve) => {
    chrome.tabs.query({ url: ['https://mangabuff.ru/quiz*'] }, (tabs) => {
      quizTabId = tabs && tabs.length > 0 ? tabs[0].id : null;
      resolve(quizTabId);
    });
  });
}

function runInTab(fn, args, cb) {
  function exec(tabId) {
    chrome.scripting.executeScript(
      { target: { tabId }, func: fn, args: args || [] },
      (res) => {
        if (chrome.runtime.lastError) {
          quizTabId = null;
          updateTabStatus(false);
          if (cb) cb(null);
          return;
        }
        if (cb) cb(res && res[0] ? res[0].result : null);
      }
    );
  }

  if (quizTabId) {
    exec(quizTabId);
    return;
  }
  findQuizTab().then((id) => {
    if (id) exec(id);
    else if (cb) cb(null);
  });
}

function updateTabStatus(hasTab) {
  const pill = document.getElementById('statusPill');
  const text = document.getElementById('statusText');
  const warn = document.getElementById('noTabWarn');
  const start = document.getElementById('btnStart');
  const stop = document.getElementById('btnStop');

  if (!hasTab) {
    pill.className = 'pill no-tab';
    text.textContent = 'НЕТ ВКЛАДКИ';
    warn.classList.add('show');
    start.disabled = true;
    stop.disabled = true;
    start.classList.remove('active');
    return;
  }

  warn.classList.remove('show');
  syncRunState();
}

async function syncRunState() {
  const stored = await storageGet({ [PAUSED_KEY]: false });
  running = !stored[PAUSED_KEY];
  const pill = document.getElementById('statusPill');
  const text = document.getElementById('statusText');
  const start = document.getElementById('btnStart');
  const stop = document.getElementById('btnStop');

  if (running) {
    pill.className = 'pill running';
    text.textContent = 'АКТИВЕН';
    start.disabled = true;
    start.classList.add('active');
    stop.disabled = false;
  } else {
    pill.className = 'pill stopped';
    text.textContent = 'СТОП';
    start.disabled = false;
    start.classList.remove('active');
    stop.disabled = true;
  }
}

function renderLogs() {
  const filter = document.getElementById('lvFilter').value;
  const filtered = filter ? logCache.filter((entry) => entry.level === filter) : logCache;
  const okCount = logCache.filter((entry) => entry.level === 'OK').length;

  document.getElementById('scLog').textContent = logCache.length || '0';
  document.getElementById('scAns').textContent = okCount || '0';
  document.getElementById('logMeta').textContent =
    filtered.length + ' записей' + (filter ? ' / всего ' + logCache.length : '');

  const box = document.getElementById('logBox');
  if (filtered.length === 0) {
    box.innerHTML =
      '<div class="empty"><span class="ei">▋</span>' +
      (logCache.length === 0 ? 'Логов нет.' : 'Ничего не найдено по фильтру.') +
      '</div>';
    return;
  }

  box.innerHTML = filtered
    .slice(-400)
    .reverse()
    .map((entry) => {
      const ts = (entry.t || entry.time || '').slice(11, 19);
      const data =
        entry.data !== null && entry.data !== undefined
          ? '<div class="ldata">' + esc(typeof entry.data === 'string' ? entry.data : JSON.stringify(entry.data, null, 1)) + '</div>'
          : '';
      return (
        '<div class="le"><div class="le-row">' +
        '<span class="ts">' +
        esc(ts) +
        '</span>' +
        '<span class="lv lv-' +
        esc(entry.level) +
        '">' +
        esc(entry.level) +
        '</span>' +
        '<span class="lmsg">' +
        esc(entry.msg) +
        '</span>' +
        '</div>' +
        data +
        '</div>'
      );
    })
    .join('');
}

function hi(str, q) {
  if (!q) return esc(str);
  return esc(str).replace(new RegExp('(' + q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'gi'), '<mark class="hi">$1</mark>');
}

function renderDB(db) {
  if (db !== undefined) dbCache = db || {};
  const keys = Object.keys(dbCache);
  document.getElementById('scDB').textContent = keys.length || '0';

  const q = document.getElementById('dbSearch').value.trim().toLowerCase();
  const filtered = keys.filter((key) => {
    return !q || key.toLowerCase().includes(q) || (dbCache[key].correct || '').toLowerCase().includes(q);
  });

  const list = document.getElementById('qList');
  if (keys.length === 0) {
    list.innerHTML =
      '<div class="empty"><span class="ei">▋</span>База пуста.<br>Поиграйте — вопросы добавятся автоматически.</div>';
    return;
  }
  if (filtered.length === 0) {
    list.innerHTML = '<div class="empty"><span class="ei">▋</span>Ничего не найдено по<br>«' + esc(q) + '»</div>';
    return;
  }
  list.innerHTML = filtered
    .map((key) => {
      return '<div class="qi"><div class="qq">' + hi(key, q) + '</div><div class="qa">' + hi(dbCache[key].correct || '', q) + '</div></div>';
    })
    .join('');
}

async function refreshAll() {
  const stored = await storageGet({
    [STORAGE_KEY]: {},
    [LOG_KEY]: [],
  });
  dbCache = stored[STORAGE_KEY] || {};
  logCache = Array.isArray(stored[LOG_KEY]) ? stored[LOG_KEY] : [];
  renderDB(dbCache);
  renderLogs();
}

document.getElementById('btnStart').addEventListener('click', async () => {
  await storageRemove(PAUSED_KEY);
  running = true;
  await syncRunState();
  toast('Бот запущен', 'ok');
  refreshAll();
});

document.getElementById('btnStop').addEventListener('click', async () => {
  await storageSet({ [PAUSED_KEY]: true });
  running = false;
  await syncRunState();
  toast('Бот остановлен', 'warn');
});

document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
    document.querySelectorAll('.panel').forEach((p) => p.classList.remove('active'));
    tab.classList.add('active');
    document.getElementById('p-' + tab.getAttribute('data-p')).classList.add('active');
  });
});

document.getElementById('lvFilter').addEventListener('change', renderLogs);
document.getElementById('btnRefresh').addEventListener('click', refreshAll);
document.getElementById('btnClearLog').addEventListener('click', async () => {
  await storageRemove(LOG_KEY);
  logCache = [];
  renderLogs();
  toast('Логи очищены', 'warn');
});

document.getElementById('btnLoadDB').addEventListener('click', refreshAll);
document.getElementById('dbSearch').addEventListener('input', () => renderDB());

document.getElementById('btnExportDB').addEventListener('click', async () => {
  download(JSON.stringify(dbCache || {}, null, 2), 'quiz_db_' + today() + '.json');
  toast('Экспортировано ' + Object.keys(dbCache || {}).length + ' вопросов', 'ok');
});

document.getElementById('btnExportLog').addEventListener('click', async () => {
  download(JSON.stringify(logCache || [], null, 2), 'quiz_log_' + today() + '.json');
  toast('Экспортировано ' + (logCache || []).length + ' записей', 'ok');
});

document.getElementById('importFile').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = async (ev) => {
    try {
      const imported = JSON.parse(ev.target.result);
      const nextDb = Object.assign({}, dbCache || {}, imported || {});
      await storageSet({ [STORAGE_KEY]: nextDb });
      dbCache = nextDb;
      renderDB(dbCache);
      toast('Импортировано ' + Object.keys(imported || {}).length + ' вопросов', 'ok');
    } catch (error) {
      toast('Ошибка файла: ' + error.message, 'err');
    }
  };
  reader.readAsText(file);
  e.target.value = '';
});

document.getElementById('btnClearDB').addEventListener('click', () => {
  document.getElementById('cbarDB').classList.add('show');
});
document.getElementById('cDBno').addEventListener('click', () => {
  document.getElementById('cbarDB').classList.remove('show');
});
document.getElementById('cDByes').addEventListener('click', async () => {
  document.getElementById('cbarDB').classList.remove('show');
  await storageRemove(STORAGE_KEY);
  dbCache = {};
  renderDB({});
  toast('База очищена', 'warn');
});

document.getElementById('btnClearAllLog').addEventListener('click', () => {
  document.getElementById('cbarLog').classList.add('show');
});
document.getElementById('cLogno').addEventListener('click', () => {
  document.getElementById('cbarLog').classList.remove('show');
});
document.getElementById('cLogyes').addEventListener('click', async () => {
  document.getElementById('cbarLog').classList.remove('show');
  await storageRemove(LOG_KEY);
  logCache = [];
  renderLogs();
  toast('Логи очищены', 'warn');
});

const cdSlider = document.getElementById('cdSlider');
const cdVal = document.getElementById('cdVal');

function updateSliderTrack() {
  const min = parseInt(cdSlider.min, 10);
  const max = parseInt(cdSlider.max, 10);
  const value = parseInt(cdSlider.value, 10);
  const pct = ((value - min) / (max - min) * 100).toFixed(1) + '%';
  cdSlider.style.setProperty('--pct', pct);
  cdVal.textContent = value;
}

cdSlider.addEventListener('input', updateSliderTrack);
cdSlider.addEventListener('change', async () => {
  const value = parseInt(cdSlider.value, 10);
  await storageSet({ [COOLDOWN_KEY]: value });
  toast('Задержка: ' + value + ' мс', 'ok');
});

document.getElementById('btnGoto').addEventListener('click', () => {
  chrome.tabs.create({ url: 'https://mangabuff.ru/quiz' }, () => {
    setTimeout(async () => {
      const id = await findQuizTab();
      updateTabStatus(!!id);
      if (id) refreshAll();
    }, 2000);
  });
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local') return;
  if (changes[STORAGE_KEY]) {
    dbCache = changes[STORAGE_KEY].newValue || {};
    renderDB(dbCache);
  }
  if (changes[LOG_KEY]) {
    logCache = Array.isArray(changes[LOG_KEY].newValue) ? changes[LOG_KEY].newValue : [];
    renderLogs();
  }
  if (changes[PAUSED_KEY]) {
    syncRunState();
  }
  if (changes[COOLDOWN_KEY]) {
    const value = Number.isFinite(changes[COOLDOWN_KEY].newValue) ? changes[COOLDOWN_KEY].newValue : COOLDOWN_DEFAULT;
    cdSlider.value = String(value);
    updateSliderTrack();
  }
});

(async function init() {
  const id = await findQuizTab();
  updateTabStatus(!!id);

  const stored = await storageGet({ [COOLDOWN_KEY]: COOLDOWN_DEFAULT });
  const cooldown = Number.isFinite(stored[COOLDOWN_KEY]) ? stored[COOLDOWN_KEY] : COOLDOWN_DEFAULT;
  cdSlider.value = String(cooldown);
  updateSliderTrack();

  await refreshAll();
})();
