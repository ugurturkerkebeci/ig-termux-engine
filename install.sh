#!/data/data/com.termux/files/usr/bin/bash
set -e

echo "========================================="
echo "  IG Termux Engine (Chromium) Kurulumu"
echo "========================================="

pkg update -y
pkg install -y x11-repo tur-repo
pkg update -y
pkg install -y nodejs-lts chromium || pkg install -y nodejs chromium

echo "[1/3] Bagimliliklar yukleniyor..."
npm install

echo "[2/3] TypeScript derleniyor..."
npm run build

if [ ! -f .env ] && [ -f .env.example ]; then
  cp .env.example .env
fi

echo "[3/3] Kurulum tamamlandi!"
echo ""
echo "Baslatmak icin: npm start"
echo "Yonetim Paneli: http://localhost:3333"
