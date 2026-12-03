// Panel del dueño: secciones, platos, fotos (se recortan solas) y porciones del día.
import { shortSoles, stockLevel, trayImage } from './bufeLogic.js';
import { initOrdersUi, showKitchen, startOrders, stopOrders } from './adminOrders.js';
import { initTiendaUi, refreshStockAlerts, showTiendaView } from './adminTienda.js';

const API = '/api/admin';
const $ = (sel, el = document) => el.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const KIND_INFO = {
  porcion: { group: 'Bandejas del bufé', one: 'bandeja', add: 'Nueva bandeja', photo: 'Foto de la bandeja', photo2: 'Foto de la porción (vista desde arriba)' },
  crema: { group: 'Cremas', one: 'crema', add: 'Nueva crema', photo: 'Foto de la botella', photo2: 'Foto del potecito' },
  extra: { group: 'Estante (entradas, bebidas, postres)', one: 'producto', add: 'Nuevo producto', photo: 'Foto del producto', photo2: null },
};

let token = sessionStorage.getItem('pp_admin') || '';
let data = { categories: [], items: [] };
let catId = null;

// ------------------------------------------------------------
// API
// ------------------------------------------------------------
async function api(path, { method = 'GET', body, raw, type } = {}) {
  const headers = { Authorization: `Bearer ${token}` };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (raw) headers['Content-Type'] = type || 'application/octet-stream';
  const res = await fetch(API + path, { method, headers, body: raw || (body !== undefined ? JSON.stringify(body) : undefined) });
  const json = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== '/login') {
    showLogin('Tu sesión venció. Vuelve a entrar.');
    throw new Error('sesión');
  }
  if (!res.ok) throw new Error(json.error || 'No se pudo guardar. Intenta de nuevo.');
  return json;
}

let toastTimer = null;
function toast(msg, bad = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.toggle('bad', bad);
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 3200);
}

async function run(fn, okMsg) {
  try {
    const r = await fn();
    if (okMsg) toast(okMsg);
    return r;
  } catch (err) {
    if (err.message !== 'sesión') toast(err.message, true);
    return null;
  }
}

async function load() {
  data = await api('/menu');
  if (!data.categories.some((c) => c.id === catId)) catId = data.categories[0]?.id || null;
  render();
}

// ------------------------------------------------------------
// Entrada
// ------------------------------------------------------------
function showLogin(msg = '') {
  stopOrders();
  token = '';
  sessionStorage.removeItem('pp_admin');
  $('#app').hidden = true;
  $('#login').hidden = false;
  $('#login-err').textContent = msg;
  $('#login-pass').focus();
}

