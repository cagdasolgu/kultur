-- =====================================================================
-- 022: Etkinlik kontrol listeleri
-- 021'den SONRA çalıştırılır.
--   Yıllık plandaki her etkinliğe bir kontrol listesi (H3.01.F04 "Organizasyon / Etkinlik Genel Kontrol Listesi").
--   Her yıl tekrar eden etkinlikler adlarıyla (sayılar atılarak) eşleşir: gelecek yılın etkinliği plana
--   girildiğinde önceki yılın listesi durumları sıfırlanarak otomatik kopyalanır.
--   check_library: listelere tek tıkla eklenen hazır maddeler (yüklenen müdürlük listelerinden derlendi).
-- =====================================================================
-- Tekrarlayan etkinlik anahtarı: adındaki sayılar (yıl, "7." gibi sıra) ve noktalama atılır
--   "7. Çalı Köy Fest" → "çalı köy fest", "Nilüfer Müzik Festivali 2026" → "nilüfer müzik festivali"
create or replace function public.plan_series_key(t text)
returns text language sql immutable set search_path = '' as $$
  select nullif(btrim(regexp_replace(regexp_replace(lower(translate(coalesce(t, ''), 'İI', 'iı')), '[0-9]+', ' ', 'g'),
    '[\s\.,:;!\?''"’‘“”\(\)\[\]/\\\-–—_&+*#|]+', ' ', 'g')), '')
$$;

alter table public.plan_items
  add column series_key text,
  add column checklist_from bigint references public.plan_items(id) on delete set null;   -- kontrol listesinin kopyalandığı etkinlik
update public.plan_items set series_key = public.plan_series_key(title) where series_key is null;
create index plan_items_series_idx on public.plan_items(series_key);
create index plan_items_clfrom_idx on public.plan_items(checklist_from);

create table public.plan_checks (
  id            bigint generated always as identity primary key,
  plan_item_id  bigint not null references public.plan_items(id) on delete cascade,
  section       text check (section is null or length(section) <= 120),
  text          text not null check (length(text) between 1 and 500),
  status        text not null default 'bekliyor' check (status in ('bekliyor', 'yapildi', 'gerek_yok')),
  responsible   text check (responsible is null or length(responsible) <= 120),
  due_date      date,
  note          text check (note is null or length(note) <= 1000),
  sort          int not null default 0,
  done_by       uuid references auth.users(id) on delete set null,
  done_at       timestamptz,
  updated_at    timestamptz not null default now()
);
create index plan_checks_item_idx on public.plan_checks(plan_item_id, sort);
create index plan_checks_done_by_idx on public.plan_checks(done_by);

create or replace function public.plan_checks_touch()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  if new.status = 'yapildi' and (tg_op = 'INSERT' or old.status is distinct from 'yapildi') then
    new.done_at := now(); new.done_by := auth.uid();
  elsif new.status <> 'yapildi' then
    new.done_at := null; new.done_by := null;
  end if;
  return new;
end $$;
create trigger plan_checks_touch before insert or update on public.plan_checks for each row execute function public.plan_checks_touch();
revoke execute on function public.plan_checks_touch() from public, anon, authenticated;

alter table public.plan_checks enable row level security;
create policy "plan_checks_admin" on public.plan_checks for all using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on public.plan_checks from anon;
grant select, insert, update, delete on public.plan_checks to authenticated;

-- Hazır maddeler (her listede tekrar eden maddeler ve etkinlik türüne göre hazır gruplar)
create table public.check_library (
  id           bigint generated always as identity primary key,
  grp          text not null default 'Sık kullanılanlar' check (length(grp) between 1 and 120),
  section      text check (section is null or length(section) <= 120),
  text         text not null check (length(text) between 1 and 500),
  responsible  text check (responsible is null or length(responsible) <= 120),
  sort         int not null default 0,
  created_at   timestamptz not null default now()
);
create unique index check_library_uq on public.check_library(grp, coalesce(section, ''), text);
alter table public.check_library enable row level security;
create policy "check_library_admin" on public.check_library for all using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on public.check_library from anon;
grant select, insert, update, delete on public.check_library to authenticated;

