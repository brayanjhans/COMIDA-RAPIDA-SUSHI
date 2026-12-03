// "★ 4.8 · 12 opiniones" en la barra de arriba: el promedio de las calificaciones y las opiniones
// que el dueño eligió mostrar (con nombre corto, ej. "Rosa Q."). Solo aparece si hay alguna.
import './opiniones.css';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const stars = (n) => `<span class="rv-stars" aria-label="${n} de 5 estrellas">${'★'.repeat(n)}<i>${'★'.repeat(5 - n)}</i></span>`;
const when = (d) => new Date(d).toLocaleDateString('es-PE', { day: 'numeric', month: 'short' });

export async function initOpiniones({ apiBase = '/api' } = {}) {
  let data;
  try {
    const r = await fetch(`${apiBase}/store/reviews`);
    if (!r.ok) return;
    data = await r.json();
  } catch {
    return;
  }
  if (!data.items?.length || data.rating == null) return;
  const anchor = document.querySelector('.how-wrap') || document.getElementById('user-btn');
  if (!anchor) return;

  const wrap = document.createElement('div');
  wrap.className = 'rv-wrap';
  wrap.innerHTML = `<button type="button" class="rv-btn" aria-expanded="false" aria-controls="rv-pop" aria-label="Opiniones: ${data.rating.toFixed(1)} de 5 estrellas, ${data.count} calificaciones">
      <span aria-hidden="true">★</span> ${data.rating.toFixed(1)} <small>(${data.count})</small>
    </button>
    <div id="rv-pop" class="rv-pop" role="dialog" aria-label="Lo que dicen nuestros clientes" hidden>
      <div class="rv-head"><strong>${data.rating.toFixed(1)}</strong>${stars(Math.round(data.rating))}<span>${data.count} calificación${data.count === 1 ? '' : 'es'}</span>
        <button type="button" class="rv-x" aria-label="Cerrar">×</button></div>
      <ul class="rv-list">${data.items
        .map(
          (v) => `<li>${stars(v.stars)}<p>“${esc(v.comment)}”</p><small>${esc(v.name)} · ${v.kind === 'nikkei' ? 'Nikkei' : v.kind === 'bufe' ? 'Bufé criollo' : 'Pedido'} · ${esc(when(v.at))}</small></li>`,
        )
        .join('')}</ul>
    </div>`;
  anchor.before(wrap);
  const btn = wrap.querySelector('.rv-btn');
  const pop = wrap.querySelector('.rv-pop');
  const show = (on) => {
    pop.hidden = !on;
    btn.setAttribute('aria-expanded', String(on));
    if (on) pop.querySelector('.rv-x').focus();
  };
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    show(pop.hidden);
  });
  pop.querySelector('.rv-x').addEventListener('click', () => {
    show(false);
    btn.focus();
  });
  document.addEventListener('click', (e) => !pop.hidden && !e.composedPath().includes(wrap) && show(false));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !pop.hidden) {
      show(false);
      btn.focus();
    }
  });
}
