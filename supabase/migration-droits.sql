-- Fonte : droits minimaux dans la base (sécurité).
-- À exécuter une fois dans Supabase > SQL Editor > New query > Run.
-- Retire des droits inutiles aux comptes connectés et fait en sorte qu'une future table
-- ne soit ouverte à personne tant qu'on ne lui donne pas de droits explicitement.
-- Ne supprime aucune donnée et peut être relancé sans risque.

revoke truncate, references, trigger on public.measurements from authenticated;
revoke truncate, references, trigger on public.settings from authenticated;

alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public revoke execute on functions from anon, authenticated, public;
