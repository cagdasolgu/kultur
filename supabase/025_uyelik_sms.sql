-- 025: Personelin vatandaş adına üyelik açması, SMS ile şifre belirleme bağlantısı
-- Telefonla açılan üyeliklerde giriş e-postası "05xxxxxxxxx@telefon.invalid" biçimindedir
-- (gerçek bir adres değildir; e-posta gönderilmez). Vatandaş telefon numarası + şifre ile girer.
-- SMS'ler sms_outbox'a yazılır; Edge Function "uyelik" Dataport ile gönderir
-- (Dataport bilgileri Edge Function gizli değişkenlerindedir; yoksa SMS bekler, bağlantı personele gösterilir).

-- Katılımcı üyeliğe çevrildiğinde bağlı üye
alter table public.participants add column if not exists user_id uuid references public.profiles(id) on delete set null;
create unique index if not exists participants_user_idx on public.participants(user_id) where user_id is not null;

-- Profili personel açtıysa
alter table public.profiles add column if not exists created_by_staff uuid references auth.users(id) on delete set null;

-- SMS kuyruğu
create table if not exists public.sms_outbox (
  id          bigint generated always as identity primary key,
  phone       text not null check (phone ~ '^05\d{9}$'),
  body        text not null check (char_length(body) <= 480),
  kind        text not null default 'sifre' check (kind in ('sifre','bilgi')),
  status      text not null default 'bekliyor' check (status in ('bekliyor','gonderildi','hata')),
  error       text,
  provider_ref text,
  user_id     uuid references auth.users(id) on delete set null,
  created_by  uuid references auth.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  sent_at     timestamptz
);
create index if not exists sms_outbox_phone_idx on public.sms_outbox(phone, created_at desc);
alter table public.sms_outbox enable row level security;
create policy sms_outbox_read on public.sms_outbox for select using ((select public.is_admin()));

-- Şifre belirleme bağlantıları (yalnız Edge Function erişir; özet saklanır)
create table if not exists public.password_tokens (
  token_hash  text primary key,
  user_id     uuid not null references auth.users(id) on delete cascade,
  expires_at  timestamptz not null,
  used_at     timestamptz,
  created_by  uuid references auth.users(id) on delete set null,
  created_at  timestamptz not null default now()
);
alter table public.password_tokens enable row level security;   -- politika yok: istemciden erişilemez

-- Personel kaydı: katılımcı üyeyse kayıt üyenin hesabına yazılır (vatandaş Hesabım'da görür)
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
    select * into cur from public.registrations where workshop_id = p_workshop_id and user_id = pt.user_id and dependent_id is null;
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
    insert into public.registrations (workshop_id, user_id, note, status, terms_accepted_at)
    values (p_workshop_id, pt.user_id, nullif(trim(p_note),''), st, now());
  else
    insert into public.registrations (workshop_id, participant_id, note, status, terms_accepted_at)
    values (p_workshop_id, p_participant_id, nullif(trim(p_note),''), st, now());
  end if;
  return st;
end;
$$;
revoke execute on function public.staff_register(bigint, bigint, text) from public, anon;
grant execute on function public.staff_register(bigint, bigint, text) to authenticated;

-- Personel, katılımcının bağlı üyesinin profilini görebilsin
drop policy profiles_read on public.profiles;
create policy profiles_read on public.profiles for select using (
  id = (select auth.uid()) or (select public.is_admin())
  or ((select public.is_staff()) and (
        exists (select 1 from public.registrations r where r.user_id = profiles.id and public.can_manage_workshop(r.workshop_id))
     or exists (select 1 from public.participants pt where pt.user_id = profiles.id and public.can_manage_dept(pt.department_id)))));
