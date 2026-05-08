@echo off
title Canli Konum Takip Sistemi
cd /d "%~dp0"
cls

echo ==========================================
echo Canli Konum Takip Sistemi
echo ==========================================
echo.

if not exist "server.ps1" (
  echo Proje dosyalari bu klasorde bulunamadi.
  echo Bu dosyayi proje klasorunun icinden calistir.
  echo.
  cmd /k
  exit /b 1
)

where powershell >nul 2>nul
if errorlevel 1 (
  echo PowerShell bulunamadi.
  echo Bu Windows bilgisayarda PowerShell olmadan baslatamam.
  echo.
  cmd /k
  exit /b 1
)

echo Canli konum takip sistemi baslatiliyor...
echo Site:  http://localhost:3000
echo Admin: http://localhost:3000/admin
echo.
echo Kapatmak icin bu pencereyi kapatabilir veya Ctrl+C yapabilirsin.
echo.

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0server.ps1"

echo.
echo Sunucu durdu veya baslatilamadi.
echo Yukaridaki hata mesajini bana gonderebilirsin.
echo.
cmd /k
