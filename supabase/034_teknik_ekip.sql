-- 034: Teknik ekip çalışma programı
-- Teknik elemanlar Salon Takip Çizelgesi kayıtlarına (hall_allocs) ve Yıllık Etkinlik Planı etkinliklerine (plan_items)
-- atanır. Teknik eleman kendi programını ve tüm ekibin takvimini görür (teknik.html); dağıtımı teknik ekip sorumlusu
-- (ve genel yönetici) yapar. Yetkiler Personel ve Yetkiler bölümünden verilir: "teknik" / "teknik_sorumlu".

create table public.tech_staff (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  is_lead    boolean not null default false,                                     -- teknik ekip sorumlusu
  title      text check (title is null or length(title) <= 60),                 -- ör. Ses teknisyeni
  is_active  boolean not null default true,
  created_at timestamptz not null default now()
);

create or replace function public.is_tech() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_admin() or exists (select 1 from public.tech_staff where user_id = auth.uid() and is_active);
$$;
create or replace function public.is_tech_lead() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_admin() or exists (select 1 from public.tech_staff where user_id = auth.uid() and is_active and is_lead);
$$;
revoke execute on function public.is_tech() from public, anon;
revoke execute on function public.is_tech_lead() from public, anon;
grant execute on function public.is_tech() to authenticated;
grant execute on function public.is_tech_lead() to authenticated;

alter table public.tech_staff enable row level security;
create policy "ts_read" on public.tech_staff for select using ((select public.is_tech()));
create policy "ts_lead_upd" on public.tech_staff for update using ((select public.is_tech_lead())) with check ((select public.is_tech_lead()));

-- Görev atamaları
create table public.tech_assignments (
  id           bigint generated always as identity primary key,
  user_id      uuid not null references public.tech_staff(user_id) on delete cascade,
  alloc_id     bigint references public.hall_allocs(id) on delete cascade,
  plan_item_id bigint references public.plan_items(id) on delete cascade,
  starts_at    timestamptz not null,                                             -- işe geliş (kurulum dahil)
  ends_at      timestamptz not null,
  task         text check (task is null or length(task) <= 60),                  -- ör. Ses, Işık, Sahne
  note         text check (note is null or length(note) <= 500),
  created_by   uuid default auth.uid() references auth.users(id) on delete set null,
  created_at   timestamptz not null default now(),
  check (num_nonnulls(alloc_id, plan_item_id) = 1),
  check (ends_at > starts_at and ends_at - starts_at <= interval '2 days')
);
create unique index tech_asg_alloc_uq on public.tech_assignments(user_id, alloc_id) where alloc_id is not null;
create unique index tech_asg_plan_uq on public.tech_assignments(user_id, plan_item_id) where plan_item_id is not null;
create index tech_asg_time_idx on public.tech_assignments(starts_at);
create index tech_asg_alloc_idx on public.tech_assignments(alloc_id);
create index tech_asg_plan_idx on public.tech_assignments(plan_item_id);
create index tech_asg_cby_idx on public.tech_assignments(created_by);

alter table public.tech_assignments enable row level security;
create policy "ta_read" on public.tech_assignments for select using ((select public.is_tech()));
create policy "ta_lead_ins" on public.tech_assignments for insert with check ((select public.is_tech_lead()));
create policy "ta_lead_upd" on public.tech_assignments for update using ((select public.is_tech_lead())) with check ((select public.is_tech_lead()));
create policy "ta_lead_del" on public.tech_assignments for delete using ((select public.is_tech_lead()));