/** Bir etkinliğin kontrol listesini diğerine kopyalar: durumlar ve notlar sıfırlanır, son tarihler etkinlik tarihi kadar kaydırılır */
create or replace function public.plan_checks_copy(p_src bigint, p_dst bigint)
returns int language plpgsql set search_path = '' as $$
declare shift int; n int;
begin
  select d.plan_date - s.plan_date into shift from public.plan_items s, public.plan_items d where s.id = p_src and d.id = p_dst;
  insert into public.plan_checks (plan_item_id, section, text, responsible, due_date, sort)
    select p_dst, c.section, c.text, c.responsible, c.due_date + coalesce(shift, 0), c.sort
    from public.plan_checks c where c.plan_item_id = p_src order by c.sort, c.id;
  get diagnostics n = row_count;
  return n;
end $$;

/** Aynı seriden (adı aynı) kontrol listesi olan en yakın önceki etkinlik; yoksa sonraki */
create or replace function public.plan_series_source(p_item bigint)
returns bigint language sql stable set search_path = '' as $$
  select s.id from public.plan_items s, public.plan_items d
  where d.id = p_item and s.id <> d.id and s.series_key = d.series_key
    and exists (select 1 from public.plan_checks c where c.plan_item_id = s.id)
  order by (s.plan_date > d.plan_date), abs(s.plan_date - d.plan_date), s.id desc
  limit 1
$$;

-- Plana yeni etkinlik eklenince: seri anahtarı ve önceki yılın kontrol listesi otomatik
create or replace function public.plan_items_series()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.series_key := coalesce(new.series_key, public.plan_series_key(new.title));
  elsif new.title is distinct from old.title and old.series_key is not distinct from public.plan_series_key(old.title) then
    new.series_key := public.plan_series_key(new.title);    -- elle bağlanmamışsa adla birlikte güncellenir
  end if;
  return new;
end $$;
create trigger plan_items_series before insert or update on public.plan_items for each row execute function public.plan_items_series();

create or replace function public.plan_items_autocheck()
returns trigger language plpgsql set search_path = '' as $$
declare src bigint;
begin
  if new.checklist_from is null then
    select s.id into src from public.plan_items s
    where s.id <> new.id and s.series_key = new.series_key and s.plan_date <= new.plan_date
      and exists (select 1 from public.plan_checks c where c.plan_item_id = s.id)
    order by s.plan_date desc, s.id desc limit 1;
    if src is not null then
      perform public.plan_checks_copy(src, new.id);
      update public.plan_items set checklist_from = src where id = new.id;
    end if;
  end if;
  return null;
end $$;
create trigger plan_items_autocheck after insert on public.plan_items for each row execute function public.plan_items_autocheck();
revoke execute on function public.plan_items_series() from public, anon, authenticated;
revoke execute on function public.plan_items_autocheck() from public, anon, authenticated;

/** Liste penceresi açılınca: listesi hiç oluşturulmamış etkinliğe aynı serinin listesi kopyalanır */
create or replace function public.plan_checks_ensure(p_item bigint)
returns jsonb language plpgsql set search_path = '' as $$
declare src bigint; n int := 0; it public.plan_items;
begin
  if not public.is_admin() then raise exception 'Yetkiniz yok'; end if;
  select * into it from public.plan_items where id = p_item;
  if it.id is null then raise exception 'Etkinlik bulunamadı'; end if;
  if it.checklist_from is null and not exists (select 1 from public.plan_checks where plan_item_id = p_item) then
    src := public.plan_series_source(p_item);
    if src is not null then
      n := public.plan_checks_copy(src, p_item);
      update public.plan_items set checklist_from = src where id = p_item;
    end if;
  end if;
  return jsonb_build_object('copied', n, 'from', coalesce(src, it.checklist_from));
end $$;

