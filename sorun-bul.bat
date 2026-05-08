@echo off
cd /d "%~dp0"

echo Canli konum takip sistemi kontrol raporu > hata-raporu.txt
echo Tarih: %date% %time% >> hata-raporu.txt
echo Klasor: %cd% >> hata-raporu.txt
echo. >> hata-raporu.txt

echo PowerShell kontrol ediliyor... >> hata-raporu.txt
where powershell >> hata-raporu.txt 2>&1
powershell -NoProfile -Command "$PSVersionTable.PSVersion" >> hata-raporu.txt 2>&1
echo. >> hata-raporu.txt

echo Sunucu baslatma denemesi... >> hata-raporu.txt
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0server.ps1" >> hata-raporu.txt 2>&1

echo.
echo Kontrol tamamlandi.
echo Bu klasorde hata-raporu.txt dosyasi olustu.
echo Onun icindeki yaziyi bana gonder.
echo.
pause
