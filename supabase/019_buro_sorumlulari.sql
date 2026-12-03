-- =====================================================================
-- 019: Büro sorumluları ve yıllık plandaki büro seçimi
-- 018'den SONRA çalıştırılır.
-- =====================================================================
alter table public.offices add column manager_name text check (manager_name is null or length(manager_name) <= 100);

insert into public.offices (department_id, name, manager_name, sort)
select d.id, x.name, x.manager, x.sort
  from public.departments d,
       (values ('Organizasyon Bürosu', 'Hazal Okumuş', 1), ('İdari İşler Bürosu', 'Aslı Şenbiçer', 2), ('Eğitim Bürosu', 'Semra Budun İpekçeker', 3),
               ('Görsel Sanatlar Bürosu', 'Sultan Turan', 4), ('Tiyatro ve Sahne Sanatları Bürosu', 'Kazım Güçlü', 5)) as x(name, manager, sort)
 where d.name = 'Kültür ve Sosyal İşler Müdürlüğü'
   and not exists (select 1 from public.offices o where o.department_id = d.id and o.name = x.name);

-- Yıllık planda sorumlu büro listeden seçilir (office metni eski kayıtlar ve Excel için korunur)
alter table public.plan_items add column office_id bigint references public.offices(id) on delete set null;
create index plan_items_office_idx on public.plan_items(office_id);