$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('#login-form button');
  btn.disabled = true;
  try {
    const r = await fetch(`${API}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: $('#login-pass').value }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'No se pudo entrar.');
    token = j.token;
    sessionStorage.setItem('pp_admin', token);
    $('#login-pass').value = '';
    $('#login').hidden = true;
    showApp();
  } catch (err) {
    $('#login-err').textContent = err.message;
  } finally {
    btn.disabled = false;
  }
});

$('#logout').addEventListener('click', async () => {
  await api('/logout', { method: 'POST' }).catch(() => {});
  showLogin();
});

// ------------------------------------------------------------
// Secciones (columna izquierda)
// ------------------------------------------------------------
const itemsOf = (id) => data.items.filter((it) => it.categoryId === id);
const catOf = (id) => data.categories.find((c) => c.id === id);

function render() {
  renderCats();
  renderMain();
}

function renderCats() {
  const box = $('#cat-groups');
  box.innerHTML = '';
  for (const kind of Object.keys(KIND_INFO)) {
    const cats = data.categories.filter((c) => c.kind === kind);
    const g = document.createElement('div');
    g.className = 'cat-group';
    g.innerHTML = `<p class="group-title">${KIND_INFO[kind].group}</p>`;
    cats.forEach((c, i) => {
      const items = itemsOf(c.id);
      const out = items.filter((it) => it.stockLeft === 0).length;
      const row = document.createElement('div');
      row.className = `cat-row${c.id === catId ? ' active' : ''}`;
      row.innerHTML = `
        <button type="button" class="cat-pick">
          <span>${esc(c.name)}</span>
          <small>${items.length} ${items.length === 1 ? 'producto' : 'productos'}${out ? ` · <b>${out} agotado${out > 1 ? 's' : ''}</b>` : ''}</small>
        </button>
        <span class="cat-move">
          <button type="button" aria-label="Subir ${esc(c.name)}" ${i === 0 ? 'disabled' : ''} data-dir="up">▲</button>
          <button type="button" aria-label="Bajar ${esc(c.name)}" ${i === cats.length - 1 ? 'disabled' : ''} data-dir="down">▼</button>
        </span>`;
      $('.cat-pick', row).addEventListener('click', () => {
        catId = c.id;
        render();
      });
      row.querySelectorAll('[data-dir]').forEach((b) =>
        b.addEventListener('click', async () => {
          await run(() => api(`/categories/${c.id}/move`, { method: 'POST', body: { dir: b.dataset.dir } }));
          await load();
        }),
      );
      g.appendChild(row);
    });
    box.appendChild(g);
  }
}

$('#new-cat').addEventListener('click', () => openCategory(null));

// ------------------------------------------------------------
// Productos de la sección elegida
// ------------------------------------------------------------
function renderMain() {
  const cat = catOf(catId);
  const head = $('#cat-head');
  const list = $('#items');
  if (!cat) {
    head.innerHTML = '<h2>Crea tu primera sección</h2>';
    list.innerHTML = '';
    return;
  }
  const info = KIND_INFO[cat.kind];
  const items = itemsOf(cat.id);
  head.innerHTML = `
    <div>
      <p class="kicker">${esc(info.group)}</p>
      <h2>${esc(cat.name)}</h2>
      ${cat.kind === 'porcion'
        ? `<p class="muted">${cat.main ? 'Va a la división grande del plato' : 'Acompañamiento'} · ${cat.hot ? 'sale humeando' : 'se sirve frío'}</p>`
        : ''}
    </div>
    <div class="head-actions">
      <button type="button" class="btn ghost" id="edit-cat">Editar sección</button>
      <button type="button" class="btn primary" id="new-item">+ ${esc(info.add)}</button>
    </div>`;
  $('#edit-cat').addEventListener('click', () => openCategory(cat));
  $('#new-item').addEventListener('click', () => openItem(null, cat));

  list.innerHTML = '';
  if (!items.length) {
    list.innerHTML = `<div class="empty"><p>Esta sección aún no tiene productos.</p><p class="muted">Usa “+ ${esc(info.add)}”. Necesitarás una foto sobre un fondo liso.</p></div>`;
    return;
  }
  for (const it of items) list.appendChild(itemCard(it, cat));
}

function itemCard(it, cat) {
  const card = document.createElement('article');
  const level = stockLevel(it);
  card.className = `card${it.available ? '' : ' hidden-item'}${it.stockLeft === 0 ? ' out' : ''}`;
  const img = cat.kind === 'porcion' ? trayImage(it) : it.image;
  const limited = it.stockTotal != null;
  const pct = limited ? Math.round((100 * (it.stockLeft ?? 0)) / Math.max(1, it.stockTotal)) : 100;
  card.innerHTML = `
    <div class="card-img">${img ? `<img src="${esc(img)}" alt="" loading="lazy" />` : '<span class="no-photo">Sin foto</span>'}
      ${!it.available ? '<span class="badge gray">Oculto</span>' : it.stockLeft === 0 ? '<span class="badge red">Agotado</span>' : ''}
    </div>
    <div class="card-body">
      <h3>${esc(it.name)}${it.badge ? `<span class="badge-tag">${{ nuevo: 'Nuevo', top: 'Más pedido', picante: 'Picante', oferta: 'Oferta' }[it.badge]}</span>` : ''}</h3>
      <p class="price">${shortSoles(it.price)}${cat.kind === 'porcion' ? ' <small>por porción</small>' : ''}</p>
      <div class="stock">
        <div class="stock-row">
          <span>${limited ? `Quedan <b>${it.stockLeft ?? 0}</b> de ${it.stockTotal}` : 'Sin límite de porciones'}</span>
          <span class="lvl lvl-${level}">${limited ? { lleno: 'Llena', medio: 'A la mitad', poco: 'Casi vacía', vacio: 'Acabada' }[level] : ''}</span>
        </div>
        ${limited ? `<div class="bar"><i style="width:${pct}%"></i></div>` : ''}
        <div class="stock-edit">
          <label>Porciones de hoy
            <input type="number" min="0" step="1" inputmode="numeric" value="${limited ? it.stockTotal : ''}" placeholder="Sin límite" data-f="total" />
          </label>
          ${limited ? `<div class="qty">
            <button type="button" data-d="-1" aria-label="Quedan una menos">−</button>
            <button type="button" data-d="1" aria-label="Quedan una más">+</button>
          </div>` : ''}
        </div>
      </div>
      <div class="card-actions">
        <label class="switch"><input type="checkbox" ${it.available ? 'checked' : ''} ${it.image ? '' : 'disabled'} data-f="available" /> <span>En la tienda</span></label>
        <button type="button" class="btn small ghost" data-edit>Editar</button>
      </div>
    </div>`;

  const totalIn = $('[data-f="total"]', card);
  totalIn.addEventListener('change', async () => {
    const v = totalIn.value.trim();
    await run(() => api(`/items/${it.id}/stock`, { method: 'PUT', body: { total: v === '' ? null : Number(v) } }),
      v === '' ? `${it.name}: sin límite.` : `${it.name}: ${v} porciones para hoy. La bandeja está llena.`);
    await load();
  });
  card.querySelectorAll('[data-d]').forEach((b) =>
    b.addEventListener('click', async () => {
      const left = Math.max(0, Math.min(it.stockTotal, (it.stockLeft ?? 0) + Number(b.dataset.d)));
      await run(() => api(`/items/${it.id}/stock`, { method: 'PUT', body: { total: it.stockTotal, left } }));
      await load();
    }),
  );
  $('[data-f="available"]', card).addEventListener('change', async (e) => {
    await run(() => api(`/items/${it.id}`, { method: 'PUT', body: { available: e.target.checked } }),
      e.target.checked ? `${it.name} ya se ve en la tienda.` : `${it.name} quedó oculto.`);
    await load();
  });
  $('[data-edit]', card).addEventListener('click', () => openItem(it, cat));
  return card;
}

// ------------------------------------------------------------
// Diálogos
// ------------------------------------------------------------
const dlg = $('#dlg');
const form = $('#dlg-form');

function openDialog(html, onSubmit) {
  form.innerHTML = html;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('button[type="submit"]', form);
    if (btn) btn.disabled = true;
    try {
      await onSubmit(new FormData(form), e.submitter);
    } finally {
      if (btn) btn.disabled = false;
    }
  };
  form.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => dlg.close()));
  dlg.showModal();
}

function confirmBox(title, text, okLabel, danger = false, cancelLabel = 'Cancelar') {
  return new Promise((resolve) => {
    openDialog(`
      <h2>${esc(title)}</h2>
      <p class="muted">${esc(text)}</p>
      <div class="dlg-actions">
        <button type="button" class="btn ghost" data-close>${esc(cancelLabel)}</button>
        <button type="submit" class="btn ${danger ? 'danger' : 'primary'}">${esc(okLabel)}</button>
      </div>`, async () => {
      dlg.close();
      resolve(true);
    });
    dlg.addEventListener('close', () => resolve(false), { once: true });
  });
}

function openCategory(cat) {
  const isNew = !cat;
  const kind = cat?.kind || 'porcion';
  openDialog(`
    <h2>${isNew ? 'Nueva sección' : `Editar “${esc(cat.name)}”`}</h2>
    <label>Nombre <input name="name" required maxlength="40" value="${esc(cat?.name || '')}" placeholder="Ej.: Sopas, Pastas, Chifa" /></label>
    ${isNew ? `<fieldset class="radios"><legend>¿Dónde va?</legend>
      <label><input type="radio" name="kind" value="porcion" checked /> <span><b>Bandejas del bufé</b><small>Se sirve por porción en el plato</small></span></label>
      <label><input type="radio" name="kind" value="extra" /> <span><b>Estante</b><small>Entradas, bebidas, postres: van en la caja</small></span></label>
      <label><input type="radio" name="kind" value="crema" /> <span><b>Cremas</b><small>Botellas, van en potecitos</small></span></label>
    </fieldset>` : ''}
    <div class="porcion-only" ${kind === 'porcion' ? '' : 'hidden'}>
      <label class="check"><input type="checkbox" name="main" ${cat?.main ? 'checked' : ''} /> Es plato de fondo (va a la división grande)</label>
      <label class="check"><input type="checkbox" name="hot" ${!cat || cat.hot ? 'checked' : ''} /> Sale caliente (humea en el plato)</label>
    </div>
    <div class="dlg-actions">
      ${!isNew ? `<button type="button" class="btn danger ghost left" id="del-cat">Borrar sección</button>` : ''}
      <button type="button" class="btn ghost" data-close>Cancelar</button>
      <button type="submit" class="btn primary">${isNew ? 'Crear sección' : 'Guardar'}</button>
    </div>`, async (fd) => {
    const body = { name: fd.get('name'), main: fd.has('main'), hot: fd.has('hot') };
    if (isNew) body.kind = fd.get('kind');
    const r = await run(() => (isNew ? api('/categories', { method: 'POST', body }) : api(`/categories/${cat.id}`, { method: 'PUT', body })),
      isNew ? 'Sección creada. Ya sale como pestaña en la tienda (cuando tenga productos).' : 'Sección guardada.');
    if (!r) return;
    if (isNew) catId = r.id;
    dlg.close();
    await load();
  });
  form.querySelectorAll('input[name="kind"]').forEach((r) =>
    r.addEventListener('change', () => ($('.porcion-only', form).hidden = r.value !== 'porcion' || !r.checked)),
  );
  $('#del-cat', form)?.addEventListener('click', async () => {
    const n = itemsOf(cat.id).length;
    if (n) return toast(`Primero mueve o borra sus ${n} productos.`, true);
    if (!(await confirmBox('Borrar sección', `Se borrará “${cat.name}”.`, 'Borrar', true))) return;
    await run(() => api(`/categories/${cat.id}`, { method: 'DELETE' }), 'Sección borrada.');
    await load();
  });
}

function photoZone(label, field, current, hint, extra = '') {
  return `
    <div class="photo" data-field="${field}">
      <p class="photo-label">${esc(label)}</p>
      <label class="drop">
        <input type="file" accept="image/*" hidden />
        <span class="preview">${current ? `<img src="${esc(current)}" alt="" />` : '<span class="ph">📷<br />Elegir foto</span>'}</span>
      </label>
      <p class="hint">${esc(hint)}</p>
      ${extra}
    </div>`;
}

// ------------------------------------------------------------
// Bandeja a la mitad / casi vacía / acabada: foto propia o automática
// ------------------------------------------------------------
const LEVEL_INFO = [
  ['medio', 'A la mitad'],
  ['poco', 'Casi vacía'],
  ['vacio', 'Acabada'],
];
const autoLevelUrl = (it, l) => (it?.image && it.levels ? it.image.replace(/\.webp$/i, `_${l}.webp`) : null);

function levelSlotsHtml(it, pendingLevels = {}) {
  return LEVEL_INFO.map(([l, name]) => {
    const custom = it?.levelImages?.[l];
    const pend = pendingLevels[l];
    const src = pend ? URL.createObjectURL(pend) : custom || autoLevelUrl(it, l);
    const tag = pend
      ? '<span class="lv-tag">Se recortará al crear</span>'
      : custom
        ? '<span class="lv-tag mine">Tu foto</span>'
        : src
          ? '<span class="lv-tag">Automática</span>'
          : '';
    return `<figure class="lv-slot" data-level="${l}">
        <label class="lv-drop" title="Subir la foto de la bandeja ${name.toLowerCase()}">
          <input type="file" accept="image/*" hidden />
          <span class="lv-img">${src ? `<img src="${esc(src)}" alt="" />` : '<span class="ph">📷</span>'}</span>
          ${tag}
        </label>
        <figcaption>${name}</figcaption>
        ${custom ? `<button type="button" class="lv-auto" data-auto="${l}">Usar automática</button>` : '<span class="lv-up">Toca para subir</span>'}
      </figure>`;
  }).join('');
}

function levelEditor(it) {
  return `<div class="lv-edit">
      <p class="photo-label">Así se ve mientras se vende <small>(opcional)</small></p>
      <div class="lv" id="lv-slots">${levelSlotsHtml(it)}</div>
      <p class="hint">Puedes subir tu propia foto de la bandeja a la mitad, casi vacía y acabada. La que no subas se crea sola con la foto de la bandeja llena.</p>
    </div>`;
}

function openItem(it, cat) {
  const isNew = !it;
  const kind = cat.kind;
  const info = KIND_INFO[kind];
  const sameKind = data.categories.filter((c) => c.kind === kind);
  const pending = {}; // fotos elegidas antes de crear el producto
  const pendingLevels = {}; // fotos de niveles elegidas antes de crear el producto
  const cur = it ? { ...it, levelImages: { ...(it.levelImages || {}) } } : { levelImages: {} };
  openDialog(`
    <h2>${isNew ? esc(info.add) : `Editar “${esc(it.name)}”`}</h2>
    <div class="grid2">
      <label>Nombre <input name="name" required maxlength="80" value="${esc(it?.name || '')}" placeholder="Ej.: Ají de gallina" /></label>
      <label>Precio (S/) <input name="price" type="number" min="0" step="0.5" required value="${it ? it.price : ''}" placeholder="0 = gratis" /></label>
      <label>Sección <select name="categoryId">${sameKind.map((c) => `<option value="${esc(c.id)}" ${c.id === cat.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
      <label>Porciones de hoy <input name="stock" type="number" min="0" step="1" value="${it?.stockTotal ?? ''}" placeholder="Sin límite" /></label>
    </div>
    ${kind === 'porcion' ? `
    <fieldset class="radios inline"><legend>¿Cómo se sirve en el plato?</legend>
      <label><input type="radio" name="serve" value="esparcido" ${it?.serve !== 'pieza' ? 'checked' : ''} /> <span><b>Toma la forma de la división</b><small>Arroces, guisos, ensaladas</small></span></label>
      <label><input type="radio" name="serve" value="pieza" ${it?.serve === 'pieza' ? 'checked' : ''} /> <span><b>Entero</b><small>Pollo, huevo, choclo, tamal</small></span></label>
    </fieldset>
    <fieldset class="pills"><legend>¿Humea en el plato?</legend>
      <label><input type="radio" name="hot" value="" ${it?.hot == null ? 'checked' : ''} /> Como su sección (${cat.hot ? 'sí' : 'no'})</label>
      <label><input type="radio" name="hot" value="1" ${it?.hot === true ? 'checked' : ''} /> ♨️ Sale caliente</label>
      <label><input type="radio" name="hot" value="0" ${it?.hot === false ? 'checked' : ''} /> ❄️ Es frío</label>
    </fieldset>` : ''}
    <fieldset class="pills"><legend>Etiqueta en la carta</legend>
      ${[['', 'Ninguna'], ['nuevo', '✨ Nuevo'], ['top', '🔥 Más pedido'], ['picante', '🌶️ Picante'], ['oferta', '🏷️ Oferta']]
        .map(([v, l]) => `<label><input type="radio" name="badge" value="${v}" ${(it?.badge || '') === v ? 'checked' : ''} /> ${l}</label>`)
        .join('')}
    </fieldset>
    ${kind === 'crema' ? `<label>Color de la crema (para las tiras) <input name="color" type="color" value="${esc(it?.color || '#f2c230')}" /></label>` : ''}

    <div class="photos">
      ${photoZone(info.photo, 'image', it?.image, kind === 'porcion' ? 'Bandeja llena, vista desde arriba y un poco de frente.' : 'El producto solo, centrado.', kind === 'porcion' ? levelEditor(it) : '')}
      ${info.photo2 ? photoZone(info.photo2, 'porcion', it?.portionImage, kind === 'porcion' ? 'Una porción servida, vista desde arriba.' : 'El potecito con la crema.') : ''}
    </div>
    <p class="tip">💡 Toma la foto sobre un fondo liso (una mesa blanca o un papel de un solo color). El fondo se quita solo y se guarda en WebP.${kind === 'porcion' ? ' Las versiones a la mitad, casi vacía y acabada se crean solas, o puedes subir las tuyas.' : ''}</p>

    <div class="dlg-actions">
      ${!isNew ? `<button type="button" class="btn danger ghost left" id="del-item">Borrar</button>` : ''}
      <button type="button" class="btn ghost" data-close>Cerrar</button>
      <button type="submit" class="btn primary">${isNew ? 'Crear' : 'Guardar'}</button>
    </div>`, async (fd) => {
    const body = {
      name: fd.get('name'),
      price: Number(fd.get('price')),
      categoryId: fd.get('categoryId'),
      badge: fd.get('badge') || null,
    };
    if (kind === 'porcion') {
      body.serve = fd.get('serve');
      body.hot = fd.get('hot') === '' ? null : fd.get('hot') === '1';
    }
    if (kind === 'crema') body.color = fd.get('color');
    const stock = fd.get('stock').trim();
    let id = it?.id;
    if (isNew) {
      const r = await run(() => api('/items', { method: 'POST', body: { ...body, stockTotal: stock === '' ? null : Number(stock) } }));
      if (!r) return;
      id = r.id;
      if (body.badge) await run(() => api(`/items/${id}`, { method: 'PUT', body: { badge: body.badge } }));
      for (const [field, file] of Object.entries(pending)) await upload(id, field, file, null);
      if (pending.image) for (const [l, file] of Object.entries(pendingLevels)) await run(() => api(`/items/${id}/level/${l}`, { method: 'POST', raw: file, type: file.type || 'application/octet-stream' }));
      toast(pending.image ? `${body.name} creado y publicado en la tienda.` : `${body.name} creado. Sube su foto para que aparezca en la tienda.`);
    } else {
      const ok = await run(() => api(`/items/${id}`, { method: 'PUT', body }));
      if (!ok) return;
      const prevStock = it.stockTotal == null ? '' : String(it.stockTotal);
      if (stock !== prevStock) await run(() => api(`/items/${id}/stock`, { method: 'PUT', body: { total: stock === '' ? null : Number(stock) } }));
      toast('Guardado.');
    }
    dlg.close();
    await load();
  });

  // Fotos: al elegir se suben y se recortan (si el producto ya existe) y se muestra el resultado
  form.querySelectorAll('.photo').forEach((zone) => {
    const input = $('input[type="file"]', zone);
    input.addEventListener('change', async () => {
      const file = input.files[0];
      if (!file) return;
      if (file.size > 15 * 1024 * 1024) return toast('La foto pesa más de 15 MB.', true);
      const field = zone.dataset.field;
      if (isNew) {
        pending[field] = file;
        $('.preview', zone).innerHTML = `<img src="${URL.createObjectURL(file)}" alt="" /><span class="tag">Se recortará al crear</span>`;
        return;
      }
      const r = await upload(it.id, field, file, zone);
      if (r && field === 'image') {
        cur.image = r.url;
        cur.levels = r.levels.length > 0;
        renderLevels();
      }
      await load();
    });
  });

  // Fotos de niveles
  const slots = $('#lv-slots', form);
  function renderLevels() {
    if (slots) slots.innerHTML = levelSlotsHtml(cur, pendingLevels);
  }
  slots?.addEventListener('change', async (e) => {
    const input = e.target.closest('input[type="file"]');
    const file = input?.files[0];
    if (!file) return;
    const l = input.closest('.lv-slot').dataset.level;
    if (file.size > 15 * 1024 * 1024) return toast('La foto pesa más de 15 MB.', true);
    if (isNew) {
      pendingLevels[l] = file;
      return renderLevels();
    }
    if (!cur.image) return toast('Primero sube la foto de la bandeja llena.', true);
    $('.lv-img', input.closest('.lv-slot')).innerHTML = '<span class="ph working">✂️</span>';
    const r = await run(() => api(`/items/${it.id}/level/${l}`, { method: 'POST', raw: file, type: file.type || 'application/octet-stream' }));
    if (r) {
      cur.levelImages[l] = r.url;
      toast(r.warning || r.message, Boolean(r.warning));
      await load();
    }
    renderLevels();
  });
  slots?.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-auto]');
    if (!b) return;
    const l = b.dataset.auto;
    const r = await run(() => api(`/items/${it.id}/level/${l}`, { method: 'DELETE' }), 'Se usará la foto automática.');
    if (r) {
      delete cur.levelImages[l];
      renderLevels();
      await load();
    }
  });

  $('#del-item', form)?.addEventListener('click', async () => {
    if (!(await confirmBox('Borrar producto', `Se borrará “${it.name}” y sus fotos. Si solo no lo vendes hoy, mejor desmarca “En la tienda”.`, 'Borrar', true))) return;
    await run(() => api(`/items/${it.id}`, { method: 'DELETE' }), `${it.name} borrado.`);
    await load();
  });
}

