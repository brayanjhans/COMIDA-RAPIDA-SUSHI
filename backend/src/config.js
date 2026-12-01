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
};
