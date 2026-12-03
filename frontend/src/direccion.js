// Dirección de delivery en el checkout: texto + referencia + punto en el mapa (con "Usar mi ubicación").
import { LIMA, makeMap, marker } from './mapa.js';

export function initAddressPicker(root) {
  const $ = (s) => root.querySelector(s);
  const addressInput = $('#co-address');
  const refInput = $('#co-ref');
  const mapEl = $('#co-map');
  const hint = $('#co-map-hint');
  const locateBtn = $('#co-locate');
  let map = null;
  let pin = null;
  let point = null;

  function setPoint(p, { center = false } = {}) {
    point = p ? { lat: Math.round(p.lat * 1e6) / 1e6, lng: Math.round(p.lng * 1e6) / 1e6 } : null;
    if (!map) return;
    if (!point) {
      pin?.remove();
      pin = null;
    } else if (pin) pin.setLatLng([point.lat, point.lng]);
    else {
      pin = marker(map, point, 'casa', { draggable: true, autoPan: true });
      pin.on('dragend', () => {
        const ll = pin.getLatLng();
        setPoint({ lat: ll.lat, lng: ll.lng });
      });
    }
    if (point && center) map.setView([point.lat, point.lng], Math.max(map.getZoom(), 17));
    hint.textContent = point ? '✓ Ubicación marcada. Puedes arrastrar el pin para ajustarla.' : 'Toca el mapa o arrastra el pin para marcar tu puerta.';
    hint.classList.toggle('ok', Boolean(point));
  }

  function ensureMap() {
    if (map) return;
    map = makeMap(mapEl, { center: point || LIMA, zoom: point ? 17 : 13 });
    map.on('click', (e) => setPoint({ lat: e.latlng.lat, lng: e.latlng.lng }));
    if (point) setPoint(point);
  }

  locateBtn.addEventListener('click', () => {
    if (!navigator.geolocation) {
      hint.textContent = 'Tu navegador no comparte la ubicación. Marca tu casa tocando el mapa.';
      return;
    }
    locateBtn.disabled = true;
    locateBtn.textContent = 'Buscando…';
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        locateBtn.disabled = false;
        locateBtn.textContent = '📍 Usar mi ubicación';
        ensureMap();
        setPoint({ lat: pos.coords.latitude, lng: pos.coords.longitude }, { center: true });
        if (!addressInput.value.trim()) addressInput.focus();
      },
      (err) => {
        locateBtn.disabled = false;
        locateBtn.textContent = '📍 Usar mi ubicación';
        hint.textContent =
          err.code === err.PERMISSION_DENIED
            ? 'No diste permiso para ver tu ubicación. Marca tu casa tocando el mapa.'
            : 'No pudimos encontrarte. Marca tu casa tocando el mapa.';
        hint.classList.remove('ok');
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 },
    );
  });

  return {
    /** Llamar cuando el bloque se hace visible (Leaflet necesita medir el contenedor). */
    show() {
      ensureMap();
      requestAnimationFrame(() => map.invalidateSize());
    },
    setValue({ location, addressRef, lat, lng } = {}) {
      if (location && !addressInput.value) addressInput.value = location;
      if (addressRef && !refInput.value) refInput.value = addressRef;
      if (lat != null && lng != null && !point) {
        setPoint({ lat, lng });
        map?.setView([lat, lng], 17);
      }
    },
    reset() {
      addressInput.value = '';
      refInput.value = '';
      setPoint(null);
    },
    /** { ok, value } o { ok: false, error, focus } */
    read() {
      const location = addressInput.value.trim().replace(/\s+/g, ' ');
      if (location.length < 6) return { ok: false, error: 'Escribe tu dirección (calle, número y distrito).', focus: addressInput };
      return {
        ok: true,
        value: { location, addressRef: refInput.value.trim() || null, lat: point?.lat ?? null, lng: point?.lng ?? null },
      };
    },
  };
}