async function upload(id, field, file, zone) {
  const kind = field === 'image' ? 'bandeja' : 'porcion';
  if (zone) $('.preview', zone).innerHTML = '<span class="ph working">✂️<br />Recortando…</span>';
  const r = await run(() => api(`/items/${id}/photo?kind=${kind}`, { method: 'POST', raw: file, type: file.type || 'application/octet-stream' }));
  if (!r) {
    if (zone) $('.preview', zone).innerHTML = '<span class="ph">📷<br />Elegir foto</span>';
    return null;
  }
  if (r.warning) toast(r.warning, true);
  else toast('Foto recortada y guardada en WebP.');
  if (!zone) return r;
  $('.preview', zone).innerHTML = `<img src="${esc(r.url)}" alt="" /><span class="tag ok">Fondo quitado</span>`;
  return r;
}

// ------------------------------------------------------------
// Nuevo día
// ------------------------------------------------------------
$('#reset-day').addEventListener('click', async () => {
  if (!(await confirmBox('Nuevo día', 'Todas las bandejas vuelven a llenarse con las porciones que pusiste para hoy.', 'Llenar bandejas'))) return;
  const r = await run(() => api('/stock/reset', { method: 'POST' }));
  if (r) toast(`Listo: ${r.items} bandejas llenas otra vez.`);
  await load();
});

