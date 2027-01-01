# Red Queen — Gemini Live 3D Anime Video Call

Aplikasi video call real-time 1:1 bersama **Red Queen** menggunakan **Gemini Live** (`gemini-4-live`, suara wanita), avatar 3D anime Jepang **VRM** langsung dari GitHub (`@pixiv/three-vrm` + Three.js), lip-sync organik coarticulated, kinematika tubuh berbasis pegas, serta **memori jangka panjang** (lokal instan + sinkronisasi cloud Firebase Firestore dengan login Google).

## Fitur Utama

- **Video call otomatis saat dibuka**: langsung terhubung ke Gemini Live via WebSocket proxy server (`/ws/live`) sehingga `GEMINI_API_KEY` tetap aman di sisi server.
- **18 model anime Jepang 3D VRM dari GitHub** dengan tema latar belakang **hitam murni (`#000000`)** dan drag orbit kamera yang ringan:
  - **Singer (Rambut Merah-Tembaga)** (default, 7.9 MB) — kredit **Almighty** (CC-BY)
  - **Akane (Tema Merah)** (23.2 MB, rambut cokelat gelap dengan jepit merah, mata merah menyala, jaket hitam-merah) — `Xenoah/TenTenV` (CC0)
  - **Fox Girl (Rambut Merah-Tembaga)** & **Miko Crimson (Kimono Merah)** & **Singer Stage** — kredit **Almighty** (CC-BY)
  - Koleksi resmi VRoid Studio (`madjin/vrm-samples`), `vrm-c/UniVRM`, `vrm-c/vrm-specification`, dan `pixiv/three-vrm`
  - Dukungan URL GitHub `.vrm` kustom dan unggah file `.vrm` lokal
- **Ekspresi wajah, lip-sync, & gestur alami**: analisis spektrum audio ke viseme vokal, kedip/gaze mikro, serta pergerakan tubuh yang responsif terhadap suara dan alat ekspresi real-time.
- **Memori jangka panjang**: otomatis mengekstrak fakta eksplisit dari obrolan pengguna (nama, kesukaan, hal yang tidak disukai, pekerjaan, catatan penting), menyimpan ringkasan & riwayat obrolan secara lokal (`localStorage`), dan opsional sinkronisasi cloud antar perangkat melalui **Firebase Auth + Firestore**.

## Persiapan & Environment Variables

Salin `.env.example` menjadi `.env` lalu isi variabel berikut:

```bash
GEMINI_API_KEY="YOUR_GEMINI_API_KEY"
APP_URL="http://localhost:3000"
```

Jangan pernah meng-commit file `.env` atau kredensial rahasia ke GitHub.

## Menjalankan Secara Lokal

```bash
npm install
npm run dev
```

Aplikasi berjalan di `http://localhost:3000`.

## Pengujian & Build Produksi

```bash
npm run lint           # Pemeriksaan tipe TypeScript
npm test               # Unit test (audio, ekspresi, lip-sync, kinematika, memori, katalog VRM)
npx eslint firestore.rules
npm run build          # Build frontend Vite ke dist/
npm run build:server   # Bundle server Express + WebSocket ke dist/server.js
npm start              # Jalankan server produksi (node server.ts pada Node 22+)
```

## GitHub Actions CI

Repositori ini sudah dilengkapi workflow `.github/workflows/ci.yml` yang otomatis menjalankan instalasi dependensi, pemeriksaan TypeScript, seluruh unit test, validasi aturan keamanan Firestore, build frontend, dan build server pada setiap `push` dan `pull_request` ke branch `main` atau `master`.

## Firebase & Aturan Keamanan

Sinkronisasi memori cloud menggunakan `firebase-applet-config.json` (konfigurasi klien publik) dan aturan ketat di `firestore.rules` (hanya pemilik akun Google terverifikasi yang dapat membaca/menulis datanya sendiri).

## Kredit Model 3D (Lisensi Sumber Terbuka)

- **Almighty** (`founden-bot/free-vrm-avatars`, lisensi CC-BY): `singer.vrm`, `fox.vrm`, `sheepgirl.vrm`, `singer-stage.vrm`.
- **Xenoah/TenTenV** (lisensi CC0): `akane.vrm` (茜犬).
- **pixiv / VRoid Project** (`madjin/vrm-samples`, lisensi CC0), **vrm-c/UniVRM**, **vrm-c/vrm-specification**, dan **pixiv/three-vrm**.
