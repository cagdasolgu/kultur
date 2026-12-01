-- Örnek atölyeler (isteğe bağlı). Gerçek verilerle değiştirin.
insert into public.workshops (kind, category, title, place, schedule, start_date, capacity) values
 ('atolye','sanat',  'Sulu Boya Atölyesi',            'Nilüfer Sanat Merkezi',   'Salı 18:30 · 8 hafta',      '2027-01-12', 20),
 ('atolye','dijital','Çocuklar İçin Kodlama',         'Nilüfer Bilim Merkezi',   'Cumartesi 10:00 · 10 hafta','2027-01-16', 16),
 ('atolye','dil',    'Başlangıç İngilizce',           'Kültür Merkezi',          'Pzt–Çar 19:00 · 12 hafta',  '2027-01-11', 25),
 ('atolye','el',     'Seramik ve Çömlek',             'El Sanatları Evi',        'Perşembe 14:00 · 6 hafta',  '2027-01-14', 12),
 ('egitim','egitim', 'Girişimcilik Eğitimi',          'Nilüfer Kent Konseyi',    'Ocak 2027 · Sertifikalı',   '2027-01-20', 30),
 ('egitim','egitim', 'İlk Yardım Eğitimi',            'Kültür Merkezi',          'Ocak 2027 · 2 gün',         '2027-01-25', 40);
