# Canli Konum Takip Sistemi

Site ilk acildiginda kullanici/admin secimi yapilir. Kullanici kayit olurken ID, isim soyisim ve sifre girer; sonraki girislerde ID ve sifre ile devam eder. Kullanici konumunu paylasabilir ve diger aktif kullanicilari haritada gorebilir. Admin girisinde admin bilgileri alinir; admin tum aktif/pasif kullanicilari, son konumlari ve temel istatistikleri kontrol eder.

## Calistirma

Windows'ta en kolay yol `baslat.bat` dosyasina cift tiklamaktir.

Node.js kuruluysa alternatif olarak:

```bash
node src/server.js
```

Bu ilk surum dis paket gerektirmez.

Varsayilan adres: `http://localhost:3000`

Admin paneli: `http://localhost:3000/admin`

## Netlify + Render

Netlify'de yayinlarken publish klasoru `public` olmalidir. Frontend tum kayit, giris, konum, destek ve admin isteklerini Render backend adresine gonderir:

`https://school-project-dahu.onrender.com`

Varsayilan admin bilgileri `.env.example` dosyasindadir:

- Kullanici adi: `admin`
- Sifre: `admin123`

Gercek kullanimda Render ortam degiskenlerinde `ADMIN_USERNAME` ve `ADMIN_PASSWORD` degerlerini degistirin.