/** "Başka etkinlikten kopyala": maddeler eklenir (ya da liste değiştirilir); etkinlik o seriye bağlanır, gelecek yıllar da buradan devam eder */
create or replace function public.plan_checks_copy_from(p_dst bigint, p_src bigint, p_replace boolean default false)
returns int language plpgsql set search_path = '' as $$
declare n int;
begin
  if not public.is_admin() then raise exception 'Yetkiniz yok'; end if;
  if p_dst = p_src then raise exception 'Aynı etkinlik seçildi'; end if;
  if p_replace then delete from public.plan_checks where plan_item_id = p_dst; end if;
  n := public.plan_checks_copy(p_src, p_dst);
  update public.plan_items d set checklist_from = p_src, series_key = s.series_key
    from public.plan_items s where d.id = p_dst and s.id = p_src;
  return n;
end $$;
revoke execute on function public.plan_checks_copy(bigint, bigint) from public, anon;   -- çağıran yetkisiyle çalışır (RLS: yalnız yönetim)
revoke execute on function public.plan_series_source(bigint) from public, anon;
revoke execute on function public.plan_checks_ensure(bigint) from public, anon;
revoke execute on function public.plan_checks_copy_from(bigint, bigint, boolean) from public, anon;
grant execute on function public.plan_checks_ensure(bigint) to authenticated;
grant execute on function public.plan_checks_copy_from(bigint, bigint, boolean) to authenticated;

