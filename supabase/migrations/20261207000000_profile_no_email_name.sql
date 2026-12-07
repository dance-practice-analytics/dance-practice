-- Data minimisation (NFR privacy): a new profile no longer copies the part of the email
-- before the @ into display_name (it is often the person's real name; participants are
-- identified by codes only). The name stays null until the dancer chooses one in
-- Settings. The app already treated that default as "no name" (chosenName in
-- src/v2/format.ts), so nothing on screen changes.

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, owner_id, display_name)
  values (new.id, new.id, nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''));
  return new;
end $$;

-- Existing rows that still hold the old default (never chosen by the dancer).
update public.profiles p
   set display_name = null
  from auth.users u
 where u.id = p.id
   and p.display_name = split_part(u.email, '@', 1);
