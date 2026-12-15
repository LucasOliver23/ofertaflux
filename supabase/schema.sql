-- OfertaFlux Etapa 2 — tabelas da automação 24h.
-- Rode no Supabase: SQL Editor -> New query -> cole tudo -> Run.
-- RLS ligado e NENHUMA policy pública: só o servidor (service role) acessa.

create table if not exists public.grupos (
  id text primary key,
  dados jsonb not null,
  atualizado_em timestamptz not null default now()
);

create table if not exists public.ofertas (
  id text primary key,
  chave_dedupe text not null,
  status text not null default 'fila',
  dados jsonb not null,
  criada_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create unique index if not exists ofertas_chave_dedupe_idx on public.ofertas (chave_dedupe);
create index if not exists ofertas_status_idx on public.ofertas (status);

create table if not exists public.envios (
  id text primary key,
  oferta_id text,
  grupo_id text,
  status text not null default 'agendado',
  horario timestamptz not null,
  dados jsonb not null,
  atualizado_em timestamptz not null default now()
);
create index if not exists envios_vencidos_idx on public.envios (status, horario);

create table if not exists public.config_automacao (
  id text primary key,
  dados jsonb not null,
  atualizado_em timestamptz not null default now()
);

create table if not exists public.execucoes (
  id text primary key,
  tipo text not null,
  resumo jsonb not null default '{}'::jsonb,
  criada_em timestamptz not null default now()
);

alter table public.grupos enable row level security;
alter table public.ofertas enable row level security;
alter table public.envios enable row level security;
alter table public.config_automacao enable row level security;
alter table public.execucoes enable row level security;

-- Sem estes grants o PostgREST recusa até a service_role
-- ("permission denied for table ..."). Só service_role recebe acesso.
grant all on public.grupos, public.ofertas, public.envios,
  public.config_automacao, public.execucoes to service_role;
