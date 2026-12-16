-- 033: Salon ücreti tahakkuk ve tahsilat takibi (belediye gelir sistemi entegrasyonu altyapısı)
-- Dış kurumlara verilen ücretli salonlarda, belediye gelir sisteminde tahakkuk kesilip kesilmediği ve ödenip
-- ödenmediği izlenir. Veri üç yoldan gelir:
--   1) tahakkuk-senkron edge function'ı belediye API'sinden çeker (saatlik; gizli değişkenler tanımlanınca çalışır)
--   2) gelir sisteminden alınan Excel/CSV dosyası yönetim panelinden yüklenir (fin_import)
--   3) personel tahsis kaydına elle girer
-- Gelen ham kayıtlar fin_records'ta tutulur; tahakkuk no ya da vergi no + tarih ile tahsislere eşlenir (fin_apply).

-- Tahsis kaydında mali alanlar
alter table public.hall_allocs
  add column payer_tax_no   text check (payer_tax_no is null or payer_tax_no ~ '^[0-9]{10,11}$'),   -- kurumun vergi no (10) / kişinin T.C. no (11)
  add column accrual_no     text check (accrual_no is null or length(accrual_no) <= 40),
  add column accrual_amount numeric(12, 2) check (accrual_amount is null or accrual_amount >= 0),
  add column accrual_date   date,
  add column accrual_due    date,
  add column paid_amount    numeric(12, 2) check (paid_amount is null or paid_amount >= 0),
  add column paid_date      date,
  add column fin_source     text not null default 'manuel' check (fin_source in ('manuel', 'sistem')),
  add column fin_synced_at  timestamptz;
create index hall_allocs_accrual_idx on public.hall_allocs(accrual_no) where accrual_no is not null;
create index hall_allocs_payer_idx on public.hall_allocs(payer_tax_no) where payer_tax_no is not null;

-- Ödeme tamamlanınca "ödeme alındı" otomatik işaretlenir; tahakkuk tutarı varsa ücret alanı boşsa doldurulur
create or replace function public.hall_alloc_fin()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.accrual_amount is not null and new.fee is null then new.fee := new.accrual_amount; end if;
  if coalesce(new.paid_amount, 0) > 0 and new.paid_amount >= coalesce(new.accrual_amount, new.fee, 0) then
    new.payment_done := true;
  end if;
  return new;
end $$;
revoke execute on function public.hall_alloc_fin() from public, anon, authenticated;
create trigger hall_alloc_fin before insert or update on public.hall_allocs
  for each row execute function public.hall_alloc_fin();

