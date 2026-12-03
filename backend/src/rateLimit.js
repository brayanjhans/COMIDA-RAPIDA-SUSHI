// Límites de intentos por IP (en memoria). Sin dependencias: sirven para un solo servidor.
// Si un día hay varios servidores, esto se pasa a la base de datos o a Redis.

/**
 * Ventana fija: como máximo `max` veces cada `windowMs` por clave.
 * hit() suma un intento y dice si se permite; check() solo mira sin sumar.
 */
export function limiter({ max, windowMs, maxKeys = 10_000 }) {
  const hits = new Map(); // clave -> { n, at }
  const prune = (now) => {
    for (const [k, h] of hits) if (now - h.at > windowMs) hits.delete(k);
    if (hits.size > maxKeys) hits.clear(); // muchas IP distintas: mejor olvidar que llenar la memoria
  };
  const current = (key, now) => {
    const h = hits.get(key);
    return h && now - h.at <= windowMs ? h : null;
  };
  const verdict = (h, now) => ({
    ok: !h || h.n <= max,
    retryAfter: h ? Math.max(1, Math.ceil((h.at + windowMs - now) / 1000)) : 0,
  });
  return {
    hit(key, now = Date.now()) {
      let h = current(key, now);
      if (!h) {
        h = { n: 0, at: now };
        hits.set(key, h);
        if (hits.size > maxKeys) prune(now);
      }
      h.n += 1;
      return verdict(h, now);
    },
    /** ¿Ya llegó al máximo? (sin contar este intento) */
    check(key, now = Date.now()) {
      const h = current(key, now);
      return { ok: !h || h.n < max, retryAfter: verdict(h, now).retryAfter };
    },
    reset(key) {
      hits.delete(key);
    },
  };
}

/**
 * Bloqueo que crece con cada fallo: tras `free` fallos, 1 min, luego 2, 4, 8… hasta `capMs`.
 * Un acierto borra el historial de esa IP.
 */
export function lockout({ free = 5, baseMs = 60_000, capMs = 30 * 60_000, forgetMs = 24 * 60 * 60_000, maxKeys = 10_000 } = {}) {
  const fails = new Map(); // clave -> { n, until, last }
  return {
    /** null si puede intentar; si no, los segundos que faltan. */
    blocked(key, now = Date.now()) {
      const f = fails.get(key);
      if (!f) return null;
      if (now - f.last > forgetMs) {
        fails.delete(key);
        return null;
      }
      return f.until > now ? Math.ceil((f.until - now) / 1000) : null;
    },
    fail(key, now = Date.now()) {
      const prev = fails.get(key);
      const f = prev && now - prev.last <= forgetMs ? prev : { n: 0, until: 0, last: now };
      f.n += 1;
      f.last = now;
      f.until = f.n >= free ? now + Math.min(capMs, baseMs * 2 ** (f.n - free)) : 0;
      fails.set(key, f);
      if (fails.size > maxKeys) {
        for (const [k, v] of fails) if (v.until < now) fails.delete(k);
      }
      return f.until > now ? Math.ceil((f.until - now) / 1000) : null;
    },
    success(key) {
      fails.delete(key);
    },
  };
}

/** "Espera 5 minutos" / "Espera un minuto" según los segundos. */
export function waitText(seconds) {
  const min = Math.ceil(seconds / 60);
  return min <= 1 ? 'Espera un minuto.' : `Espera ${min} minutos.`;
}