// ------------------------------------------------------------
// Arranque
// ------------------------------------------------------------
// ------------------------------------------------------------
// Vistas: Pedidos / Carta (se recuerda en la dirección: #pedidos o #carta)
// ------------------------------------------------------------
const VIEWS = { pedidos: '#view-orders', cocina: '#view-kitchen', carta: '#view-menu', reportes: '#view-reports', tienda: '#view-store', cupones: '#view-coupons', clientes: '#view-customers' };
function setView(view) {
  const v = VIEWS[view] ? view : 'pedidos';
  for (const [k, sel] of Object.entries(VIEWS)) $(sel).hidden = k !== v;
  showTiendaView(v);
  if (v === 'cocina') showKitchen();
  document.body.classList.toggle('kitchen-mode', v === 'cocina');
  document.querySelectorAll('[data-view]').forEach((b) => b.setAttribute('aria-current', b.dataset.view === v ? 'page' : 'false'));
  $('#reset-day').hidden = v !== 'carta';
  if (location.hash !== '#' + v) history.replaceState(null, '', '#' + v);
}
document.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));
window.addEventListener('hashchange', () => setView(location.hash.slice(1)));
initOrdersUi();
initTiendaUi({ api, toast, confirmBox: (t, x, ok, danger) => confirmBox(t, x, ok, danger, 'No, volver') });

