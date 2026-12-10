-- =====================================================================
--  Fonte : schéma Supabase
--  À coller en entier dans Supabase > SQL Editor > New query > Run.
--  Le script ne supprime rien et peut être relancé sans risque.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Tables, avec la sécurité au niveau des lignes (RLS) activée
--    juste après chaque création.
--    user_id    : propriétaire de la ligne
--    updated_at : dernière modification côté appareil
--    synced_at  : horodatage serveur, sert de curseur de synchronisation
--    deleted    : suppression logique, pour propager les suppressions
-- ---------------------------------------------------------------------

create table if not exists public.exercises (
  id          uuid primary key,
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name        text not null,
  muscle      text,
  equipment   text,
  increment   numeric,
  bar_weight  numeric,
  video_url   text,
  notes       text,
  updated_at  timestamptz not null default now(),
  deleted     boolean not null default false,
  synced_at   timestamptz not null default now()
);
alter table public.exercises enable row level security;
alter table public.exercises add column if not exists bar_weight numeric; -- ajout version 1.1
alter table public.exercises add column if not exists video_url text;    -- ajout version 1.5

create table if not exists public.templates (
  id          uuid primary key,
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name        text not null,
  position    integer,
  items       jsonb not null default '[]'::jsonb,
  notes       text,
  updated_at  timestamptz not null default now(),
  deleted     boolean not null default false,
  synced_at   timestamptz not null default now()
);
alter table public.templates enable row level security;

create table if not exists public.workouts (
  id           uuid primary key,
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  template_id  uuid,
  name         text,
  started_at   timestamptz not null,
  ended_at     timestamptz,
  notes        text,
  items        jsonb not null default '[]'::jsonb,
  updated_at   timestamptz not null default now(),
  deleted      boolean not null default false,
  synced_at    timestamptz not null default now()
);
alter table public.workouts enable row level security;

create table if not exists public.bodyweights (
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  day         date not null,
  weight      numeric,
  updated_at  timestamptz not null default now(),
  deleted     boolean not null default false,
  synced_at   timestamptz not null default now(),
  primary key (user_id, day)
);
alter table public.bodyweights enable row level security;

-- Index pour la synchronisation (lecture des lignes modifiées depuis X)
create index if not exists exercises_sync_idx   on public.exercises   (user_id, synced_at);
create index if not exists templates_sync_idx   on public.templates   (user_id, synced_at);
create index if not exists workouts_sync_idx    on public.workouts    (user_id, synced_at);
create index if not exists bodyweights_sync_idx on public.bodyweights (user_id, synced_at);

-- ---------------------------------------------------------------------
-- 2. Règles d'accès : chaque utilisateur connecté ne lit et n'écrit
--    que ses propres lignes. Aucune règle pour les visiteurs non
--    connectés (rôle anon) : ils n'ont accès à rien.
--    (Postgres n'a pas de « create or replace policy » : chaque règle
--    n'est créée que si elle n'existe pas encore.)
-- ---------------------------------------------------------------------

do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'exercises' and policyname = 'Mes lignes uniquement') then
    create policy "Mes lignes uniquement" on public.exercises for all to authenticated
      using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'templates' and policyname = 'Mes lignes uniquement') then
    create policy "Mes lignes uniquement" on public.templates for all to authenticated
      using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'workouts' and policyname = 'Mes lignes uniquement') then
    create policy "Mes lignes uniquement" on public.workouts for all to authenticated
      using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'bodyweights' and policyname = 'Mes lignes uniquement') then
    create policy "Mes lignes uniquement" on public.bodyweights for all to authenticated
      using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
  end if;
end;
$$;

grant select, insert, update, delete on public.exercises   to authenticated;
grant select, insert, update, delete on public.templates   to authenticated;
grant select, insert, update, delete on public.workouts    to authenticated;
grant select, insert, update, delete on public.bodyweights to authenticated;

-- ---------------------------------------------------------------------
-- 3. Trigger de synchronisation
--    - pose synced_at à l'heure du serveur à chaque écriture
--    - « la dernière modification gagne » : une version plus ancienne
--      envoyée par un appareil resté hors ligne n'écrase pas une version
--      plus récente déjà enregistrée
-- ---------------------------------------------------------------------

create or replace function public.fonte_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.updated_at < old.updated_at then
    return null; -- on garde la version existante, plus récente
  end if;
  new.synced_at := clock_timestamp();
  return new;
end;
$$;

create or replace trigger fonte_before_write before insert or update on public.exercises
  for each row execute function public.fonte_before_write();
create or replace trigger fonte_before_write before insert or update on public.templates
  for each row execute function public.fonte_before_write();