-- Gelir sisteminden gelen ham tahakkuk / tahsilat kayıtları
create table public.fin_records (
  id             bigint generated always as identity primary key,
  ext_id         text not null unique check (length(ext_id) between 1 and 80),   -- kaynak sistemdeki kayıt kimliği
  accrual_no     text check (accrual_no is null or length(accrual_no) <= 40),
  payer_tax_no   text check (payer_tax_no is null or length(payer_tax_no) <= 11),
  payer_name     text check (payer_name is null or length(payer_name) <= 200),
  income_code    text check (income_code is null or length(income_code) <= 40),
  description    text check (description is null or length(description) <= 500),
  accrual_amount numeric(12, 2),
  accrual_date   date,
  due_date       date,
  paid_amount    numeric(12, 2) not null default 0,
  paid_date      date,
  src_status     text check (src_status is null or length(src_status) <= 60),
  alloc_id       bigint references public.hall_allocs(id) on delete set null,
  match_method   text check (match_method in ('tahakkuk_no', 'vergi_no_tarih', 'elle')),
  ignored        boolean not null default false,          -- salonla ilgisi olmayan kayıt
  raw            jsonb not null default '{}',
  source         text not null default 'api' check (source in ('api', 'dosya')),
  fetched_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index fin_records_alloc_idx on public.fin_records(alloc_id) where alloc_id is not null;
create index fin_records_accrual_idx on public.fin_records(accrual_no);
create index fin_records_payer_idx on public.fin_records(payer_tax_no);
create index fin_records_open_idx on public.fin_records(accrual_date) where alloc_id is null and not ignored;

create table public.fin_sync_runs (
  id          bigint generated always as identity primary key,
  started_at  timestamptz not null default now(),
  finished_at timestamptz,
  trigger     text not null check (trigger in ('zamanlayici', 'elle', 'dosya')),
  ok          boolean,
  fetched     int not null default 0,
  matched     int not null default 0,
  updated     int not null default 0,
  error       text check (error is null or length(error) <= 1000),
  by_user     uuid default auth.uid() references auth.users(id) on delete set null
);
create index fin_sync_runs_at_idx on public.fin_sync_runs(started_at desc);
create index fin_sync_runs_by_idx on public.fin_sync_runs(by_user);

alter table public.fin_records enable row level security;
alter table public.fin_sync_runs enable row level security;
create policy "fr_admin_read" on public.fin_records for select using ((select public.is_admin()));
create policy "fr_admin_upd"  on public.fin_records for update using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "fs_admin_read" on public.fin_sync_runs for select using ((select public.is_admin()));

-- Eşleştir ve tahsislere yaz. Yönetici ya da servis rolü çağırır.
create or replace function public.fin_apply()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare m int := 0; n int := 0; u int := 0;
begin
  if not (public.is_admin() or (select auth.role()) = 'service_role') then raise exception 'Yetkiniz yok.'; end if;

  -- 1) Tahakkuk numarasıyla
  update public.fin_records f set alloc_id = a.id, match_method = 'tahakkuk_no', updated_at = now()
  from public.hall_allocs a
  where f.alloc_id is null and not f.ignored and f.accrual_no is not null and a.accrual_no = f.accrual_no;
  get diagnostics n = row_count; m := m + n;

  -- 2) Vergi / T.C. no + tarih: etkinlikten 90 gün önce ile 30 gün sonrası arasında kesilmiş tahakkuk, tek aday varsa
  with c as (
    select f.id fid, min(a.id) aid, count(*) k
    from public.fin_records f
    join public.hall_allocs a on a.payer_tax_no = f.payer_tax_no and a.status <> 'iptal' and a.hall_paid is distinct from false
      and coalesce(f.accrual_date, current_date) between (a.starts_at at time zone 'Europe/Istanbul')::date - 90
                                                     and (a.starts_at at time zone 'Europe/Istanbul')::date + 30
      and not exists (select 1 from public.fin_records x where x.alloc_id = a.id and x.id <> f.id)
    where f.alloc_id is null and not f.ignored and f.payer_tax_no is not null
    group by f.id
  )
  update public.fin_records f set alloc_id = c.aid, match_method = 'vergi_no_tarih', updated_at = now()
  from c where c.fid = f.id and c.k = 1;
  get diagnostics n = row_count; m := m + n;

  -- 3) Eşlenen kayıtların toplamlarını tahsislere yaz (yalnız değişenler)
  with s as (
    select alloc_id aid, min(accrual_no) ano, sum(accrual_amount) amt, min(accrual_date) adt, min(due_date) due,
           sum(paid_amount) paid, max(paid_date) pdt
    from public.fin_records where alloc_id is not null and not ignored group by alloc_id
  )
  update public.hall_allocs a set
    accrual_no = coalesce(a.accrual_no, s.ano), accrual_amount = s.amt, accrual_date = s.adt, accrual_due = s.due,
    paid_amount = s.paid, paid_date = s.pdt, fin_source = 'sistem', fin_synced_at = now()
  from s where s.aid = a.id and (a.accrual_amount, a.accrual_date, a.accrual_due, a.paid_amount, a.paid_date, a.fin_source)
    is distinct from (s.amt, s.adt, s.due, s.paid, s.pdt, 'sistem');
  get diagnostics u = row_count;
  return jsonb_build_object('matched', m, 'updated', u);
end $$;
revoke execute on function public.fin_apply() from public, anon;
grant execute on function public.fin_apply() to authenticated, service_role;

