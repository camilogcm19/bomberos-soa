// =============================================================
//  PANEL WEB CENTRAL - consume 3 servicios independientes.
//  Cada bloque (mapa, reportes, chat) depende SOLO de su servicio,
//  así que si uno se cae, los otros siguen funcionando.
// =============================================================
// La URL y la llave pública del proyecto están en config.js
const FUNCIONES = `${CONFIG.SUPABASE_URL}/functions/v1`;
const API = {
  unidades: FUNCIONES,      // Edge Function "unidades"  -> /unidades...
  reportes: FUNCIONES,      // Edge Function "reportes"  -> /reportes...
  comunicacion: FUNCIONES   // Edge Function "mensajes"  -> /mensajes...
};

const ETIQUETA_ESTADO = { disponible: 'Disponible', en_ruta: 'En ruta', en_escena: 'En escena' };
const ETIQUETA_TIPO = {
  incendio: '🔥 Incendio', accidente_vial: '🚗 Accidente vial', rescate: '🧗 Rescate',
  fuga_gas: '💨 Fuga de gas', inundacion: '🌊 Inundación', otro: '📌 Otro'
};

// ---------- Cliente REST genérico ----------
// Lanza Error con .red=true si el servicio no responde (está apagado).
async function api(servicio, ruta, metodo = 'GET', body) {
  let resp;
  try {
    resp = await fetch(API[servicio] + ruta, {
      method: metodo,
      headers: { apikey: CONFIG.SUPABASE_ANON_KEY, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10000)
    });
  } catch (e) {
    marcarServicio(servicio, false);
    const err = new Error(`Servicio de ${servicio} no disponible`);
    err.red = true;
    throw err;
  }
  let json;
  try { json = await resp.json(); } catch { json = { ok: false, error: { mensaje: `Respuesta inválida (${resp.status})` } }; }
  // 503 = el servicio está apagado (demo de desacoplamiento) o no responde
  const codigo = json?.error?.codigo;
  const caido = (resp.status === 503 && (!codigo || codigo === 'SERVICIO_FUERA_DE_LINEA'))
             || (resp.status === 404 && !codigo); // función borrada o no desplegada
  marcarServicio(servicio, !caido);
  if (caido) {
    const err = new Error(json?.error?.mensaje || `Servicio de ${servicio} no disponible`);
    err.red = true;
    throw err;
  }
  if (!json.ok) throw new Error(json.error?.mensaje || 'Error desconocido');
  return json.data;
}

function marcarServicio(servicio, enLinea) {
  const pill = document.getElementById(`pill-${servicio}`);
  pill.classList.toggle('en-linea', enLinea);
  pill.classList.toggle('fuera', !enLinea);
  const caida = document.getElementById(`caida-${servicio}`);
  if (caida) caida.classList.toggle('visible', !enLinea);
}

const hora = iso => new Date(iso).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });
function el(tag, props = {}, ...hijos) {
  const nodo = Object.assign(document.createElement(tag), props);
  hijos.forEach(h => nodo.append(h));
  return nodo;
}

// Reloj de la barra superior
setInterval(() => {
  document.getElementById('reloj').textContent = new Date().toLocaleTimeString('es-MX');
}, 1000);

// =============================================================
//  BLOQUE 1: MAPA EN VIVO  (Edge Function "unidades")
// =============================================================
const mapa = L.map('mapa').setView([25.5675, -108.4686], 15); // Guasave, Sinaloa
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19, attribution: '&copy; OpenStreetMap'
}).addTo(mapa);

let unidades = [];
const marcadores = {};
let destino = null;          // L.LatLng elegido con clic
let marcadorDestino = null;
let simulacion = null;       // { id, timer }

function iconoUnidad(u) {
  return L.divIcon({
    className: 'icono-unidad',
    html: `<div class="marcador ${u.estado}">🚒 ${u.numero_economico}</div>`,
    iconSize: null, iconAnchor: [20, 12]
  });
}

