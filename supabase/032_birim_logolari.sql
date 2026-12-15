-- 032: Düzenleyen birimin logosu
-- Etkinlik kartlarında ve kayıt penceresinde düzenleyen birimin logosu, logo yoksa adı görünür.
-- Logo, Yönetim > Müdürlükler bölümünden yüklenebilir (media deposu) ya da site içi bir yol olabilir.

alter table public.departments add column if not exists logo_url text;

insert into public.departments (name, sort, logo_url)
select v.name, v.sort, v.logo from (values
  ('Nilüfer Kent Konseyi', 2, 'assets/logolar/kent-konseyi.png'),
  ('Kütüphane ve Müzeler Müdürlüğü', 3, 'assets/logolar/kutuphane-ve-muze.png')
) v(name, sort, logo)
where not exists (select 1 from public.departments d where d.name = v.name);

-- Kültür ve Sosyal İşler Müdürlüğü: sitenin üst logosu (Nilüfer Belediyesi ana logosu)
update public.departments set logo_url = 'https://arhemujgagimxkrpudao.supabase.co/storage/v1/object/public/media/site/1796129287188-1mblnp.jpg'
where name = 'Kültür ve Sosyal İşler Müdürlüğü' and logo_url is null;
