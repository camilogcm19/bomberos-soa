# 🚒 Central de Bomberos · Proyecto SOA en la nube

Panel web de despacho para una estación de bomberos, construido con **Arquitectura Orientada a Servicios**: una página central consume **3 servicios independientes**, cada uno con **una sola responsabilidad**, que se comunican por **REST + JSON**.

**🌐 Página en vivo:** https://camilogcm19.github.io/bomberos-soa/

| Pieza | Dónde vive |
|---|---|
| Página web (HTML, CSS, JS + Leaflet) | **GitHub Pages** |
| 3 servicios REST | **Supabase Edge Functions** (Deno / TypeScript) |
| Base de datos | **Supabase PostgreSQL** |

---

## 1. Los 3 servicios

URL base de todos: `https://uxnoowkopvtkyjekhrfj.supabase.co/functions/v1`
Todas las peticiones llevan el encabezado `apikey: <llave publishable>` (está en `config.js`).

| Servicio | Edge Function | Responsabilidad | Tabla |
|---|---|---|---|
| Unidades y GPS | `unidades` | Máquinas, su estado (disponible / en ruta / en escena) y coordenadas | `unidades` |
| Reportes (Bitácora) | `reportes` | Crear, listar y cerrar incidentes | `reportes` |
| Comunicación | `mensajes` | Mensajes cortos y alertas rápidas | `mensajes` |

### Endpoints

**Unidades**
| Método | Ruta | Body |
|---|---|---|
| GET | `/unidades` (`?estado=disponible`) | — |
| GET | `/unidades/:id` | — |
| PUT | `/unidades/:id/ubicacion` | `{ "lat": 25.5675, "lng": -108.4686 }` |
| PUT | `/unidades/:id/estado` | `{ "estado": "en_ruta" }` |

**Reportes**
| Método | Ruta | Body |
|---|---|---|
| GET | `/reportes` (`?estado=abierto`) | — |
| GET | `/reportes/:id` | — |
| POST | `/reportes` | `{ "tipo_incidente": "incendio", "direccion": "...", "notas": "...", "unidad_id": 1 }` |
| PUT | `/reportes/:id/cerrar` | — |

**Comunicación**
| Método | Ruta | Body |
|---|---|---|
| GET | `/mensajes` (`?desde=<id>` sólo los nuevos) | — |
| POST | `/mensajes` | `{ "remitente": "M-01", "contenido": "En camino", "tipo": "normal" }` |

Cada servicio tiene además `GET /<servicio>/salud`, que dice si está activo y conectado a la base.

### Contrato JSON (igual en los 3)

```json
{ "ok": true, "data": { ... } }
{ "ok": false, "error": { "codigo": "UNIDAD_NO_DISPONIBLE", "mensaje": "La unidad M-01 está \"en_ruta\" y no puede asignarse" } }
```
Códigos HTTP: `200` · `201` creado · `400` datos inválidos · `404` no existe · `409` conflicto · `500` error de base de datos · `503` servicio fuera de línea.

Para probarlos: importa `docs/coleccion-postman.json` en Postman o Thunder Client (ya trae la URL y la llave como variables).

---

## 2. Arquitectura

```mermaid
flowchart LR
    FE["🖥️ Página web<br/>GitHub Pages<br/>index.html + app.js (Leaflet)"]
    subgraph SOA["Supabase Edge Functions · REST + JSON"]
        U["🚒 Servicio Unidades y GPS<br/>función: unidades"]
        R["📋 Servicio Reportes<br/>función: reportes"]
        C["📻 Servicio Comunicación<br/>función: mensajes"]
    end
    subgraph BD["Supabase PostgreSQL · RLS activado"]
        DU[("tabla unidades")]
        DR[("tabla reportes")]
        DC[("tabla mensajes")]
    end
    FE -- "GET /unidades cada 2 s<br/>PUT ubicacion / estado" --> U
    FE -- "GET/POST /reportes cada 3 s<br/>PUT /reportes/:id/cerrar" --> R
    FE -- "GET/POST /mensajes cada 3 s" --> C
    R -- "REST: GET /unidades/:id<br/>PUT /unidades/:id/estado" --> U
    U --> DU
    R --> DR
    C --> DC
```

**Comunicación entre servicios:** al crear un incidente, el Servicio de Reportes:
1. Llama por REST a `GET /unidades/:id` para verificar que la máquina exista y esté `disponible`.
2. Llama a `PUT /unidades/:id/estado` con `{ "estado": "en_ruta" }`.
3. Guarda el reporte en **su** tabla. Si el guardado falla, le pide a Unidades regresar la máquina a `disponible` (compensación).

