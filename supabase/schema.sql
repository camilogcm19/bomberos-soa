-- =====================================================================
--  PROYECTO BOMBEROS SOA - Base de datos en Supabase (PostgreSQL)
--  Ejecutar completo en Supabase > SQL Editor > Run.
--  Si las tablas ya existen, las borra y las vuelve a crear con los
--  datos iniciales (útil para reiniciar la demo).
--
--  Diseño SOA:
--   - Cada tabla pertenece a UN servicio (Edge Function):
--       unidades  -> función "unidades"
--       reportes  -> función "reportes"
--       mensajes  -> función "mensajes" (Servicio de Comunicación)
--   - RLS activado y SIN políticas: nadie entra a las tablas desde
--     fuera (ni el navegador). Sólo los servicios, desde el servidor.
--   - reportes.unidad_id NO tiene FOREIGN KEY a unidades: la validación
--     la hace el Servicio de Unidades por REST (desacoplamiento).
-- =====================================================================

drop table if exists public.mensajes;
drop table if exists public.reportes;
drop table if exists public.unidades;

-- ---------- Servicio de Unidades y GPS ----------
create table public.unidades (
    id                bigint generated always as identity primary key,
    numero_economico  varchar(20)       not null unique,
    estado            varchar(15)       not null default 'disponible'
                      check (estado in ('disponible', 'en_ruta', 'en_escena')),
    lat               double precision  not null check (lat between -90 and 90),
    lng               double precision  not null check (lng between -180 and 180),
    actualizado_en    timestamptz       not null default now()
);

-- ---------- Servicio de Reportes (Bitácora) ----------
create table public.reportes (
    id                bigint generated always as identity primary key,
    tipo_incidente    varchar(20)   not null
                      check (tipo_incidente in ('incendio', 'accidente_vial', 'rescate', 'fuga_gas', 'inundacion', 'otro')),
    direccion         varchar(150)  not null check (length(trim(direccion)) > 0),
    notas             varchar(300)  not null default '',
    unidad_id         bigint        not null,      -- sin FK a propósito
    numero_economico  varchar(20)   not null,      -- copia para mostrar
    estado            varchar(10)   not null default 'abierto' check (estado in ('abierto', 'cerrado')),
    fecha_hora        timestamptz   not null default now(),
    fecha_cierre      timestamptz,
    constraint ck_reportes_cierre check (
        (estado = 'abierto' and fecha_cierre is null) or (estado = 'cerrado' and fecha_cierre is not null))
);
create index ix_reportes_estado on public.reportes (estado, fecha_hora desc);

-- ---------- Servicio de Comunicación ----------
create table public.mensajes (
    id          bigint generated always as identity primary key,
    remitente   varchar(30)   not null,
    contenido   varchar(280)  not null check (length(trim(contenido)) > 0),
    tipo        varchar(10)   not null default 'normal' check (tipo in ('normal', 'alerta')),
    fecha_hora  timestamptz   not null default now()
);

-- ---------- Seguridad: sólo los servicios acceden ----------
alter table public.unidades enable row level security;
alter table public.reportes enable row level security;
alter table public.mensajes enable row level security;

revoke all on public.unidades, public.reportes, public.mensajes from anon, authenticated;
grant select, insert, update on public.unidades, public.reportes, public.mensajes to service_role;
grant usage, select on all sequences in schema public to service_role;

-- ---------- Datos iniciales (Guasave, Sinaloa) ----------
insert into public.unidades (numero_economico, estado, lat, lng) values
    ('M-01',       'disponible', 25.5675, -108.4686),
    ('M-02',       'disponible', 25.5702, -108.4631),
    ('Pipa-01',    'disponible', 25.5648, -108.4722),
    ('Rescate-01', 'disponible', 25.5731, -108.4705);

insert into public.reportes (tipo_incidente, direccion, notas, unidad_id, numero_economico, estado, fecha_hora, fecha_cierre) values
    ('accidente_vial', 'Carretera Guasave - Los Mochis km 3', 'Choque entre dos vehículos, sin lesionados graves', 1, 'M-01', 'cerrado',
        now() - interval '26 hours', now() - interval '25 hours'),
    ('incendio', 'Lote baldío junto a la Col. Ejidal', 'Quema de maleza controlada', 3, 'Pipa-01', 'cerrado',
        now() - interval '5 hours', now() - interval '4 hours');

insert into public.mensajes (remitente, contenido, tipo) values
    ('Base', 'Canal de comunicación activo.', 'normal');

select 'unidades' as tabla, count(*) as filas from public.unidades
union all select 'reportes', count(*) from public.reportes
union all select 'mensajes', count(*) from public.mensajes;