-- Ekip listesi (ad, unvan, telefon) — teknik ekip ve yöneticiler
create or replace function public.tech_team()
returns table(user_id uuid, full_name text, title text, phone text, is_lead boolean, is_active boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_tech() then raise exception 'Yetkiniz yok.'; end if;
  return query
    select t.user_id, coalesce(nullif(trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')), ''), split_part(u.email::text, '@', 1)),
           t.title, coalesce(nullif(p.phone, ''), case when u.email like '%@telefon.invalid' then split_part(u.email::text, '@', 1) end), t.is_lead, t.is_active
    from public.tech_staff t join auth.users u on u.id = t.user_id left join public.profiles p on p.id = t.user_id
    order by t.is_active desc, 2;
end $$;
revoke execute on function public.tech_team() from public, anon;
grant execute on function public.tech_team() to authenticated;

-- Etkinlikler (atanabilir işler): salon takip kayıtları + yıllık plan. Teknik ekibe yalnız işi yapmak için gereken bilgiler.
create or replace function public.tech_events(p_from date, p_to date)
returns table(kind text, id bigint, starts_at timestamptz, ends_at timestamptz, all_day boolean, title text, org_name text,
  place text, type_name text, type_grp text, type_color text, status text, tech_needed boolean, contact_name text, contact_phone text, notes text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_tech() then raise exception 'Yetkiniz yok.'; end if;
  if p_to - p_from > 120 then raise exception 'En fazla 120 günlük aralık.'; end if;
  return query
    select 'alloc'::text, a.id, a.starts_at, a.ends_at, a.all_day, coalesce(a.title, t.name), a.org_name,
           coalesce(r.name || coalesce(' — ' || v.name, ''), a.place), t.name, t.grp, t.color, a.status, a.tech_needed,
           a.contact_name, a.contact_phone, a.notes
    from public.hall_allocs a join public.hall_alloc_types t on t.id = a.type_id
    left join public.rooms r on r.id = a.room_id left join public.venues v on v.id = r.venue_id
    where a.status <> 'iptal' and t.grp <> 'kapali'
      and a.starts_at < ((p_to + 1)::timestamp at time zone 'Europe/Istanbul') and a.ends_at > (p_from::timestamp at time zone 'Europe/Istanbul')
    union all
    select 'plan'::text, pi.id,
           (pi.plan_date + coalesce(replace(substring(pi.time_text from '(\d{1,2}[.:]\d{2})'), '.', ':')::time, time '09:00'))::timestamp at time zone 'Europe/Istanbul',
           (coalesce(pi.end_date, pi.plan_date) + coalesce(replace(substring(pi.time_text from '[-–]\s*(\d{1,2}[.:]\d{2})'), '.', ':')::time, time '23:00'))::timestamp at time zone 'Europe/Istanbul',
           pi.time_text is null, pi.title, o.name, pi.place, 'Yıllık plan', 'plan', '#0f766e', pi.status, null::boolean, null::text, null::text, pi.notes
    from public.plan_items pi left join public.offices o on o.id = pi.office_id
    where pi.status not in ('iptal', 'ertelendi') and pi.plan_date <= p_to and coalesce(pi.end_date, pi.plan_date) >= p_from
    order by 3;
end $$;
revoke execute on function public.tech_events(date, date) from public, anon;
grant execute on function public.tech_events(date, date) to authenticated;

-- Yetki verme / kaldırma / listeleme: teknik ekip rolleri eklenir. Telefonla üye olanlar cep numarasıyla bulunur.
create or replace function public.admin_grant_role(p_email text, p_role text, p_department_id bigint default null)
 returns void language plpgsql security definer set search_path to '' as $$
declare uid uuid; em text := lower(trim(p_email)); ph text := regexp_replace(p_email, '\D', '', 'g');
begin
  if not public.is_admin() then raise exception 'Yetkiniz yok.'; end if;
  if p_role not in ('admin','unit','checker','teknik','teknik_sorumlu') then raise exception 'Geçersiz yetki.'; end if;
  if p_role = 'unit' and (p_department_id is null or not exists (select 1 from public.departments where id = p_department_id)) then
    raise exception 'Birim personeli için müdürlük seçin.';
  end if;
  if em !~ '@' and ph ~ '^0?5\d{9}$' then em := '0' || right(ph, 10) || '@telefon.invalid'; end if;
  select id into uid from auth.users where lower(email) = em;
  if uid is null then raise exception 'Bu e-posta ya da cep telefonu ile kayıtlı bir üye bulunamadı. Personelin önce siteden üye olması gerekir.'; end if;
  if p_role = 'checker' then
    insert into public.checkers(user_id) values (uid) on conflict do nothing;
  elsif p_role in ('teknik', 'teknik_sorumlu') then
    insert into public.tech_staff(user_id, is_lead) values (uid, p_role = 'teknik_sorumlu')
    on conflict (user_id) do update set is_lead = excluded.is_lead, is_active = true;
  else
    if uid = auth.uid() and p_role = 'unit' then raise exception 'Kendi genel yönetici yetkinizi birim yetkisine çeviremezsiniz.'; end if;
    insert into public.admins(user_id, department_id) values (uid, case when p_role = 'unit' then p_department_id end)
    on conflict (user_id) do update set department_id = excluded.department_id;
  end if;
end;
$$;

create or replace function public.admin_revoke_role(p_user_id uuid, p_role text)
 returns void language plpgsql security definer set search_path to '' as $$
begin
  if not public.is_admin() then raise exception 'Yetkiniz yok.'; end if;
  if p_role in ('admin','unit') then
    if p_user_id = auth.uid() then raise exception 'Kendi yönetici yetkinizi kaldıramazsınız.'; end if;
    delete from public.admins where user_id = p_user_id;
  elsif p_role = 'checker' then
    delete from public.checkers where user_id = p_user_id;
  elsif p_role in ('teknik', 'teknik_sorumlu') then
    -- geçmiş atamalar korunur; kişi pasif olur ve programa erişemez
    update public.tech_staff set is_active = false, is_lead = false where user_id = p_user_id;
  end if;
end;
$$;

create or replace function public.admin_list_staff()
 returns table(user_id uuid, email text, full_name text, role text, created_at timestamp with time zone, department_id bigint, department_name text)
 language plpgsql stable security definer set search_path to '' as $$
begin
  if not public.is_admin() then raise exception 'Yetkiniz yok.'; end if;
  return query
    select a.user_id, u.email::text, coalesce(nullif(trim(p.first_name || ' ' || p.last_name), ''), u.email::text),
           case when a.department_id is null then 'admin' else 'unit' end, a.created_at, a.department_id, d.name
      from public.admins a join auth.users u on u.id = a.user_id left join public.profiles p on p.id = a.user_id
      left join public.departments d on d.id = a.department_id
    union all
    select c.user_id, u.email::text, coalesce(nullif(trim(p.first_name || ' ' || p.last_name), ''), u.email::text), 'checker'::text, c.created_at, null::bigint, null::text
      from public.checkers c join auth.users u on u.id = c.user_id left join public.profiles p on p.id = c.user_id
    union all
    select t.user_id, u.email::text, coalesce(nullif(trim(p.first_name || ' ' || p.last_name), ''), u.email::text),
           case when t.is_lead then 'teknik_sorumlu' else 'teknik' end, t.created_at, null::bigint, t.title
      from public.tech_staff t join auth.users u on u.id = t.user_id left join public.profiles p on p.id = t.user_id
      where t.is_active
    order by 4, 3;
end;
$$;
