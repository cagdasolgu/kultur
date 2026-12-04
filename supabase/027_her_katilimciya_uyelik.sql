-- 027: Personelin eklediği her katılımcı için üyelik açılır
-- * Yetişkin: kendi telefonu ve T.C. kimlik no ile üyelik
-- * Çocuk (18 yaş altı): velinin üyeliği (veli T.C. kimlik no ile bulunur ya da açılır) + velinin hesabında "çocuk" kaydı
-- participants.dependent_id: çocuk kaydının velinin hesabındaki karşılığı. Aynı kişi farklı birimlerde ayrı katılımcı satırı olabilir.

alter table public.participants add column if not exists guardian_tc text check (guardian_tc is null or public.tc_valid(guardian_tc));
alter table public.participants add column if not exists dependent_id bigint references public.dependents(id) on delete set null;

drop index if exists public.participants_user_idx;
create unique index if not exists participants_dept_user_idx on public.participants(department_id, user_id)
  where user_id is not null and dependent_id is null;
create unique index if not exists participants_dept_dep_idx on public.participants(department_id, dependent_id)
  where dependent_id is not null;

-- Personel kaydı: üyeliği açılmış katılımcının kaydı üyenin (çocuksa velinin hesabındaki çocuğun) adına yazılır
create or replace function public.staff_register(p_workshop_id bigint, p_participant_id bigint, p_note text default null)
 returns text language plpgsql security definer set search_path to '' as $$
declare w public.workshops; pt public.participants; cur public.registrations; taken int; st text;
begin
  if not public.can_manage_workshop(p_workshop_id) then raise exception 'Bu döneme kayıt yetkiniz yok.'; end if;
  if char_length(coalesce(p_note,'')) > 500 then raise exception 'Not en fazla 500 karakter olabilir.'; end if;
  select * into w from public.workshops where id = p_workshop_id for update;
  if not found then raise exception 'Dönem bulunamadı.'; end if;
  select * into pt from public.participants where id = p_participant_id;
  if not found or not public.can_manage_dept(pt.department_id) then raise exception 'Katılımcı bulunamadı.'; end if;
  if pt.consent_at is null then raise exception 'Katılımcının KVKK onayı alınmamış.'; end if;

  if pt.user_id is not null then
    select * into cur from public.registrations
     where workshop_id = p_workshop_id and user_id = pt.user_id and dependent_id is not distinct from pt.dependent_id;
  else
    select * into cur from public.registrations where workshop_id = p_workshop_id and participant_id = p_participant_id;
  end if;
  if cur.id is not null and cur.status <> 'iptal' then raise exception 'Bu katılımcı bu döneme zaten kayıtlı.'; end if;
  if cur.id is not null and cur.cancel_reason = 'devamsizlik' then
    raise exception 'Bu katılımcının kaydı devamsızlık nedeniyle iptal edildi; yeniden kayıt olunamaz.';
  end if;

  select count(*) into taken from public.registrations where workshop_id = p_workshop_id and status = 'kayitli';
  st := case when taken < w.capacity then 'kayitli' else 'yedek' end;
  if cur.id is not null then
    update public.registrations set status = st, note = nullif(trim(p_note),''), cancel_reason = null, cancelled_at = null,
           created_at = now(), updated_at = now() where id = cur.id;
  elsif pt.user_id is not null then
    insert into public.registrations (workshop_id, user_id, dependent_id, note, status, terms_accepted_at)
    values (p_workshop_id, pt.user_id, pt.dependent_id, nullif(trim(p_note),''), st, now());
  else
    insert into public.registrations (workshop_id, participant_id, note, status, terms_accepted_at)
    values (p_workshop_id, p_participant_id, nullif(trim(p_note),''), st, now());
  end if;
  return st;
end;
$$;
revoke execute on function public.staff_register(bigint, bigint, text) from public, anon;
grant execute on function public.staff_register(bigint, bigint, text) to authenticated;

-- Personel, kendi birimindeki katılımcının velisinin hesabındaki çocuk kaydını görebilsin
drop policy dependents_read on public.dependents;
create policy dependents_read on public.dependents for select using (
  parent_id = (select auth.uid()) or (select public.is_admin())
  or ((select public.is_staff()) and (
        exists (select 1 from public.registrations r where r.dependent_id = dependents.id and public.can_manage_workshop(r.workshop_id))
     or exists (select 1 from public.participants pt where pt.dependent_id = dependents.id and public.can_manage_dept(pt.department_id)))));
