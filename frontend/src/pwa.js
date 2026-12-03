// App instalable: registra el service worker y muestra "📲 Instalar app" cuando el navegador lo permite.
// En iPhone (no hay botón del sistema) explica cómo agregarla a la pantalla de inicio.
const HIDE_KEY = 'pp_app_no';
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) && !/crios|fxios/i.test(navigator.userAgent);

export function initPwa() {
  if ('serviceWorker' in navigator) {
    addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
  }
  if (standalone() || localStorage.getItem(HIDE_KEY)) return;

  let deferred = null;
  let btn = null;
  const showButton = () => {
    if (btn) return;
    const anchor = document.querySelector('.how-wrap') || document.getElementById('user-btn');
    if (!anchor) return;
    btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pwa-btn';
    btn.innerHTML = '<span aria-hidden="true">📲</span> <span class="pwa-txt">Instalar app</span>';
    btn.setAttribute('aria-label', 'Instalar Poke Pal en tu celular o computadora');
    anchor.before(btn);
    btn.addEventListener('click', async () => {
      if (deferred) {
        deferred.prompt();
        const { outcome } = await deferred.userChoice.catch(() => ({}));
        deferred = null;
        if (outcome === 'accepted') btn.remove();
        else localStorage.setItem(HIDE_KEY, '1'); // dijo que no: no se vuelve a ofrecer
        return;
      }
      iosHelp();
    });
  };
  addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e;
    showButton();
  });
  addEventListener('appinstalled', () => {
    btn?.remove();
    localStorage.setItem(HIDE_KEY, '1');
  });
  if (isIos()) showButton();
}

function iosHelp() {
  let box = document.getElementById('pwa-ios');
  if (!box) {
    box = document.createElement('div');
    box.id = 'pwa-ios';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', 'Instalar Poke Pal');
    box.innerHTML = `<p><strong>Instala Poke Pal en tu iPhone</strong></p>
      <ol><li>Toca <b>Compartir</b> <span aria-hidden="true">⬆️</span> abajo en Safari.</li><li>Elige <b>Agregar a inicio</b>.</li></ol>
      <button type="button">Entendido</button>`;
    box.querySelector('button').addEventListener('click', () => (box.hidden = true));
    document.body.appendChild(box);
  }
  box.hidden = false;
  box.querySelector('button').focus();
}
