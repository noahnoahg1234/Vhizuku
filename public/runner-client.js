// Runs code in a sandboxed frame. Shared by the desktop and HyperCode.
const LANGUAGES = { javascript: 'JavaScript', typescript: 'TypeScript', python: 'Python', lua: 'Lua', html: 'HTML' };

/** Makes a runner. run() resolves with {ok} when the code ends; onOut receives its output. */
function createRunner(onOut) {
  const frame = Object.assign(document.createElement('iframe'), { src: '/runner', title: 'Program window' });
  frame.setAttribute('sandbox', 'allow-scripts allow-modals');
  let finish = null;
  let ready;
  const loaded = new Promise((r) => { ready = r; });
  const listen = ({ source, data }) => {
    if (source !== frame.contentWindow) return;
    if (data.type === 'ready') ready();
    if (data.type === 'out') onOut(data.text);
    if (data.type === 'error') onOut(data.text + '\n');
    if (data.type === 'done' || data.type === 'error') { finish?.({ ok: data.type === 'done' }); finish = null; }
  };
  addEventListener('message', listen);
  return {
    frame,
    async run(lang, code, input = '') {
      await loaded;
      if (lang === 'typescript') {
        const res = await fetch('/v1/strip-types', {
          method: 'POST', headers: { authorization: 'Bearer ' + localStorage.getItem('hizuku-key') }, body: JSON.stringify({ code }),
        });
        const body = await res.json();
        if (!res.ok) { onOut(body.error + '\n'); return { ok: false }; }
        ({ code } = body);
        lang = 'javascript';
      }
      finish?.({ ok: false });
      return new Promise((r) => { finish = r; frame.contentWindow.postMessage({ lang, code, input }, '*'); });
    },
    stop: () => frame.contentWindow.postMessage({ lang: 'stop', code: '' }, '*'),
    close: () => { removeEventListener('message', listen); frame.remove(); },
  };
}