create or replace trigger fonte_before_write before insert or update on public.workouts
  for each row execute function public.fonte_before_write();
create or replace trigger fonte_before_write before insert or update on public.bodyweights
  for each row execute function public.fonte_before_write();

-- ---------------------------------------------------------------------
-- 3 bis. Mensurations et réglages synchronisés (ajout version 1.8)
-- ---------------------------------------------------------------------

create table if not exists public.measurements (
  id          text not null check (char_length(id) <= 64),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  day         date not null,
  site        text not null,
  value       numeric,
  updated_at  timestamptz not null default now(),
  deleted     boolean not null default false,
  synced_at   timestamptz not null default now(),
  primary key (user_id, id) -- id = « site-jour », unique par personne
);
alter table public.measurements enable row level security;

create table if not exists public.settings (
  id          text not null check (id = 'main'),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  data        jsonb not null default '{}'::jsonb,
  updated_at  timestamptz not null default now(),
  deleted     boolean not null default false,
  synced_at   timestamptz not null default now(),
  primary key (user_id, id)
);
alter table public.settings enable row level security;

create index if not exists measurements_sync_idx on public.measurements (user_id, synced_at);
create index if not exists settings_sync_idx     on public.settings     (user_id, synced_at);

do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'measurements' and policyname = 'Mes lignes uniquement') then
    create policy "Mes lignes uniquement" on public.measurements for all to authenticated
      using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'settings' and policyname = 'Mes lignes uniquement') then
    create policy "Mes lignes uniquement" on public.settings for all to authenticated
      using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
  end if;
end;
$$;

-- Les visiteurs non connectés n'ont accès à rien ; les comptes connectés lisent et écrivent leurs lignes
revoke all on public.measurements from anon;
revoke all on public.settings from anon;
grant select, insert, update, delete on public.measurements to authenticated;
grant select, insert, update, delete on public.settings     to authenticated;

create or replace trigger fonte_before_write before insert or update on public.measurements
  for each row execute function public.fonte_before_write();
create or replace trigger fonte_before_write before insert or update on public.settings
  for each row execute function public.fonte_before_write();


-- ---------------------------------------------------------------------
-- 3 ter. Limites de taille (sécurité)
-- ---------------------------------------------------------------------

-- Limites de taille : empêchent d'envoyer de très gros blocs de données dans la base.
-- Les limites sont très larges par rapport à l'usage normal (une séance pèse environ 3 Ko).
-- Chaque limite n'est ajoutée que si elle n'existe pas encore : le script peut être relancé sans risque.
do $$
declare
  r record;
begin
  for r in select * from (values
    ('workouts',  'workouts_items_size',  'pg_column_size(items) < 65536'),
    ('workouts',  'workouts_notes_size',  'char_length(notes) <= 5000'),
    ('templates', 'templates_items_size', 'pg_column_size(items) < 65536'),
    ('templates', 'templates_notes_size', 'char_length(notes) <= 5000'),
    ('settings',  'settings_data_size',   'pg_column_size(data) < 65536'),
    ('exercises', 'exercises_notes_size', 'char_length(notes) <= 5000'),
    ('exercises', 'exercises_video_size', 'char_length(video_url) <= 2000')
  ) as v(tbl, cname, cond)
  loop
    if to_regclass('public.' || r.tbl) is not null
       and not exists (select 1 from pg_constraint where conname = r.cname and conrelid = to_regclass('public.' || r.tbl)) then
      execute format('alter table public.%I add constraint %I check (%s)', r.tbl, r.cname, r.cond);
    end if;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------
-- 3 quater. Droits minimaux
--    Les comptes connectés gardent seulement lire, ajouter, modifier et
--    supprimer leurs lignes. Une future table n'est ouverte à personne
--    tant qu'on ne lui donne pas de droits explicitement.
-- ---------------------------------------------------------------------

revoke truncate, references, trigger on public.exercises, public.templates, public.workouts, public.bodyweights, public.measurements, public.settings from authenticated;
revoke all on public.exercises, public.templates, public.workouts, public.bodyweights from anon;

alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public revoke execute on functions from anon, authenticated, public;

-- ---------------------------------------------------------------------
-- 4. Vérification : les 6 lignes doivent afficher rls_active = true
--    et regles = 1.
-- ---------------------------------------------------------------------

select c.relname as table_name,
       c.relrowsecurity as rls_active,
       (select count(*) from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) as regles
from pg_class c
where c.relnamespace = 'public'::regnamespace
  and c.relname in ('exercises', 'templates', 'workouts', 'bodyweights', 'measurements', 'settings')
order by c.relname;
