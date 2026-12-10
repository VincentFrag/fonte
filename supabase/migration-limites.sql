-- Fonte : limites de taille sur les données envoyées (sécurité).
-- À exécuter une fois dans Supabase > SQL Editor > New query > Run.
-- Inutile pour une nouvelle installation : supabase/schema.sql contient déjà ces limites.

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
