-- =====================================================================
-- 014: Salon takip çizelgesi sütunları
-- 013'ten SONRA çalıştırılır.
--   Takip çizelgesi eski Google E-Tablolar listesindeki 6 sütunla aynıdır:
--   DIŞ İŞLER (salon dışı kayıtlar), PANCAR DEPOSU, UĞUR MUMCU, NAZIM HİKMET, KONAK KÜLTÜREVİ, BALABAN.
--   Tahsise açık salonlar da yalnız bu salonlardır (yönetimden değiştirilebilir).
-- =====================================================================
alter table public.rooms
  add column tracker_label text check (tracker_label is null or length(tracker_label) between 2 and 40),
  add column tracker_sort  int not null default 0;

update public.rooms set in_tracker = false, tahsis_open = false;
update public.rooms r set in_tracker = true, tahsis_open = true, tracker_label = x.label, tracker_sort = x.sort
  from public.venues v,
       (values ('Pancar Deposu', 'Bahçe%', 'PANCAR DEPOSU', 2),
               ('Uğur Mumcu%', 'Ana Sahne', 'UĞUR MUMCU', 3),
               ('Nâzım Hikmet%', 'Gösteri Salonu', 'NAZIM HİKMET', 4),
               ('Konak%', 'Serdar Şafak Sahnesi', 'KONAK KÜLTÜREVİ', 5),
               ('Nâzım Hikmet%', 'Balaban Salonu', 'BALABAN', 6)) as x(venue, room, label, sort)
 where v.id = r.venue_id and v.name ilike x.venue and r.name ilike x.room;