async function refrescarUnidades() {
  try {
    unidades = await api('unidades', '/unidades');
  } catch (e) {
    return; // se mantiene la última posición conocida
  }
  unidades.forEach(u => {
    if (marcadores[u.id]) {
      marcadores[u.id].setLatLng([u.lat, u.lng]).setIcon(iconoUnidad(u));
    } else {
      marcadores[u.id] = L.marker([u.lat, u.lng], { icon: iconoUnidad(u) }).addTo(mapa);
    }
    marcadores[u.id].bindPopup(`<b>${u.numero_economico}</b><br>${ETIQUETA_ESTADO[u.estado]}<br>${u.lat.toFixed(5)}, ${u.lng.toFixed(5)}`);
  });
  pintarListaUnidades();
  llenarSelects();
}

function pintarListaUnidades() {
  const lista = document.getElementById('lista-unidades');
  lista.replaceChildren(...unidades.map(u => {
    const li = el('li', {}, el('b', { textContent: u.numero_economico }),
      el('span', { className: `estado ${u.estado}`, textContent: ETIQUETA_ESTADO[u.estado] }));
    li.onclick = () => { mapa.setView([u.lat, u.lng], 16); marcadores[u.id].openPopup(); };
    return li;
  }));
}

function llenarSelect(select, opciones, primera) {
  const previo = select.value;
  select.replaceChildren(...(primera ? [primera] : []),
    ...opciones.map(o => el('option', { value: o.value, textContent: o.texto })));
  if ([...select.options].some(o => o.value === previo)) select.value = previo;
}

function llenarSelects() {
  // Simulador: todas las unidades
  llenarSelect(document.getElementById('sim-unidad'),
    unidades.map(u => ({ value: u.id, texto: `${u.numero_economico} (${ETIQUETA_ESTADO[u.estado]})` })));
  // Reportes: sólo disponibles
  const disp = unidades.filter(u => u.estado === 'disponible');
  llenarSelect(document.getElementById('sel-unidad-reporte'),
    disp.map(u => ({ value: u.id, texto: u.numero_economico })),
    disp.length ? null : el('option', { value: '', textContent: 'Sin unidades disponibles' }));
  // Chat: Base + unidades
  llenarSelect(document.getElementById('sel-remitente'),
    unidades.map(u => ({ value: u.numero_economico, texto: u.numero_economico })),
    el('option', { value: 'Base', textContent: 'Base' }));
}

// Clic en el mapa = destino del recorrido
mapa.on('click', e => {
  destino = e.latlng;
  if (marcadorDestino) marcadorDestino.setLatLng(destino);
  else marcadorDestino = L.marker(destino, { title: 'Destino' }).addTo(mapa).bindTooltip('🎯 Destino', { permanent: true, direction: 'top' });
});

// "Simular recorrido": cada 2 s envía coordenadas nuevas al Servicio de Unidades
document.getElementById('btn-simular').onclick = () => {
  const boton = document.getElementById('btn-simular');
  if (simulacion) return detenerSimulacion();

  const id = Number(document.getElementById('sim-unidad').value);
  const unidad = unidades.find(u => u.id === id);
  if (!unidad) return;
  if (!destino) { // destino aleatorio a ~1 km si no se eligió uno
    destino = L.latLng(unidad.lat + (Math.random() - .5) * 0.018, unidad.lng + (Math.random() - .5) * 0.018);
    mapa.fire('click', { latlng: destino });
  }
  boton.textContent = '■ Detener';
  boton.classList.replace('btn-primario', 'btn-peligro');

  const PASO = 0.0009; // ~100 m por actualización
  simulacion = {
    id,
    timer: setInterval(async () => {
      const u = unidades.find(x => x.id === id);
      const dLat = destino.lat - u.lat, dLng = destino.lng - u.lng;
      const dist = Math.hypot(dLat, dLng);
      const llego = dist <= PASO;
      const nueva = llego ? { lat: destino.lat, lng: destino.lng }
                          : { lat: u.lat + dLat / dist * PASO, lng: u.lng + dLng / dist * PASO };
      try {
        const act = await api('unidades', `/unidades/${id}/ubicacion`, 'PUT', nueva);
        Object.assign(u, act);
        marcadores[id].setLatLng([act.lat, act.lng]);
        if (llego) {
          detenerSimulacion();
          if (u.estado === 'en_ruta') {
            await api('unidades', `/unidades/${id}/estado`, 'PUT', { estado: 'en_escena' });
            api('comunicacion', '/mensajes', 'POST',
              { remitente: u.numero_economico, contenido: 'Llegamos a la escena', tipo: 'normal' }).catch(() => {});
          }
          refrescarUnidades();
        }
      } catch (e) { /* si Unidades se cae, el recorrido espera */ }
    }, 2000)
  };
};

