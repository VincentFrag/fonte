-- Fonte 1.8 : mensurations et réglages synchronisés entre appareils.
-- À exécuter une fois dans Supabase > SQL Editor > New query > Run.
-- Sans ce script, l'app fonctionne normalement : ces deux données restent seulement sur l'appareil.
-- Le script ne supprime rien et peut être relancé sans risque.
-- (Inutile pour une nouvelle installation : supabase/schema.sql contient déjà ces tables.)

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

-- Vérification : les 2 lignes doivent afficher rls_active = true et regles = 1.
select c.relname as table_name,
       c.relrowsecurity as rls_active,
       (select count(*) from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) as regles
from pg_class c
where c.relnamespace = 'public'::regnamespace
  and c.relname in ('measurements', 'settings')
order by c.relname;