function showApp() {
  $('#app').hidden = false;
  setView(location.hash.slice(1));
  load().catch(() => {});
  startOrders({ api, toast, confirmBox: (t, x, ok, danger) => confirmBox(t, x, ok, danger, 'No, volver') });
  refreshStockAlerts();
}

if (token) {
  showApp();
} else {
  showLogin();
}

// Si la foto se suelta fuera de una casilla, que el navegador no la abra (y se pierda el panel)
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => e.preventDefault());

// Arrastrar y soltar una foto sobre cualquier casilla (bandeja, porción o niveles)
const dropTarget = (e) => e.target.closest?.('.drop, .lv-drop');
form.addEventListener('dragover', (e) => {
  const t = dropTarget(e);
  if (!t) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';
  t.classList.add('drag-over');
});
form.addEventListener('dragleave', (e) => dropTarget(e)?.classList.remove('drag-over'));
form.addEventListener('drop', (e) => {
  const t = dropTarget(e);
  if (!t) return;
  e.preventDefault();
  t.classList.remove('drag-over');
  const file = [...e.dataTransfer.files].find((f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|gif|avif)$/i.test(f.name));
  if (!file) return toast('Suelta una imagen (JPG, PNG o WebP).', true);
  const input = $('input[type="file"]', t);
  const dt = new DataTransfer();
  dt.items.add(file);
  input.files = dt.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
});
