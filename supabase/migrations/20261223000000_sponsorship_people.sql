-- People at each company: the sponsor database.
--
--   sp_companies ──< sp_people          name, role, email, phone, notes; one "main contact"
--   sp_prospects >── sp_people          person_id: who the team talks to for that event
--
-- Typed by the team in the portal; never sent to Claude (like the old contact
-- fields). Published contacts stay in fact sheets (public_contacts + source_url).
--
-- The old per-event contact_name / contact_email / contact_phone are copied into
-- people once, de-duplicated per company by email, then phone, then name. They
-- are kept, unused, until a later migration drops them. Notes stay on the
-- prospect: they are about that event.

create table sp_people (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references sp_companies(id),
  name        text not null default '' check (length(name) <= 200),
  role        text not null default '' check (length(role) <= 120),
  email       text not null default '' check (length(email) <= 200),
  phone       text not null default '' check (length(phone) <= 60),
  notes       text not null default '' check (length(notes) <= 2000),
  is_main     boolean not null default false,
  added_by    text references sp_users(email) on update cascade,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  removed_at  timestamptz,
  removed_by  text references sp_users(email) on update cascade,
  check (name <> '' or email <> '' or phone <> '')
);
create index sp_people_company on sp_people (company_id);
-- One main contact per company among the people not removed.
create unique index sp_people_one_main on sp_people (company_id) where is_main and removed_at is null;

alter table sp_people enable row level security;
revoke all on table sp_people from anon, authenticated;

alter table sp_prospects add column person_id uuid references sp_people(id);
create index sp_prospects_person on sp_prospects (person_id);

-- Copies old per-event contacts into people. Safe to run again: prospects that
-- already point at a person are skipped. Returns how many prospects were linked.
create or replace function sp_copy_contacts_to_people() returns integer
language plpgsql set search_path = public as $$
declare
  p record;
  found uuid;
  e text; ph text; n text;
  linked integer := 0;
begin
  for p in
    select id, company_id, owner_email, contact_name, contact_email, contact_phone
    from sp_prospects
    where person_id is null
      and (btrim(contact_name) <> '' or btrim(contact_email) <> '' or btrim(contact_phone) <> '')
    order by created_at, id
  loop
    e  := lower(btrim(p.contact_email));
    ph := regexp_replace(p.contact_phone, '\D', '', 'g');
    n  := lower(regexp_replace(btrim(p.contact_name), '\s+', ' ', 'g'));
    found := null;
    if e <> '' then
      select id into found from sp_people
      where company_id = p.company_id and removed_at is null and lower(btrim(email)) = e
      order by created_at limit 1;
    end if;
    if found is null and ph <> '' then
      select id into found from sp_people
      where company_id = p.company_id and removed_at is null and regexp_replace(phone, '\D', '', 'g') = ph
      order by created_at limit 1;
    end if;
    if found is null and n <> '' then
      select id into found from sp_people
      where company_id = p.company_id and removed_at is null
        and lower(regexp_replace(btrim(name), '\s+', ' ', 'g')) = n
      order by created_at limit 1;
    end if;

    if found is null then
      insert into sp_people (company_id, name, email, phone, is_main, added_by)
      values (p.company_id, btrim(p.contact_name), btrim(p.contact_email), btrim(p.contact_phone),
              not exists (select 1 from sp_people x where x.company_id = p.company_id and x.is_main and x.removed_at is null),
              p.owner_email)
      returning id into found;
    else
      -- Fill in what the person was missing; never overwrite.
      update sp_people set
        name  = case when name  = '' then btrim(p.contact_name)  else name  end,
        email = case when email = '' then btrim(p.contact_email) else email end,
        phone = case when phone = '' then btrim(p.contact_phone) else phone end
      where id = found;
    end if;

    update sp_prospects set person_id = found where id = p.id;
    linked := linked + 1;
  end loop;
  return linked;
end $$;
revoke all on function sp_copy_contacts_to_people() from public, anon, authenticated;

select sp_copy_contacts_to_people();