-- Excel/CSV'den yükleme (yönetici). rows: [{ext_id, accrual_no, payer_tax_no, payer_name, income_code, description,
--   accrual_amount, accrual_date, due_date, paid_amount, paid_date, src_status}]
create or replace function public.fin_import(p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r jsonb; n int := 0; res jsonb; rid bigint;
begin
  if not public.is_admin() then raise exception 'Yetkiniz yok.'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 5000 then raise exception 'En fazla 5000 satır yüklenebilir.'; end if;
  insert into public.fin_sync_runs (trigger) values ('dosya') returning id into rid;
  for r in select * from jsonb_array_elements(p_rows) loop
    if coalesce(r->>'ext_id', r->>'accrual_no', '') = '' then continue; end if;
    insert into public.fin_records as f (ext_id, accrual_no, payer_tax_no, payer_name, income_code, description, accrual_amount,
      accrual_date, due_date, paid_amount, paid_date, src_status, raw, source)
    values (left(coalesce(nullif(r->>'ext_id', ''), r->>'accrual_no'), 80), left(nullif(r->>'accrual_no', ''), 40),
      nullif(left(regexp_replace(coalesce(r->>'payer_tax_no', ''), '\D', '', 'g'), 11), ''), left(nullif(r->>'payer_name', ''), 200),
      left(nullif(r->>'income_code', ''), 40), left(nullif(r->>'description', ''), 500),
      nullif(r->>'accrual_amount', '')::numeric, nullif(r->>'accrual_date', '')::date, nullif(r->>'due_date', '')::date,
      coalesce(nullif(r->>'paid_amount', '')::numeric, 0), nullif(r->>'paid_date', '')::date, left(nullif(r->>'src_status', ''), 60), r, 'dosya')
    on conflict (ext_id) do update set accrual_no = excluded.accrual_no, payer_tax_no = excluded.payer_tax_no,
      payer_name = excluded.payer_name, income_code = excluded.income_code, description = excluded.description,
      accrual_amount = excluded.accrual_amount, accrual_date = excluded.accrual_date, due_date = excluded.due_date,
      paid_amount = excluded.paid_amount, paid_date = excluded.paid_date, src_status = excluded.src_status,
      raw = excluded.raw, fetched_at = now(), updated_at = now();
    n := n + 1;
  end loop;
  res := public.fin_apply();
  update public.fin_sync_runs set finished_at = now(), ok = true, fetched = n,
    matched = (res->>'matched')::int, updated = (res->>'updated')::int where id = rid;
  return res || jsonb_build_object('fetched', n);
end $$;
revoke execute on function public.fin_import(jsonb) from public, anon;
grant execute on function public.fin_import(jsonb) to authenticated;

-- Elle eşleştir / eşleşmeyi kaldır / ilgisiz işaretle
create or replace function public.fin_match(p_record bigint, p_alloc bigint, p_ignore boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare old_alloc bigint;
begin
  if not public.is_admin() then raise exception 'Yetkiniz yok.'; end if;
  select alloc_id into old_alloc from public.fin_records where id = p_record;
  update public.fin_records set alloc_id = case when p_ignore then null else p_alloc end,
    match_method = case when p_alloc is null or p_ignore then null else 'elle' end, ignored = p_ignore, updated_at = now()
  where id = p_record;
  -- eşleşmesi kalmayan tahsisin sistemden gelen tutarlarını temizle
  if old_alloc is not null and old_alloc is distinct from p_alloc
     and not exists (select 1 from public.fin_records where alloc_id = old_alloc and not ignored) then
    update public.hall_allocs set accrual_amount = null, accrual_date = null, accrual_due = null, paid_amount = null,
      paid_date = null, fin_source = 'manuel', fin_synced_at = null where id = old_alloc and fin_source = 'sistem';
  end if;
  return public.fin_apply();
end $$;
revoke execute on function public.fin_match(bigint, bigint, boolean) from public, anon;
grant execute on function public.fin_match(bigint, bigint, boolean) to authenticated;

-- Saatlik senkron (07:23–20:23 İstanbul). API bilgileri tanımlanana kadar fonksiyon hiçbir şey yapmadan döner.
select cron.schedule('tahakkuk-senkron', '23 4-17 * * *', $cron$
  select net.http_post(
    url := 'https://arhemujgagimxkrpudao.supabase.co/functions/v1/tahakkuk-senkron',
    headers := jsonb_build_object('Content-Type','application/json',
      'x-sync-secret',(select decrypted_secret from vault.decrypted_secrets where name='sanatatolye_sync_secret')),
    body := '{}'::jsonb, timeout_milliseconds := 120000);
$cron$);
