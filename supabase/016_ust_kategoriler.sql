-- =====================================================================
-- 016: Üst kategoriler tablosu
-- 015'ten SONRA çalıştırılır.
--   Üst kategoriler (Kültür-Sanat Etkinlikleri, Kısa Dönem Atölyeler, Uzun Dönem Sanat Eğitimleri ve
--   "Atölye ve Eğitimler" menü başlığı) site_settings'teki JSON yerine bu tabloda tutulur.
--   Personel yönetim panelinden yeni üst kategori ekleyebilir (tür 'ozel'): kayıtları bu sitede alınan
--   programlar; üst menüde "Atölye ve Eğitimler" altında ayrı bir sütun, kendi sayfası ve banner slaytı olur.
-- =====================================================================
create table public.top_groups (
  key        text primary key check (key ~ '^[a-z][a-z0-9_]{1,29}$'),
  kind       text not null check (kind in ('etkinlik', 'kisa', 'uzun', 'egitim', 'ozel')),
  name       text not null check (length(name) between 2 and 60),       -- sayfa başlığı ve banner başlığı
  menu       text not null check (length(menu) between 2 and 40),       -- üst menüde görünen ad
  note       text check (note is null or length(note) <= 30),           -- menüde ve banner etiketinde kısa not (Ücretsiz, Aylık ücretli…)
  descr      text check (descr is null or length(descr) <= 200),        -- banner ve sayfa açıklaması
  color      text not null default '#0092a8' check (color ~ '^#[0-9a-fA-F]{6}$'),
  sort       int not null default 0,
  is_active  boolean not null default true,
  builtin    boolean not null default false,
  updated_at timestamptz not null default now()
);

insert into public.top_groups (key, kind, name, menu, note, descr, color, sort, builtin)
select g.key, g.key, coalesce(nullif(s.v -> g.key ->> 'name', ''), g.name), coalesce(nullif(s.v -> g.key ->> 'menu', ''), nullif(s.v -> g.key ->> 'name', ''), g.menu),
       g.note, coalesce(nullif(s.v -> g.key ->> 'desc', ''), g.descr), g.color, g.sort, true
  from (values
    ('etkinlik', 'Kültür-Sanat Etkinlikleri', 'Kültür-Sanat Etkinlikleri', 'Biletli', 'Sinema, tiyatro, konser ve Pancar Deposu. Biletler bilet.nilufer.bel.tr üzerinden.', '#1d4ed8', 1),
    ('kisa', 'Kısa Dönem Atölyeler', 'Kısa Dönem Atölyeler', 'Ücretsiz', 'Kısa dönem, ücretsiz atölye ve kurslar; kaydınızı bu sitede yaparsınız.', '#0092a8', 2),
    ('uzun', 'Uzun Dönem Sanat Eğitimleri', 'Uzun Dönem Sanat Eğitimleri', 'Aylık ücretli', 'Enstrüman, dans, güzel sanatlar, drama ve korolar; aylık ücretli, kayıt Nilüfer Sanat Atölyeleri üzerinden.', '#7c3aed', 3),
    ('egitim', 'Atölye ve Eğitimler', 'Atölye ve Eğitimler', null, 'Kısa dönem atölyeler ve uzun dönem sanat eğitimleri.', '#0092a8', 0)
  ) as g(key, name, menu, note, descr, color, sort)
  left join lateral (select (value)::jsonb as v from public.site_settings where key = 'ust_kategoriler') s on true;

alter table public.top_groups enable row level security;
create policy "top_groups_read"  on public.top_groups for select using (true);
create policy "top_groups_ins"   on public.top_groups for insert with check ((select public.is_admin()) and kind = 'ozel' and not builtin);
create policy "top_groups_upd"   on public.top_groups for update using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "top_groups_del"   on public.top_groups for delete using ((select public.is_admin()) and not builtin);
grant select on public.top_groups to anon;
grant select, insert, update, delete on public.top_groups to authenticated;

-- Hazır üst kategorilerin anahtarı, türü ve "hazır" işareti değiştirilemez
create or replace function public.top_groups_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.builtin and (new.key <> old.key or new.kind <> old.kind or not new.builtin) then raise exception 'Hazır üst kategorinin türü değiştirilemez.'; end if;
  if not old.builtin and (new.builtin or new.kind <> 'ozel') then raise exception 'Geçersiz üst kategori.'; end if;
  new.updated_at := now();
  return new;
end $$;
create trigger top_groups_guard before update on public.top_groups for each row execute function public.top_groups_guard();
revoke execute on function public.top_groups_guard() from public, anon, authenticated;

-- Kategorinin türü: hazır türler (koro dahil) ya da eklenen bir üst kategori
alter table public.categories drop constraint categories_kind_check;
create or replace function public.categories_kind_check()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.kind = 'koro' or exists (select 1 from public.top_groups g where g.key = new.kind and g.kind <> 'egitim') then return new; end if;
  raise exception 'Geçersiz üst kategori.';
end $$;
create trigger categories_kind_check before insert or update of kind on public.categories for each row execute function public.categories_kind_check();
revoke execute on function public.categories_kind_check() from public, anon, authenticated;

-- Altında kategori olan üst kategori silinemez
create or replace function public.top_groups_del_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from public.categories c where c.kind = old.key) then
    raise exception 'Bu üst kategoriye bağlı kategoriler var; önce kategorileri başka bir üst kategoriye taşıyın ya da pasif yapın.';
  end if;
  return old;
end $$;
create trigger top_groups_del_guard before delete on public.top_groups for each row execute function public.top_groups_del_guard();
revoke execute on function public.top_groups_del_guard() from public, anon, authenticated;
