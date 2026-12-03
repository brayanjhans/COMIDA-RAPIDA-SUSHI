// Cabeceras de seguridad de las páginas (tienda, panel y repartidor).
// Vite las usa en `npm run preview`; al publicar, el servidor web (Nginx, hosting…) debe enviar las mismas.
//
// La CSP dice de dónde puede venir cada cosa. Si un día se agrega otro servicio (pasarela de pago,
// analítica, otro mapa), hay que sumarlo aquí o el navegador lo bloqueará.

/** Orígenes de los mosaicos del mapa (OpenStreetMap o el que se ponga en VITE_MAP_TILES). */
function tileOrigins(tiles?: string): string[] {
  if (!tiles) return ['https://*.tile.openstreetmap.org'];
  try {
    const u = new URL(tiles.replace(/\{s\}\./, 'a.'));
    // {s}.tile.ejemplo.org → *.tile.ejemplo.org
    return [/\{s\}\./.test(tiles) ? `${u.protocol}//*.${u.host.slice(2)}` : u.origin];
  } catch {
    return [];
  }
}

export function contentSecurityPolicy(env: Record<string, string> = {}): string {
  const google = Boolean(env.VITE_GOOGLE_MAPS_KEY);
  const maps = google ? ['https://maps.googleapis.com', 'https://maps.gstatic.com', 'https://*.googleapis.com', 'https://*.gstatic.com'] : [];
  const directives: Record<string, string[]> = {
    'default-src': ["'self'"],
    'script-src': ["'self'", ...(google ? ['https://maps.googleapis.com'] : [])],
    // 'unsafe-inline' en estilos: la escena mueve platos y porciones con style="" (no ejecuta código)
    'style-src': ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
    'font-src': ["'self'", 'data:', 'https://fonts.gstatic.com'],
    'img-src': ["'self'", 'data:', 'blob:', ...tileOrigins(env.VITE_MAP_TILES), ...maps],
    'connect-src': ["'self'", ...maps],
    'worker-src': ["'self'"],
    'manifest-src': ["'self'"],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
    // Nadie puede mostrar la tienda ni el panel dentro de otra página (engaño de clics)
    'frame-ancestors': ["'none'"],
  };
  return Object.entries(directives)
    .map(([k, v]) => `${k} ${v.join(' ')}`)
    .join('; ');
}

/** Cabeceras que no rompen el servidor de desarrollo (sin CSP: Vite inyecta scripts propios). */
export const baseHeaders: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), payment=(), usb=(), geolocation=(self)',
  'Cross-Origin-Opener-Policy': 'same-origin',
};

/** Todas, para producción (y `npm run preview`). HSTS solo tiene efecto cuando la página va por HTTPS. */
export function productionHeaders(env: Record<string, string> = {}): Record<string, string> {
  return {
    ...baseHeaders,
    'Content-Security-Policy': contentSecurityPolicy(env),
    'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  };
}
