// Configuración del servidor leída desde variables de entorno (.env).
// Nada de este archivo llega al navegador.

function required(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Falta la variable de entorno ${name}. Revisa backend/.env (ver .env.example).`);
  }
  return value;
}

export const config = {
  port: Number(process.env.PORT) || 4100,
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',
  assetCdnBase: required('ASSET_CDN_BASE'),
  imageOptimizerUrl: process.env.IMAGE_OPTIMIZER_URL || '',
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  // Clave del panel admin (/admin.html). Vacía = panel desactivado.
  adminPassword: process.env.ADMIN_PASSWORD || '',
  adminUser: (process.env.ADMIN_USER || 'admin').toLowerCase(),
  db: {
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT) || 3306,
    user: required('DB_USER'),
    password: process.env.DB_PASSWORD || '',
    name: process.env.DB_NAME || 'poke_pal',
  },
};
