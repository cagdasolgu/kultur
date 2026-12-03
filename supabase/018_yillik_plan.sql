-- =====================================================================
-- 018: Yıllık etkinlik planı
-- 017'den SONRA çalıştırılır.
--   Müdürlüğün yıllık etkinlik planlaması (kalite dokümanı H3.01.F01 "Etkinlik Programı").
--   Kayıtlar ay ay görüntülenir; her ay, dokümanın Excel şablonuyla (assets/sablon/etkinlik-programi.xlsx)
--   tarayıcıda doldurulup indirilir. Yalnız yönetim görür.
-- =====================================================================
create table public.plan_items (
  id          bigint generated always as identity primary key,
  plan_date   date not null,
  end_date    date,
  time_text   text check (time_text is null or length(time_text) <= 40),       -- ör. 19.00 ya da 10.00-17.00
  title       text not null check (length(title) between 2 and 200),           -- ETKİNLİĞİN ADI
  place       text check (place is null or length(place) <= 200),              -- ETKİNLİĞİN YAPILACAĞI ALAN
  office      text check (office is null or length(office) <= 120),           -- SORUMLU BÜRO
  notes       text check (notes is null or length(notes) <= 1000),            -- AÇIKLAMALAR
  status      text not null default 'planlandi' check (status in ('planlandi', 'gerceklesti', 'ertelendi', 'iptal')),
  created_by  uuid default auth.uid() references auth.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_by  uuid default auth.uid() references auth.users(id) on delete set null,
  updated_at  timestamptz not null default now(),
  check (end_date is null or end_date >= plan_date),
  check (end_date is null or end_date - plan_date <= 366)
);
create index plan_items_date_idx on public.plan_items(plan_date);
create index plan_items_cby_idx on public.plan_items(created_by);
create index plan_items_uby_idx on public.plan_items(updated_by);

create or replace function public.plan_items_touch()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  return new;
end $$;
create trigger plan_items_touch before update on public.plan_items for each row execute function public.plan_items_touch();
revoke execute on function public.plan_items_touch() from public, anon, authenticated;

alter table public.plan_items enable row level security;
create policy "plan_items_admin" on public.plan_items for all using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on public.plan_items from anon;
grant select, insert, update, delete on public.plan_items to authenticated;
