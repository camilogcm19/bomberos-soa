// =============================================================
//  SERVICIO DE UNIDADES Y GPS  -  Supabase Edge Function "unidades"
//  Responsabilidad única: las máquinas, su estado y coordenadas.
//  URL base: https://<proyecto>.supabase.co/functions/v1
//    GET  /unidades                 (filtro ?estado=disponible)
//    GET  /unidades/:id
//    PUT  /unidades/:id/ubicacion   { "lat": 25.56, "lng": -108.46 }
//    PUT  /unidades/:id/estado      { "estado": "en_ruta" }
//    GET  /unidades/salud
//  Datos: tabla public.unidades (sólo este servicio la usa)
// =============================================================
import { createClient } from "npm:@supabase/supabase-js@2";

const SERVICIO = "unidades";
const ESTADOS_VALIDOS = ["disponible", "en_ruta", "en_escena"];
const COLUMNAS = "id, numero_economico, estado, lat, lng, actualizado_en";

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

// ---------- Contrato JSON uniforme + CORS ----------
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,PUT,OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const ok = (data: unknown, status = 200) => json(status, { ok: true, data });
const fallo = (status: number, codigo: string, mensaje: string) =>
  json(status, { ok: false, error: { codigo, mensaje } });

async function leerJSON(req: Request): Promise<Record<string, unknown>> {
  try { return await req.json(); } catch { return {}; }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });

  // Interruptor para la demo de desacoplamiento (secret APAGAR_UNIDADES=1)
  if (Deno.env.get("APAGAR_UNIDADES") === "1") {
    return fallo(503, "SERVICIO_FUERA_DE_LINEA", "El Servicio de Unidades está apagado");
  }

  const url = new URL(req.url);
  // pathname = /unidades/:id/:accion
  const [, idTexto, accion] = url.pathname.split("/").filter(Boolean);
  console.log(`[${SERVICIO}] ${req.method} ${url.pathname}${url.search}`);

  try {
    if (idTexto === "salud" && req.method === "GET") {
      const { error } = await db.from("unidades").select("id").limit(1);
      return ok({ servicio: SERVICIO, plataforma: "Supabase Edge Function (Deno)", estado: "activo", bd: error ? "sin conexión" : "conectada" });
    }

    // GET /unidades
    if (!idTexto && req.method === "GET") {
      let q = db.from("unidades").select(COLUMNAS).order("id");
      const estado = url.searchParams.get("estado");
      if (estado) q = q.eq("estado", estado);
      const { data, error } = await q;
      if (error) throw error;
      return ok(data);
    }

    const id = Number(idTexto);
    if (!Number.isInteger(id)) return fallo(400, "ID_INVALIDO", "El id debe ser numérico");

    // GET /unidades/:id
    if (!accion && req.method === "GET") {
      const { data, error } = await db.from("unidades").select(COLUMNAS).eq("id", id).maybeSingle();
      if (error) throw error;
      if (!data) return fallo(404, "UNIDAD_NO_ENCONTRADA", `No existe la unidad ${id}`);
      return ok(data);
    }

    // PUT /unidades/:id/ubicacion
    if (accion === "ubicacion" && req.method === "PUT") {
      const { lat, lng } = await leerJSON(req);
      if (typeof lat !== "number" || typeof lng !== "number" || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
        return fallo(400, "COORDENADAS_INVALIDAS", "Envía lat y lng numéricos y válidos");
      }
      const { data, error } = await db.from("unidades")
        .update({ lat, lng, actualizado_en: new Date().toISOString() })
        .eq("id", id).select(COLUMNAS).maybeSingle();
      if (error) throw error;
      if (!data) return fallo(404, "UNIDAD_NO_ENCONTRADA", `No existe la unidad ${id}`);
      return ok(data);
    }

    // PUT /unidades/:id/estado
    if (accion === "estado" && req.method === "PUT") {
      const { estado } = await leerJSON(req);
      if (typeof estado !== "string" || !ESTADOS_VALIDOS.includes(estado)) {
        return fallo(400, "ESTADO_INVALIDO", `Estado debe ser uno de: ${ESTADOS_VALIDOS.join(", ")}`);
      }
      const { data, error } = await db.from("unidades")
        .update({ estado, actualizado_en: new Date().toISOString() })
        .eq("id", id).select(COLUMNAS).maybeSingle();
      if (error) throw error;
      if (!data) return fallo(404, "UNIDAD_NO_ENCONTRADA", `No existe la unidad ${id}`);
      return ok(data);
    }

    return fallo(404, "RUTA_NO_ENCONTRADA", `${req.method} ${url.pathname} no existe`);
  } catch (e) {
    console.error(`[${SERVICIO}] Error:`, e);
    return fallo(500, "ERROR_BASE_DE_DATOS", "No se pudo completar la operación en la base de datos");
  }
});