Al cerrar un reporte, Reportes le pide a Unidades que libere la máquina.

**Desacoplamiento:**
- Ningún servicio lee la tabla de otro. Por eso `reportes.unidad_id` **no** tiene llave foránea: la valida el servicio dueño del dato.
- Las tablas tienen **RLS activado y sin políticas**, y los permisos se le quitaron a `anon`: desde el navegador **no** se puede leer la base directamente, sólo a través de los servicios (pruébalo: `GET /rest/v1/unidades` responde 401).
- La página consulta cada servicio por separado (mapa cada 2 s, reportes y chat cada 3 s). Si uno falla, sólo su bloque muestra "fuera de línea" y su indicador se pone en rojo; los otros dos siguen funcionando.

---

## 3. Demo de desacoplamiento (apagar un servicio)

Cada función tiene un interruptor. En Supabase → **Edge Functions → Secrets** agrega:

| Para apagar | Secret | Valor |
|---|---|---|
| Reportes | `APAGAR_REPORTES` | `1` |
| Unidades | `APAGAR_UNIDADES` | `1` |
| Comunicación | `APAGAR_MENSAJES` | `1` |

Con `APAGAR_REPORTES=1`, ese servicio responde `503` a todo: en la página la bitácora muestra "fuera de línea", **pero el mapa y el chat siguen funcionando**. Borra el secret (o ponle `0`) y se recupera solo.

Extra: con `APAGAR_UNIDADES=1`, intenta crear un reporte → Reportes responde `503 SERVICIO_UNIDADES_NO_DISPONIBLE`: maneja la falla de su dependencia sin caerse.

---

## 4. Estructura del repositorio

```
bomberos-soa/
├── index.html, app.js, styles.css   # La página (la publica GitHub Pages)
├── config.js                        # URL de Supabase + llave publishable
├── supabase/
│   ├── schema.sql                   # Tablas, restricciones, seguridad y datos iniciales
│   └── functions/
│       ├── unidades/index.ts        # Servicio de Unidades y GPS
│       ├── reportes/index.ts        # Servicio de Reportes
│       └── mensajes/index.ts        # Servicio de Comunicación
└── docs/                            # diagrama.mmd, coleccion-postman.json
```

## 5. Modelo de datos

| unidades | reportes | mensajes |
|---|---|---|
| id (identity, PK) | id (identity, PK) | id (identity, PK) |
| numero_economico (único) | tipo_incidente (check) | remitente |
| estado (check) | direccion | contenido (≤ 280) |
| lat, lng (rango válido) | notas | tipo (`normal` / `alerta`) |
| actualizado_en | unidad_id (sin FK) | fecha_hora |
| | numero_economico (copia) | |
| | estado (`abierto` / `cerrado`) | |
| | fecha_hora, fecha_cierre | |

---

## 6. Montarlo en otro proyecto de Supabase

1. Crea un proyecto en Supabase.
2. **SQL Editor** → pega `supabase/schema.sql` → **Run** (también sirve para reiniciar la demo).
3. **Edge Functions → Deploy a new function → Via Editor**, una por servicio, con los nombres `unidades`, `reportes` y `mensajes`, pegando el `index.ts` de cada carpeta. En **Settings** de cada función, **desactiva "Verify JWT"**.
   (Con la CLI: `supabase functions deploy unidades --no-verify-jwt`, igual para las otras dos.)
4. En **Settings → API Keys** copia la URL del proyecto y la llave *publishable* y ponlas en `config.js`.
5. Sube el repo a GitHub y activa **Settings → Pages → Deploy from a branch → main / root**.

## 7. Guion sugerido para la exposición

1. Abre la página: los 3 indicadores en verde, las 4 máquinas en el mapa.
2. Crea un reporte con M-01 → pasa a *En ruta* (Reportes habló con Unidades).
3. En Postman, repite el despacho de M-01 → `409 UNIDAD_NO_DISPONIBLE`.
4. *Simular recorrido*: elige M-01, clic en el mapa y el camión se mueve cada 2 s; al llegar pasa a *En escena* y avisa en el chat.
5. Chat: usa los botones rápidos; *Solicitar apoyo* sale en rojo.
6. Pon `APAGAR_REPORTES=1` → la bitácora se cae, el mapa y el chat siguen. Quítalo y regresa.
7. Muestra en Supabase **Table Editor** que los datos están en la base, y que `/rest/v1/unidades` desde fuera da 401.
8. Cierra el reporte → la unidad vuelve a *Disponible*.
