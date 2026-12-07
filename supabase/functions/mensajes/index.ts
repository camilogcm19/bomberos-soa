// =============================================================
//  SERVICIO DE COMUNICACIÓN  -  Supabase Edge Function "mensajes"
//  Responsabilidad única: mensajes cortos y alertas rápidas.
//    GET  /mensajes        (?desde=<id> sólo los nuevos, ?limite=50)
//    POST /mensajes        { "remitente": "M-01", "contenido": "En camino", "tipo": "normal" }
//    GET  /mensajes/salud
//  Datos: tabla public.mensajes (sólo este servicio la usa)
// =============================================================
import { createClient } from "npm:@supabase/supabase-js@2";

const SERVICIO = "mensajes";
const TIPOS = ["normal", "alerta"];
const MAX_CONTENIDO = 280;

function claveServidor(): string {
  const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (legacy) return legacy;
  try {
    return Object.values(JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}"))[0] as string;
  } catch {
    return "";
  }
}
const db = createClient(Deno.env.get("SUPABASE_URL")!, claveServidor(), {
  auth: { persistSession: false },
});

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const ok = (data: unknown, status = 200) => json(status, { ok: true, data });
const fallo = (status: number, codigo: string, mensaje: string) =>
  json(status, { ok: false, error: { codigo, mensaje } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });

  // Interruptor para la demo de desacoplamiento (secret APAGAR_MENSAJES=1)
  if (Deno.env.get("APAGAR_MENSAJES") === "1") {
    return fallo(503, "SERVICIO_FUERA_DE_LINEA", "El Servicio de Comunicación está apagado");
  }

  const url = new URL(req.url);
  const [, sub] = url.pathname.split("/").filter(Boolean);

  try {
    if (sub === "salud" && req.method === "GET") {
      const { error } = await db.from("mensajes").select("id").limit(1);
      return ok({ servicio: "comunicacion", plataforma: "Supabase Edge Function (Deno)", estado: "activo", bd: error ? "sin conexión" : "conectada" });
    }
    if (sub) return fallo(404, "RUTA_NO_ENCONTRADA", `${req.method} ${url.pathname} no existe`);

    // GET /mensajes
    if (req.method === "GET") {
      const desde = Number(url.searchParams.get("desde") ?? 0) || 0;
      const limite = Math.min(Math.max(Number(url.searchParams.get("limite") ?? 50) || 50, 1), 200);
      const { data, error } = await db.from("mensajes")
        .select("id, remitente, contenido, tipo, fecha_hora")
        .gt("id", desde).order("id", { ascending: false }).limit(limite);
      if (error) throw error;
      return ok((data ?? []).reverse()); // del más viejo al más nuevo
    }

    // POST /mensajes
    if (req.method === "POST") {
      console.log(`[${SERVICIO}] POST /mensajes`);
      let body: Record<string, unknown> = {};
      try { body = await req.json(); } catch { /* cuerpo vacío */ }
      const remitente = String(body.remitente ?? "").trim();
      const contenido = String(body.contenido ?? "").trim();
      const tipo = String(body.tipo ?? "normal");
      if (!remitente || remitente.length > 30) return fallo(400, "REMITENTE_INVALIDO", "El remitente es obligatorio (máx. 30 caracteres)");
      if (!contenido) return fallo(400, "CONTENIDO_REQUERIDO", "El contenido es obligatorio");
      if (contenido.length > MAX_CONTENIDO) return fallo(400, "CONTENIDO_MUY_LARGO", `Máximo ${MAX_CONTENIDO} caracteres`);
      if (!TIPOS.includes(tipo)) return fallo(400, "TIPO_INVALIDO", "tipo debe ser 'normal' o 'alerta'");

      const { data, error } = await db.from("mensajes")
        .insert({ remitente, contenido, tipo })
        .select("id, remitente, contenido, tipo, fecha_hora").single();
      if (error) throw error;
      return ok(data, 201);
    }

    return fallo(405, "METODO_NO_PERMITIDO", `${req.method} no está permitido`);
  } catch (e) {
    console.error(`[${SERVICIO}] Error:`, e);
    return fallo(500, "ERROR_BASE_DE_DATOS", "No se pudo completar la operación en la base de datos");
  }
});
