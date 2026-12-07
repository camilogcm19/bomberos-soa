// =============================================================
//  SERVICIO DE REPORTES (BITÁCORA)  -  Supabase Edge Function "reportes"
//  Responsabilidad única: crear, listar y cerrar incidentes.
//    GET  /reportes                 (filtro ?estado=abierto|cerrado)
//    GET  /reportes/:id
//    POST /reportes                 { tipo_incidente, direccion, notas, unidad_id }
//    PUT  /reportes/:id/cerrar
//    GET  /reportes/salud
//  Datos: tabla public.reportes.
//  Se comunica con el Servicio de Unidades POR REST (no lee su tabla).
// =============================================================
import { createClient } from "npm:@supabase/supabase-js@2";

const SERVICIO = "reportes";
const UNIDADES_URL = `${Deno.env.get("SUPABASE_URL")}/functions/v1/unidades`;
const TIPOS = ["incendio", "accidente_vial", "rescate", "fuga_gas", "inundacion", "otro"];
const COLUMNAS = "id, tipo_incidente, direccion, notas, unidad_id, numero_economico, estado, fecha_hora, fecha_cierre";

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

// ---------- Cliente del Servicio de Unidades (comunicación entre servicios) ----------
async function llamarUnidades(metodo: string, ruta: string, body?: unknown) {
  const r = await fetch(UNIDADES_URL + ruta, {
    method: metodo,
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(5000),
  });
  return { status: r.status, json: await r.json() };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });

  // Interruptor para la demo de desacoplamiento (secret APAGAR_REPORTES=1)
  if (Deno.env.get("APAGAR_REPORTES") === "1") {
    return fallo(503, "SERVICIO_FUERA_DE_LINEA", "El Servicio de Reportes está apagado");
  }

  const url = new URL(req.url);
  const [, idTexto, accion] = url.pathname.split("/").filter(Boolean);
  console.log(`[${SERVICIO}] ${req.method} ${url.pathname}${url.search}`);

  try {
    if (idTexto === "salud" && req.method === "GET") {
      const { error } = await db.from("reportes").select("id").limit(1);
      return ok({ servicio: SERVICIO, plataforma: "Supabase Edge Function (Deno)", estado: "activo", bd: error ? "sin conexión" : "conectada" });
    }

    // GET /reportes
    if (!idTexto && req.method === "GET") {
      let q = db.from("reportes").select(COLUMNAS).order("id", { ascending: false });
      const estado = url.searchParams.get("estado");
      if (estado) q = q.eq("estado", estado);
      const { data, error } = await q;
      if (error) throw error;
      return ok(data);
    }

    // POST /reportes
    if (!idTexto && req.method === "POST") {
      const { tipo_incidente, direccion, notas = "", unidad_id } = await leerJSON(req);
      if (typeof tipo_incidente !== "string" || !TIPOS.includes(tipo_incidente)) {
        return fallo(400, "TIPO_INVALIDO", `tipo_incidente debe ser uno de: ${TIPOS.join(", ")}`);
      }
      if (typeof direccion !== "string" || !direccion.trim()) {
        return fallo(400, "DIRECCION_REQUERIDA", "La dirección es obligatoria");
      }
      if (direccion.trim().length > 150 || String(notas).length > 300) {
        return fallo(400, "TEXTO_MUY_LARGO", "Dirección máx. 150 caracteres y notas máx. 300");
      }
      if (!Number.isInteger(unidad_id)) {
        return fallo(400, "UNIDAD_REQUERIDA", "unidad_id debe ser un número entero");
      }

      // 1) Preguntar al Servicio de Unidades si la máquina existe y está disponible
      let unidad;
      try {
        const r = await llamarUnidades("GET", `/${unidad_id}`);
        if (r.status === 404) return fallo(404, "UNIDAD_NO_ENCONTRADA", `No existe la unidad ${unidad_id}`);
        if (!r.json.ok) return fallo(503, "SERVICIO_UNIDADES_NO_DISPONIBLE", "El Servicio de Unidades no respondió correctamente");
        unidad = r.json.data;
      } catch {
        return fallo(503, "SERVICIO_UNIDADES_NO_DISPONIBLE", "No se pudo contactar al Servicio de Unidades. Intenta de nuevo.");
      }
      if (unidad.estado !== "disponible") {
        return fallo(409, "UNIDAD_NO_DISPONIBLE", `La unidad ${unidad.numero_economico} está "${unidad.estado}" y no puede asignarse`);
      }

      // 2) Pedir al Servicio de Unidades que cambie su estado a "en_ruta"
      try {
        const r = await llamarUnidades("PUT", `/${unidad_id}/estado`, { estado: "en_ruta" });
        if (!r.json.ok) return fallo(503, "SERVICIO_UNIDADES_NO_DISPONIBLE", "No se pudo actualizar el estado de la unidad");
      } catch {
        return fallo(503, "SERVICIO_UNIDADES_NO_DISPONIBLE", "No se pudo actualizar el estado de la unidad");
      }

      // 3) Registrar el incidente en la bitácora
      const { data, error } = await db.from("reportes").insert({
        tipo_incidente,
        direccion: direccion.trim(),
        notas: String(notas).trim(),
        unidad_id,
        numero_economico: unidad.numero_economico,
      }).select(COLUMNAS).single();
      if (error) {
        // Compensación: si no se guardó, la unidad vuelve a quedar disponible
        await llamarUnidades("PUT", `/${unidad_id}/estado`, { estado: "disponible" }).catch(() => {});
        throw error;
      }
      return ok(data, 201);
    }

    const id = Number(idTexto);
    if (!Number.isInteger(id)) return fallo(400, "ID_INVALIDO", "El id debe ser numérico");

    // GET /reportes/:id
    if (!accion && req.method === "GET") {
      const { data, error } = await db.from("reportes").select(COLUMNAS).eq("id", id).maybeSingle();
      if (error) throw error;
      if (!data) return fallo(404, "REPORTE_NO_ENCONTRADO", `No existe el reporte ${id}`);
      return ok(data);
    }

    // PUT /reportes/:id/cerrar
    if (accion === "cerrar" && req.method === "PUT") {
      const { data, error } = await db.from("reportes")
        .update({ estado: "cerrado", fecha_cierre: new Date().toISOString() })
        .eq("id", id).eq("estado", "abierto").select(COLUMNAS).maybeSingle();
      if (error) throw error;
      if (!data) {
        const existe = await db.from("reportes").select("id").eq("id", id).maybeSingle();
        if (!existe.data) return fallo(404, "REPORTE_NO_ENCONTRADO", `No existe el reporte ${id}`);
        return fallo(409, "REPORTE_YA_CERRADO", "El reporte ya estaba cerrado");
      }
      // Liberar la unidad (si Unidades no responde, el cierre igual se guarda)
      let unidad_liberada = false;
      try {
        const r = await llamarUnidades("PUT", `/${data.unidad_id}/estado`, { estado: "disponible" });
        unidad_liberada = r.json.ok === true;
      } catch {
        console.warn(`[${SERVICIO}] No se pudo liberar la unidad: Servicio de Unidades no disponible`);
      }
      return ok({ ...data, unidad_liberada });
    }

    return fallo(404, "RUTA_NO_ENCONTRADA", `${req.method} ${url.pathname} no existe`);
  } catch (e) {
    console.error(`[${SERVICIO}] Error:`, e);
    return fallo(500, "ERROR_BASE_DE_DATOS", "No se pudo completar la operación en la base de datos");
  }
});
