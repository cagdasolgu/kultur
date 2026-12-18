-- 035: Salon Takip Çizelgesi'nde sahne bazında yetki
-- Genel yönetici her sahneye yetki verebilir. Sahne yetkilisi yalnız yetkili olduğu sahnelerde (ve "Dış İşler" yetkisi
-- varsa salon dışı kayıtlarda) kayıt ekler, değiştirir, siler; çizelgenin geri kalanını yalnız görüntüler.
-- Yetkili olmak için yönetim paneli personeli olmak gerekmez: yalnız Salon Takip Çizelgesi bölümünü görür.

create table public.hall_editors (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users(id) on delete cascade,
  room_id    bigint references public.rooms(id) on delete cascade,      -- null = Dış İşler / salon dışı kayıtlar
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index hall_editors_uq on public.hall_editors(user_id, coalesce(room_id, 0));
create index hall_editors_room_idx on public.hall_editors(room_id);
create index hall_editors_cby_idx on public.hall_editors(created_by);
alter table public.hall_editors enable row level security;
create policy "he_read" on public.hall_editors for select using (user_id = (select auth.uid()) or (select public.is_admin()));

create or replace function public.is_hall_editor() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_admin() or exists (select 1 from public.hall_editors where user_id = auth.uid());
$$;
create or replace function public.can_edit_hall(p_room bigint) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_admin() or exists (select 1 from public.hall_editors where user_id = auth.uid() and room_id is not distinct from p_room);
$$;
revoke execute on function public.is_hall_editor() from public, anon;
revoke execute on function public.can_edit_hall(bigint) from public, anon;
grant execute on function public.is_hall_editor() to authenticated;
grant execute on function public.can_edit_hall(bigint) to authenticated;

-- Çizelge: sahne yetkilileri tümünü görür, yalnız kendi sahnelerinde yazar (genel yönetici politikası aynen kalır)
create policy "ha_editor_sel" on public.hall_allocs for select using ((select public.is_hall_editor()));
create policy "ha_editor_ins" on public.hall_allocs for insert with check (public.can_edit_hall(room_id));
create policy "ha_editor_upd" on public.hall_allocs for update using (public.can_edit_hall(room_id)) with check (public.can_edit_hall(room_id));
create policy "ha_editor_del" on public.hall_allocs for delete using (public.can_edit_hall(room_id));
create policy "hat_editor_sel" on public.hall_alloc_types for select using ((select public.is_hall_editor()));
create policy "hal_editor_sel" on public.hall_alloc_log for select using ((select public.is_hall_editor()));

-- Yetki listesi / verme / kaldırma (genel yönetici)
create or replace function public.hall_editor_list()
returns table(id bigint, user_id uuid, room_id bigint, full_name text, login text, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Yetkiniz yok.'; end if;
  return query
    select h.id, h.user_id, h.room_id,
           coalesce(nullif(trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')), ''), split_part(u.email::text, '@', 1)),
           case when u.email like '%@telefon.invalid' then split_part(u.email::text, '@', 1) else u.email::text end, h.created_at
    from public.hall_editors h join auth.users u on u.id = h.user_id left join public.profiles p on p.id = h.user_id
    order by h.room_id nulls first, 4;
end $$;
create or replace function public.hall_editor_add(p_login text, p_room bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid; em text := lower(trim(p_login)); ph text := regexp_replace(p_login, '\D', '', 'g');
begin
  if not public.is_admin() then raise exception 'Yetkiniz yok.'; end if;
  if p_room is not null and not exists (select 1 from public.rooms where id = p_room) then raise exception 'Sahne bulunamadı.'; end if;
  if em !~ '@' and ph ~ '^0?5\d{9}$' then em := '0' || right(ph, 10) || '@telefon.invalid'; end if;
  select id into uid from auth.users where lower(email) = em;
  if uid is null then raise exception 'Bu e-posta ya da cep telefonu ile kayıtlı bir üye bulunamadı. Kişinin önce siteden üye olması gerekir.'; end if;
  insert into public.hall_editors(user_id, room_id) values (uid, p_room) on conflict do nothing;
end $$;
create or replace function public.hall_editor_remove(p_id bigint)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Yetkiniz yok.'; end if;
  delete from public.hall_editors where id = p_id;
end $$;
revoke execute on function public.hall_editor_list() from public, anon;
revoke execute on function public.hall_editor_add(text, bigint) from public, anon;
revoke execute on function public.hall_editor_remove(bigint) from public, anon;
grant execute on function public.hall_editor_list() to authenticated;
grant execute on function public.hall_editor_add(text, bigint) to authenticated;
grant execute on function public.hall_editor_remove(bigint) to authenticated;

-- Personel ve Yetkiler listesinde "Salon Takip (sahne)" olarak görünür; oradan kaldırılınca tüm sahne yetkileri silinir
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
    update public.tech_staff set is_active = false, is_lead = false where user_id = p_user_id;
  elsif p_role = 'salon' then
    delete from public.hall_editors where user_id = p_user_id;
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
    union all
    select h.user_id, u.email::text, coalesce(nullif(trim(p.first_name || ' ' || p.last_name), ''), u.email::text), 'salon'::text, min(h.created_at), null::bigint,
           string_agg(coalesce(r.name || ' — ' || v.name, 'Dış İşler'), ', ' order by r.id nulls first)
      from public.hall_editors h join auth.users u on u.id = h.user_id left join public.profiles p on p.id = h.user_id
      left join public.rooms r on r.id = h.room_id left join public.venues v on v.id = r.venue_id
      group by h.user_id, u.email, p.first_name, p.last_name
    order by 4, 3;
end;
$$;
