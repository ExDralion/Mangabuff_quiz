// injected.js - intercept fetch/XHR in page context
(function () {
  function emitLog(msg, data) {
    window.dispatchEvent(
      new CustomEvent('__quizLog__', {
        detail: {
          level: 'INJECT',
          msg,
          data: data ?? null,
        },
      })
    );
  }

  function emitAnswer(payload) {
    window.dispatchEvent(
      new CustomEvent('__quizAnswer__', {
        detail: payload,
      })
    );
  }

  function extractQuestion(data) {
    if (!data || typeof data !== 'object') return null;
    const q = data.question;
    if (!q || typeof q !== 'object') return null;
    if (!q.question || !q.correct_text) return null;
    return {
      question: q.question,
      correct: q.correct_text,
      answers: Array.isArray(q.answers) ? q.answers : [],
      id: q.id ?? null,
    };
  }

  function handleQuizData(data, source) {
    emitLog(`Разбираем ответ от ${source}`, data);
    const payload = extractQuestion(data);
    if (!payload) {
      emitLog('Ответ не похож на quiz payload');
      return;
    }
    emitAnswer({ ...payload, source });
  }

  const originalFetch = window.fetch;
  window.fetch = async function (...args) {
    const url = typeof args[0] === 'string' ? args[0] : args[0]?.url || '?';
    emitLog(`fetch -> ${url}`);

    const response = await originalFetch.apply(this, args);
    try {
      const clone = response.clone();
      const contentType = clone.headers.get('content-type') || '';
      emitLog(`fetch <- ${url} [${response.status}] content-type: ${contentType}`);

      if (contentType.includes('application/json') || contentType.includes('text/json')) {
        clone
          .json()
          .then((data) => handleQuizData(data, `fetch:${url}`))
          .catch((error) => emitLog(`Ошибка парсинга JSON от fetch: ${error.message}`));
      } else if (url.includes('quiz') || url.includes('answer') || url.includes('question')) {
        clone
          .text()
          .then((text) => {
            try {
              handleQuizData(JSON.parse(text), `fetch(text):${url}`);
            } catch (error) {
              emitLog(`Не JSON от ${url}: ${text.slice(0, 100)}`, error.message);
            }
          })
          .catch(() => {});
      }
    } catch (error) {
      emitLog(`Ошибка обработки fetch ответа: ${error.message}`);
    }

    return response;
  };

  const originalOpen = XMLHttpRequest.prototype.open;
  const originalSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__quizUrl__ = url;
    this.__quizMethod__ = method;
    return originalOpen.apply(this, [method, url, ...rest]);
  };

  XMLHttpRequest.prototype.send = function (...args) {
    this.addEventListener('load', function () {
      const url = this.__quizUrl__ || '?';
      const contentType = this.getResponseHeader('content-type') || '';
      emitLog(`XHR <- ${this.__quizMethod__} ${url} [${this.status}] ct: ${contentType}`);
      try {
        const text = this.responseText;
        if (text && (contentType.includes('json') || url.includes('quiz') || url.includes('answer'))) {
          try {
            handleQuizData(JSON.parse(text), `XHR:${url}`);
          } catch (error) {
            emitLog(`XHR не JSON от ${url}: ${text.slice(0, 100)}`, error.message);
          }
        }
      } catch (error) {
        emitLog(`Ошибка обработки XHR: ${error.message}`);
      }
    });
    return originalSend.apply(this, args);
  };

  emitLog('Перехватчики fetch и XHR установлены');
})();
