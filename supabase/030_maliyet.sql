-- 030: Etkinlik maliyetleri
-- Her etkinliğe (yıllık plandaki etkinlik ya da atölye dönemi) harcamalar kalem kalem girilir.
-- Etkinlik başına maliyet = kalemlerin toplamı; katılımcı başına = toplam ÷ gerçekten gelen kişi sayısı.
-- Kaynak: dogrudan (doğrudan alım), sozlesme (yıllık sözleşme/ihale payı) → belediye kasasından çıkan;
--         sponsor (sponsor/bağış), kurum_ici (belediyenin kendi salonu, ekipmanı, personeli) → kasadan çıkmaz, toplam değere girer.
-- Satın alma biriminin cevaplarına göre (sözleşme birim fiyatları, muhasebe dökümü) ileride genişletilecek.

create table if not exists public.event_costs (
  id            bigint generated always as identity primary key,
  plan_item_id  bigint references public.plan_items(id) on delete cascade,
  workshop_id   bigint references public.workshops(id) on delete cascade,
  category      text not null check (category in ('sanatci','teknik','malzeme','tanitim','ikram','ulasim','mekan','diger')),
  source        text not null default 'dogrudan' check (source in ('dogrudan','sozlesme','sponsor','kurum_ici')),
  description   text check (description is null or char_length(description) <= 300),
  amount        numeric(12,2) not null check (amount >= 0 and amount < 100000000),
  doc_no        text check (doc_no is null or char_length(doc_no) <= 60),
  created_by    uuid references auth.users(id) on delete set null default auth.uid(),
  created_at    timestamptz not null default now(),
  check ((plan_item_id is null) <> (workshop_id is null))
);
create index if not exists event_costs_plan_idx on public.event_costs(plan_item_id) where plan_item_id is not null;
create index if not exists event_costs_ws_idx on public.event_costs(workshop_id) where workshop_id is not null;

alter table public.event_costs enable row level security;
-- Yıllık plan genel yöneticilerin; atölye dönemleri birim personelinin de
create policy event_costs_all on public.event_costs for all
  using ((plan_item_id is not null and (select public.is_admin())) or (workshop_id is not null and public.can_manage_workshop(workshop_id)))
  with check ((plan_item_id is not null and (select public.is_admin())) or (workshop_id is not null and public.can_manage_workshop(workshop_id)));
grant select, insert, update, delete on public.event_costs to authenticated;

-- Kalemleri tek işlemde değiştirir (silme + ekleme birlikte; yetki RLS ile)
create or replace function public.costs_replace(p_kind text, p_id bigint, p_rows jsonb) returns int
language plpgsql security invoker set search_path = '' as $$
declare n int;
begin
  if p_kind = 'plan' then delete from public.event_costs where plan_item_id = p_id;
  elsif p_kind = 'ws' then delete from public.event_costs where workshop_id = p_id;
  else raise exception 'Geçersiz tür.'; end if;
  insert into public.event_costs (plan_item_id, workshop_id, category, source, description, amount, doc_no)
  select case when p_kind = 'plan' then p_id end, case when p_kind = 'ws' then p_id end,
         r->>'category', coalesce(r->>'source', 'dogrudan'), nullif(trim(r->>'description'), ''), (r->>'amount')::numeric, nullif(trim(r->>'doc_no'), '')
  from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) r;
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke execute on function public.costs_replace(text, bigint, jsonb) from public, anon;
grant execute on function public.costs_replace(text, bigint, jsonb) to authenticated;
