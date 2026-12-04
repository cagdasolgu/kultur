-- 028: Personelin açtığı üyelikte vatandaşın onayı
-- SMS'teki bağlantıyla vatandaş bilgilerini görür, KVKK metnini onaylar ve şifresini belirler → member_confirmed_at
alter table public.profiles add column if not exists member_confirmed_at timestamptz;