function detenerSimulacion() {
  clearInterval(simulacion.timer);
  simulacion = null;
  destino = null;
  if (marcadorDestino) { mapa.removeLayer(marcadorDestino); marcadorDestino = null; }
  const boton = document.getElementById('btn-simular');
  boton.textContent = '▶ Simular recorrido';
  boton.classList.replace('btn-peligro', 'btn-primario');
}

// =============================================================
//  BLOQUE 2: REPORTES / BITÁCORA  (Edge Function "reportes")
// =============================================================
const formReporte = document.getElementById('form-reporte');
const aviso = document.getElementById('aviso-reporte');

function mostrarAviso(texto, tipo) {
  aviso.textContent = texto;
  aviso.className = `aviso ${tipo}`;
  clearTimeout(mostrarAviso.t);
  mostrarAviso.t = setTimeout(() => { aviso.textContent = ''; }, 5000);
}

formReporte.onsubmit = async e => {
  e.preventDefault();
  const datos = new FormData(formReporte);
  const body = {
    tipo_incidente: datos.get('tipo_incidente'),
    direccion: datos.get('direccion'),
    notas: datos.get('notas'),
    unidad_id: Number(datos.get('unidad_id'))
  };
  if (!body.unidad_id) return mostrarAviso('No hay una unidad disponible seleccionada', 'error');
  const boton = formReporte.querySelector('button');
  boton.disabled = true;
  try {
    const r = await api('reportes', '/reportes', 'POST', body);
    mostrarAviso(`Reporte #${r.id} creado · ${r.numero_economico} despachada`, 'exito');
    formReporte.reset();
    refrescarReportes();
    refrescarUnidades();
  } catch (err) {
    mostrarAviso(err.message, 'error');
  } finally {
    boton.disabled = false;
  }
};

async function refrescarReportes() {
  let reportes;
  try {
    reportes = await api('reportes', '/reportes');
  } catch (e) {
    return; // la tabla se queda con lo último que se vio
  }
  const verCerrados = document.getElementById('ver-cerrados').checked;
  const activos = reportes.filter(r => r.estado === 'abierto');
  document.getElementById('contador-activos').textContent = activos.length;
  const lista = verCerrados ? reportes : activos;
  const tbody = document.getElementById('tabla-reportes');

  if (!lista.length) {
    tbody.replaceChildren(el('tr', {}, el('td', { colSpan: 6, className: 'vacio', textContent: 'Sin reportes activos' })));
    return;
  }
  tbody.replaceChildren(...lista.map(r => {
    const accion = r.estado === 'abierto'
      ? el('button', { className: 'btn btn-chico btn-rapido', textContent: 'Cerrar', onclick: () => cerrarReporte(r.id) })
      : el('span', { textContent: 'Cerrado' });
    const direccion = el('td', {}, r.direccion);
    if (r.notas) direccion.append(el('span', { className: 'notas', textContent: r.notas }));
    return el('tr', { className: r.estado },
      el('td', { textContent: r.id }),
      el('td', { textContent: ETIQUETA_TIPO[r.tipo_incidente] || r.tipo_incidente }),
      direccion,
      el('td', { textContent: r.numero_economico }),
      el('td', { textContent: hora(r.fecha_hora) }),
      el('td', {}, accion));
  }));
}

async function cerrarReporte(id) {
  try {
    const r = await api('reportes', `/reportes/${id}/cerrar`, 'PUT');
    mostrarAviso(`Reporte #${id} cerrado${r.unidad_liberada ? ' · unidad liberada' : ''}`, 'exito');
    refrescarReportes();
    refrescarUnidades();
  } catch (err) {
    mostrarAviso(err.message, 'error');
  }
}
document.getElementById('ver-cerrados').onchange = refrescarReportes;

