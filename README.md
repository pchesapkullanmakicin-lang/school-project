# Canli Konum Takip Sistemi

Site ilk acildiginda kullanici/admin secimi yapilir. Kullanici girisinde ID ve isim soyisim alinir; kullanici konumunu paylasabilir ve diger aktif kullanicilari haritada gorebilir. Admin girisinde admin bilgileri alinir; admin tum aktif kullanicilari, son konumlari ve temel istatistikleri kontrol eder.

## Calistirma

Windows'ta en kolay yol `baslat.bat` dosyasina cift tiklamaktir.

Node.js kuruluysa alternatif olarak:

```bash
node src/server.js
```

Bu ilk surum dis paket gerektirmez.

Varsayilan adres: `http://localhost:3000`

Admin paneli: `http://localhost:3000/admin`

## Netlify

Netlify'de yayinlarken publish klasoru `public` olmalidir. Duz Netlify yayininda backend olmadigi icin sayfa statik moda gecer; giris ve test akislarini tarayici depolamasinda calistirir.

Varsayilan admin bilgileri `.env.example` dosyasindadir:

- Kullanici adi: `admin`
- Sifre: `admin123`

Gercek kullanimda `.env` olusturup `SESSION_SECRET` ve admin sifresini degistirin.