-- Hazır maddeler
-- 167 hazır madde
insert into public.check_library (grp, section, text, responsible, sort) values
  ('Sık kullanılanlar','Tanıtım','Görsel tasarımların hazırlanması',null,10),
  ('Sık kullanılanlar','Tanıtım','Tasarım onaylarının alınması',null,20),
  ('Sık kullanılanlar','Tanıtım','Afişlerin basılması ve asılması',null,30),
  ('Sık kullanılanlar','Tanıtım','Sosyal medya, web ve LED ekran duyurularının yapılması','Basın',40),
  ('Sık kullanılanlar','Tanıtım','Basın Müdürlüğüne etkinlik bilgisinin verilmesi','Basın',50),
  ('Sık kullanılanlar','Tanıtım','Bilet sistemine etkinliğin girilmesi ve kontrolü',null,60),
  ('Sık kullanılanlar','Tanıtım','Çağrı merkezine etkinlik bilgisinin verilmesi',null,70),
  ('Sık kullanılanlar','Teknik','Teknik taleplerin (rider) alınması ve Teknik ekibe iletilmesi','Teknik',80),
  ('Sık kullanılanlar','Teknik','Ses, ışık ve sahne kurulumunun planlanması','Teknik',90),
  ('Sık kullanılanlar','Teknik','Prova saatlerinin belirlenmesi','Teknik',100),
  ('Sık kullanılanlar','Teknik','Projeksiyon / LED ekran görselinin hazırlanması',null,110),
  ('Sık kullanılanlar','Teknik','Salon ve genel alan kontrolünün yapılması','Organizasyon',120),
  ('Sık kullanılanlar','Konuk / sanatçı','Konuk / sanatçı ulaşımının planlanması','Organizasyon',130),
  ('Sık kullanılanlar','Konuk / sanatçı','Konaklamanın planlanması',null,140),
  ('Sık kullanılanlar','Konuk / sanatçı','Konuk / sanatçı yeme-içme planlaması',null,150),
  ('Sık kullanılanlar','Konuk / sanatçı','Geliş saati ve gün akışının planlanması',null,160),
  ('Sık kullanılanlar','Konuk / sanatçı','Konuklarla ilgilenecek mihmandarın belirlenmesi',null,170),
  ('Sık kullanılanlar','Konuk / sanatçı','Sahnede su bulundurulması',null,180),
  ('Sık kullanılanlar','Konuk / sanatçı','Konuk / sanatçı hediyesinin hazırlanması (koza, hediye çanta)','Organizasyon',190),
  ('Sık kullanılanlar','Konuk / sanatçı','Teşekkür belgesi / plaket hazırlanması',null,200),
  ('Sık kullanılanlar','Etkinlik günü','Etkinlik program akışının hazırlanması','Organizasyon',210),
  ('Sık kullanılanlar','Etkinlik günü','Sunucu talebi ve sunucu metninin hazırlanması','Basın',220),
  ('Sık kullanılanlar','Etkinlik günü','Protokol bilgisinin alınması (Başkanın katılımı)','Özel Kalem',230),
  ('Sık kullanılanlar','Etkinlik günü','Görevli personelin hazır olması (giriş, kulis, sahne yanı)','Organizasyon',240),
  ('Sık kullanılanlar','Etkinlik günü','Yaka kartlarının hazırlanması',null,250),
  ('Sık kullanılanlar','Etkinlik günü','Fotoğraf ve video çekiminin planlanması','Basın',260),
  ('Sık kullanılanlar','Lojistik','Personel kumanyası','Satınalma',270),
  ('Sık kullanılanlar','Lojistik','Personel ulaşım aracı',null,280),
  ('Sık kullanılanlar','Lojistik','Temizlik ve temizlik malzemesi ihtiyacının karşılanması',null,290),
  ('Sık kullanılanlar','Lojistik','Masa, sandalye ve diğer malzemelerin temini',null,300),
  ('Sık kullanılanlar','Güvenlik / sağlık','Özel güvenlik talebi','Satınalma',310),
  ('Sık kullanılanlar','Güvenlik / sağlık','Ambulans talebi','Sosyal Destek Hizmetleri Müdürlüğü',320),
  ('Sık kullanılanlar','Güvenlik / sağlık','Polis ve Zabıtaya bilgi verilmesi',null,330),
  ('Sık kullanılanlar','Etkinlik sonrası','Sonuçların / basın bülteninin basına iletilmesi','Basın',340),
  ('Sık kullanılanlar','Etkinlik sonrası','Ödeme planı ve evrakların hazırlanması',null,350),
  ('Sık kullanılanlar','Etkinlik sonrası','Katılım sayısı ve değerlendirmenin Etkinlik Raporlarına girilmesi',null,360),
  ('Söyleşi (Bir Yönetmen Bir Söyleşi)','Söyleşi','Yönetmen ve film ekibinin ulaşım taleplerinin yapılması',null,370),
  ('Söyleşi (Bir Yönetmen Bir Söyleşi)','Söyleşi','Filmin temin edilmesi ve kontrol edilmesi',null,380),
  ('Söyleşi (Bir Yönetmen Bir Söyleşi)','Söyleşi','Sinema gruplarına bilgi verilmesi',null,390),
  ('Söyleşi (Bir Yönetmen Bir Söyleşi)','Söyleşi','Salon durumunun kontrol edilmesi',null,400),
  ('Söyleşi (Bir Yönetmen Bir Söyleşi)','Söyleşi','Söyleşi oturma düzeninin hazırlanması (sandalye, sehpa)',null,410),
  ('Söyleşi (Bir Yönetmen Bir Söyleşi)','Söyleşi','Mikrofonların ayarlanması (kablosuz / headset)','Teknik',420),
  ('Söyleşi (Bir Yönetmen Bir Söyleşi)','Söyleşi','Söyleşiyi sunacak kişinin / moderatörün belirlenmesi',null,430),
  ('Söyleşi (Bir Yönetmen Bir Söyleşi)','Söyleşi','Yönetmen ve ekip için hediye çanta talep edilmesi','Özel Kalem',440),
  ('Söyleşi (Bir Yönetmen Bir Söyleşi)','Söyleşi','Koza hediyenin hazır olması',null,450),
  ('Söyleşi (Bir Yönetmen Bir Söyleşi)','Söyleşi','Söyleşi sırasında su ihtiyacının karşılanması',null,460),
  ('Söyleşi (Bir Yönetmen Bir Söyleşi)','Söyleşi','Film bitiminde ekranda tanıtım videolarının gösterilmesi',null,470),
  ('Söyleşi (Bir Yönetmen Bir Söyleşi)','Söyleşi','Dönüş saati bilgisinin ulaşıma verilmesi',null,480),
  ('Konser','Konser','Parça listesi, sıralama ve sürelerin alınması',null,490),
  ('Konser','Konser','Sahne kurulumu: sandalye, nota sehpası, ışık','Teknik',500),
  ('Konser','Konser','Enstrümanların kiralanması','Teknik',510),
  ('Konser','Konser','Prova saatlerinin belirlenmesi','Teknik',520),
  ('Konser','Konser','Alana geliş-dönüş ulaşım planlaması','Organizasyon',530),
  ('Konser','Konser','Konser videosunun çekilmesi, kamera yeri ayrılması','Basın',540),
  ('Konser','Konser','Orkestra / sanatçı kumanyası ve sahnede su','Satınalma',550),
  ('Konser','Konser','Konser sonu hediyesi (şef / sanatçı)','Organizasyon',560),
  ('Konser','Konser','Ödeme planı',null,570),
  ('Yarışma (Liselerarası Müzik Yarışması)','Hazırlık','Jüri üyelerinin katılımının sağlanması','Organizasyon',580),
  ('Yarışma (Liselerarası Müzik Yarışması)','Hazırlık','Suflör / destek grubu ile iletişime geçilmesi','Teknik',590),
  ('Yarışma (Liselerarası Müzik Yarışması)','Hazırlık','Plaket ve ödül talebi','Basın',600),
  ('Yarışma (Liselerarası Müzik Yarışması)','Hazırlık','Katılım ve teşekkür belgelerinin hazırlanması','Basın',610),
  ('Yarışma (Liselerarası Müzik Yarışması)','Hazırlık','Jüri ikramı ve öğle yemeği','Satınalma',620),
  ('Yarışma (Liselerarası Müzik Yarışması)','Hazırlık','Organizasyon malzemelerinin alana götürülmesi (plaket, yaka kartı, belgeler)','Organizasyon',630),
  ('Yarışma (Liselerarası Müzik Yarışması)','Yarışma günü','Gelen okulların / katılımcıların kapıda karşılanması',null,640),
  ('Yarışma (Liselerarası Müzik Yarışması)','Yarışma günü','Sahneye çıkış sıralamasının kulis ve kapılara asılması','Organizasyon',650),
  ('Yarışma (Liselerarası Müzik Yarışması)','Yarışma günü','Plaketlerin dizilmesi','Organizasyon',660),
  ('Yarışma (Liselerarası Müzik Yarışması)','Yarışma günü','Jürilere hediye çanta verilmesi','Özel Kalem',670),
  ('Yarışma (Liselerarası Müzik Yarışması)','Ödül töreni','Ödül töreni akışının çıkarılması',null,680),
  ('Yarışma (Liselerarası Müzik Yarışması)','Ödül töreni','Yarışma bilgilerinin hazırlanması (başvuru sayısı, ödüller)',null,690),
  ('Yarışma (Liselerarası Müzik Yarışması)','Ödül töreni','Ödülleri verecek kişilerin ve sıralamanın belirlenmesi',null,700),
  ('Yarışma (Liselerarası Müzik Yarışması)','Ödül töreni','Finalist tanıtım videolarının hazırlanması',null,710),
  ('Yarışma (Liselerarası Müzik Yarışması)','Ödül töreni','Ödül sonrası toplu fotoğraf çekimi','Basın',720),
  ('Yarışma (Liselerarası Müzik Yarışması)','Ödül töreni','Sonuçların basına iletilmesi','Organizasyon',730),
  ('Atölye','Atölye','Atölye ihtiyaç listesinin Satınalmaya verilmesi','Satınalma',740),
  ('Atölye','Atölye','Katılımcı başvurularının açılması ve duyurulması',null,750),
  ('Atölye','Atölye','Atölye alanının belirlenmesi',null,760),
  ('Atölye','Atölye','Masa, sandalye temini',null,770),
  ('Atölye','Atölye','Eğitmen ulaşımı ve kumanyası',null,780),
  ('Atölye','Atölye','Ekran / TV ihtiyacının karşılanması','Teknik',790),
  ('Açılış / protokol','Açılış','Başkanın geliş saatinin öğrenilmesi','Özel Kalem',800),
  ('Açılış / protokol','Açılış','Açılış konuşmacılarının belirlenmesi',null,810),
  ('Açılış / protokol','Açılış','Protokol oturma alanı, sandalye ve su',null,820),
  ('Açılış / protokol','Açılış','Sunucuya festival / etkinlik bilgisinin verilmesi',null,830),
  ('Açılış / protokol','Açılış','Başkan çıkış müziği ve ekran görseli',null,840),
  ('Açılış / protokol','Açılış','Özel Kalem görevlilerinin öğrenilmesi','Özel Kalem',850),
  ('Servis / ulaşım','Servis','Servis saatlerinin Ulaşıma bildirilmesi',null,860),
  ('Servis / ulaşım','Servis','Servis durak noktalarının öğrenilmesi',null,870),
  ('Servis / ulaşım','Servis','Servis bilgilerinin çağrı merkezi ve sosyal medyada paylaşılması',null,880),
  ('Servis / ulaşım','Servis','Araçlara etkinlik yazısı / afişi asılması',null,890),
  ('Servis / ulaşım','Servis','Bekleme noktasındaki araç sayısının belirlenmesi',null,900),
  ('Servis / ulaşım','Servis','Son ring aracının kalkış saatinin duyurulması',null,910),
  ('Servis / ulaşım','Servis','Ulaşım personeline kumanya verilmesi',null,920),
  ('Festival alanı (Çalı Köy Fest)','Alan planı','Sahne ve LED ekran alanı',null,930),
  ('Festival alanı (Çalı Köy Fest)','Alan planı','Seyirci alanı',null,940),
  ('Festival alanı (Çalı Köy Fest)','Alan planı','Söyleşi / atölye alanı',null,950),
  ('Festival alanı (Çalı Köy Fest)','Alan planı','Kamp alanı',null,960),
  ('Festival alanı (Çalı Köy Fest)','Alan planı','Yeme-içme stantları alanı',null,970),
  ('Festival alanı (Çalı Köy Fest)','Alan planı','Mutfak, duş ve WC alanı',null,980),
  ('Festival alanı (Çalı Köy Fest)','Alan planı','Kapı operasyonu / girişler',null,990),
  ('Festival alanı (Çalı Köy Fest)','Görevliler','Etkinlik genel akış sorumlusu',null,1000),
  ('Festival alanı (Çalı Köy Fest)','Görevliler','Teknik sorumlu (LED ekran, sahne, ışık, ses, elektrik, jeneratör)','Teknik',1010),
  ('Festival alanı (Çalı Köy Fest)','Görevliler','Kapı operasyon sorumluları',null,1020),
  ('Festival alanı (Çalı Köy Fest)','Görevliler','Alan ve kamp alanı sorumluları',null,1030),
  ('Festival alanı (Çalı Köy Fest)','Görevliler','Güvenlik görevlileri',null,1040),
  ('Festival alanı (Çalı Köy Fest)','Görevliler','Konuk mihmandarı',null,1050),
  ('Festival alanı (Çalı Köy Fest)','Görevliler','Servis araçları sorumlusu',null,1060),
  ('Festival alanı (Çalı Köy Fest)','Görevliler','Sosyal medya, fotoğraf ve video çekimi','Basın',1070),
  ('Festival alanı (Çalı Köy Fest)','Görevliler','Temizlik sorumlusu (alan, WC)',null,1080),
  ('Festival alanı (Çalı Köy Fest)','Hazırlık','Şemsiye, masa ve sandalye sayılarının çıkarılması',null,1090),
  ('Festival alanı (Çalı Köy Fest)','Hazırlık','Stant yerleşim planı',null,1100),
  ('Festival alanı (Çalı Köy Fest)','Hazırlık','Kamp alanı başvurularının alınması ve takibi',null,1110),
  ('Festival alanı (Çalı Köy Fest)','Hazırlık','Alanın sulanması, ilaçlanması ve otların biçilmesi',null,1120),
  ('Festival alanı (Çalı Köy Fest)','Hazırlık','Fen İşleri alan çalışmalarının takibi',null,1130),
  ('Festival alanı (Çalı Köy Fest)','Hazırlık','Alanda çalınacak müzik listesinin hazırlanması',null,1140),
  ('Festival alanı (Çalı Köy Fest)','Hazırlık','Alan kurallarının hazırlanması ve asılması',null,1150),
  ('Festival alanı (Çalı Köy Fest)','Hazırlık','Uyarı anonsunun hazırlanması ve kaydettirilmesi',null,1160),
  ('Festival alanı (Çalı Köy Fest)','Hazırlık','Piknik masalarının alana getirilmesi',null,1170),
  ('Festival alanı (Çalı Köy Fest)','Hazırlık','Çöp toplama ve izmarit için çözüm',null,1180),
  ('Festival alanı (Çalı Köy Fest)','Hazırlık','Güvenlik sayısının çıkarılması, güvenlik şefi ile toplantı',null,1190),
  ('Festival alanı (Çalı Köy Fest)','Hazırlık','Festival kitapçığının kontrolü',null,1200),
  ('Festival alanı (Çalı Köy Fest)','Hazırlık','Alan görevli sayısının Satınalmaya bildirilmesi (kumanya)','Satınalma',1210),
  ('Festival tanıtım (Nilüfer Müzik Festivali)','Genel','Afiş',null,1220),
  ('Festival tanıtım (Nilüfer Müzik Festivali)','Genel','Billboard',null,1230),
  ('Festival tanıtım (Nilüfer Müzik Festivali)','Genel','Raket (kent, belde, konteyner)',null,1240),
  ('Festival tanıtım (Nilüfer Müzik Festivali)','Genel','Panolar',null,1250),
  ('Festival tanıtım (Nilüfer Müzik Festivali)','Genel','Köprü afişleri',null,1260),
  ('Festival tanıtım (Nilüfer Müzik Festivali)','Genel','Broşür',null,1270),
  ('Festival tanıtım (Nilüfer Müzik Festivali)','Genel','Flyer / line-up',null,1280),
  ('Festival tanıtım (Nilüfer Müzik Festivali)','Genel','Banner tasarımı',null,1290),
  ('Festival tanıtım (Nilüfer Müzik Festivali)','Genel','Otobüs önü afişi',null,1300),
  ('Festival tanıtım (Nilüfer Müzik Festivali)','Genel','Pankart',null,1310),
  ('Festival tanıtım (Nilüfer Müzik Festivali)','Genel','Elektrik direği afişleri',null,1320),
  ('Festival tanıtım (Nilüfer Müzik Festivali)','Genel','Amerikan servis',null,1330),
  ('Festival tanıtım (Nilüfer Müzik Festivali)','Basın toplantısı','Fotoğraf arkalığı / LED sahne',null,1340),
  ('Festival tanıtım (Nilüfer Müzik Festivali)','Basın toplantısı','Masa etek giydirme',null,1350),
  ('Festival tanıtım (Nilüfer Müzik Festivali)','Basın toplantısı','Basın dosyası',null,1360),
  ('Festival tanıtım (Nilüfer Müzik Festivali)','Basın toplantısı','Bloknot ve kalem',null,1370),
  ('Festival tanıtım (Nilüfer Müzik Festivali)','Plaket ve promosyon','Sanatçı plaketi ve kutusu',null,1380),
  ('Festival tanıtım (Nilüfer Müzik Festivali)','Plaket ve promosyon','USB bellek, kalem, not defteri',null,1390),
  ('Festival tanıtım (Nilüfer Müzik Festivali)','Plaket ve promosyon','Bez çanta',null,1400),
  ('Festival tanıtım (Nilüfer Müzik Festivali)','Hediyelik (satış)','Rozet',null,1410),
  ('Festival tanıtım (Nilüfer Müzik Festivali)','Hediyelik (satış)','Çakmak',null,1420),
  ('Festival tanıtım (Nilüfer Müzik Festivali)','Hediyelik (satış)','Anahtarlık',null,1430),
  ('Festival tanıtım (Nilüfer Müzik Festivali)','Hediyelik (satış)','Bandana',null,1440),
  ('Festival tanıtım (Nilüfer Müzik Festivali)','Hediyelik (satış)','Buff',null,1450),
  ('Festival tanıtım (Nilüfer Müzik Festivali)','Festival alanı','Ana kapı giydirme',null,1460),
  ('Festival tanıtım (Nilüfer Müzik Festivali)','Festival alanı','Festival kuralları panosu',null,1470),
  ('Festival tanıtım (Nilüfer Müzik Festivali)','Festival alanı','Bilet gişesi giydirme',null,1480),
  ('Festival tanıtım (Nilüfer Müzik Festivali)','Festival alanı','Danışma konteyneri giydirme',null,1490),
  ('Festival tanıtım (Nilüfer Müzik Festivali)','Festival alanı','Medikal stant giydirme',null,1500),
  ('Festival tanıtım (Nilüfer Müzik Festivali)','Festival alanı','Stantların giydirilmesi',null,1510),
  ('Festival tanıtım (Nilüfer Müzik Festivali)','Festival alanı','Pressboard',null,1520),
  ('Festival tanıtım (Nilüfer Müzik Festivali)','Festival alanı','Ana sahne giydirme (FOH, ön, perdeler)',null,1530),
  ('Festival tanıtım (Nilüfer Müzik Festivali)','Festival alanı','İkinci sahne giydirme',null,1540),
  ('Festival tanıtım (Nilüfer Müzik Festivali)','Yönlendirme ve uyarı','Sanatçı kulis isimlikleri',null,1550),
  ('Festival tanıtım (Nilüfer Müzik Festivali)','Yönlendirme ve uyarı','Kamp alanı numaralandırması',null,1560),
  ('Festival tanıtım (Nilüfer Müzik Festivali)','Yönlendirme ve uyarı','Dış yönlendirmeler (otopark, ana yol)',null,1570),
  ('Festival tanıtım (Nilüfer Müzik Festivali)','Yönlendirme ve uyarı','İç yönlendirmeler (WC, yemek, sahneler, kamp alanı)',null,1580),
  ('Festival tanıtım (Nilüfer Müzik Festivali)','Yönlendirme ve uyarı','Uyarı levhaları (personel harici girilmez, acil toplanma alanı)',null,1590),
  ('Festival tanıtım (Nilüfer Müzik Festivali)','Görevli','Görevli / staff tişörtleri',null,1600),
  ('Festival tanıtım (Nilüfer Müzik Festivali)','Görevli','Bileklik',null,1610),
  ('Festival tanıtım (Nilüfer Müzik Festivali)','Görevli','Görevli kartları (all access, teknik, basın, medikal…)',null,1620),
  ('Festival tanıtım (Nilüfer Müzik Festivali)','Görevli','Yemek fişi',null,1630),
  ('Festival tanıtım (Nilüfer Müzik Festivali)','Web ve dijital','Site arayüzü',null,1640),
  ('Festival tanıtım (Nilüfer Müzik Festivali)','Web ve dijital','Sosyal medya görselleri',null,1650),
  ('Festival tanıtım (Nilüfer Müzik Festivali)','Web ve dijital','Web banner',null,1660),
  ('Festival tanıtım (Nilüfer Müzik Festivali)','Web ve dijital','LED ekran görselleri',null,1670);