// =============================================================
//  BLOQUE 3: COMUNICACIÓN  (Edge Function "mensajes")
// =============================================================
const chat = document.getElementById('chat');
let ultimoMensajeId = 0;
let ultimoDiaChat = '';

function etiquetaDia(iso) {
  const f = new Date(iso);
  const hoy = new Date();
  const esHoy =
    f.getDate() === hoy.getDate() &&
    f.getMonth() === hoy.getMonth() &&
    f.getFullYear() === hoy.getFullYear();

  if (esHoy) return 'Hoy';
  const d = String(f.getDate()).padStart(2, '0');
  const m = String(f.getMonth() + 1).padStart(2, '0');
  return `${d}/${m}/${f.getFullYear()}`;
}

async function refrescarMensajes() {
  let nuevos;
  try {
    nuevos = await api('comunicacion', `/mensajes?desde=${ultimoMensajeId}`);
  } catch (e) {
    return;
  }
  if (!nuevos.length) return;
  const abajo = ultimoMensajeId === 0 || chat.scrollHeight - chat.scrollTop - chat.clientHeight < 40;
  const yo = document.getElementById('sel-remitente').value;

  nuevos.forEach(m => {
    const f = new Date(m.fecha_hora);
    const claveDia = `${f.getFullYear()}-${f.getMonth()}-${f.getDate()}`;
    if (claveDia !== ultimoDiaChat) {
      chat.append(el('div', { className: 'separador-dia' }, el('span', { textContent: etiquetaDia(m.fecha_hora) })));
      ultimoDiaChat = claveDia;
    }

    chat.append(el('div', { className: `msg ${m.tipo}${m.remitente === yo ? ' propio' : ''}` },
      el('div', { className: 'meta' }, el('b', { textContent: m.remitente }), el('span', { textContent: hora(m.fecha_hora) })),
      el('div', { className: 'cuerpo', textContent: (m.tipo === 'alerta' ? '🆘 ' : '') + m.contenido })));
    ultimoMensajeId = Math.max(ultimoMensajeId, m.id);
  });
  if (abajo) chat.scrollTop = chat.scrollHeight;
}
async function enviarMensaje(contenido, tipo = 'normal') {
  const remitente = document.getElementById('sel-remitente').value || 'Base';
  try {
    await api('comunicacion', '/mensajes', 'POST', { remitente, contenido, tipo });
    refrescarMensajes();
    return true;
  } catch (err) {
    alertaChat(err.message);
    return false;
  }
}

function alertaChat(texto) {
  chat.append(el('div', { className: 'msg alerta' }, el('div', { className: 'cuerpo', textContent: '⚠ ' + texto })));
  chat.scrollTop = chat.scrollHeight;
}

document.getElementById('form-chat').onsubmit = async e => {
  e.preventDefault();
  const input = document.getElementById('txt-mensaje');
  const texto = input.value.trim();
  if (!texto) return;
  if (await enviarMensaje(texto)) input.value = '';
};

// Botones rápidos. Si quien habla es una unidad, también actualiza su estado en el Servicio de Unidades
document.querySelectorAll('.rapidos .btn').forEach(boton => {
  boton.onclick = async () => {
    await enviarMensaje(boton.dataset.texto, boton.dataset.tipo || 'normal');
    const remitente = document.getElementById('sel-remitente').value;
    const unidad = unidades.find(u => u.numero_economico === remitente);
    if (unidad && boton.dataset.estado) {
      api('unidades', `/unidades/${unidad.id}/estado`, 'PUT', { estado: boton.dataset.estado })
        .then(refrescarUnidades).catch(() => {});
    }
  };
});

// =============================================================
//  ARRANQUE: cada bloque consulta su servicio por separado
// =============================================================
refrescarUnidades();
refrescarReportes();
refrescarMensajes();
setInterval(refrescarUnidades, 2000);  // mapa
setInterval(refrescarReportes, 3000);  // bitácora
setInterval(refrescarMensajes, 3000);  // chat
