// Configuración del proyecto en Supabase.
// La llave "publishable" es pública por diseño (se puede ver en el navegador):
// las tablas tienen RLS sin políticas, así que con ella NO se puede leer la base;
// sólo sirve para llamar a los 3 servicios (Edge Functions).
const CONFIG = {
  SUPABASE_URL: 'https://uxnoowkopvtkyjekhrfj.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_JeKeATlOWogK1QUiWDD39Q_8mXAKtj0'
};
