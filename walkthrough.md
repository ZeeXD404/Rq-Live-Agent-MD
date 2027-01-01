# Security Summary

Audit keamanan dan kualitas aplikasi **Red Queen** selesai dilakukan dan seluruh temuan prioritas telah ditangani serta diverifikasi.

## Ringkasan Perlindungan

1. **Validasi URL Model VRM & Perlindungan Proxy (`/api/vrm-proxy`)**:
   - URL kustom di klien dan server menolak protokol selain `https:`, kredensial tertanam (`user:pass@`), port non-443, path traversal (`..`), serta host lokal/privat IPv4 maupun IPv6 (`localhost`, `127.0.0.1`, `169.254.169.254`, `[::1]`, `[::]`, `fe80:`, `fc/fd`).
   - Endpoint `/api/vrm-proxy` hanya mengizinkan domain GitHub/jsDelivr resmi, membatasi ukuran unduhan, menerapkan pembatasan laju per IP (24 permintaan/menit), dan memverifikasi header biner GLB (`glTF`) sebelum meneruskan data ke browser.
2. **Keamanan WebSocket & Header HTTP (`server.ts`)**:
   - Koneksi `/ws/live` memvalidasi kesamaan `Origin` terhadap host permintaan, membatasi laju pesan teks (20 pesan/10 detik per koneksi), serta membatasi ukuran payload audio/video base64 dan konteks memori (`init_memory`).
   - Server menonaktifkan header `X-Powered-By`, mengaktifkan `trust proxy`, dan mengirim header `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, serta `Permissions-Policy`.
3. **Kunci API Server-Side & Dependensi**:
   - `GEMINI_API_KEY` hanya dibaca di sisi server melalui `process.env` dan tidak pernah dikirim ke browser.
   - Audit dependensi (`bun audit`) memeriksa 285 paket tanpa kerentanan ditemukan.
4. **Aturan Keamanan Firestore (`firestore.rules`)**:
   - Setiap profil pengguna, riwayat pesan, dan memori fakta hanya dapat diakses oleh pemilik akun (`ownerId == request.auth.uid`).
   - Seluruh operasi tulis mewajibkan email terverifikasi (`email_verified == true`), daftar field ketat (`hasAll` dan `hasOnly`), batas panjang string/enum sesuai skema, field `ownerId`/`createdAt` tidak dapat diubah setelah dibuat, serta timestamp wajib berasal dari server (`request.time`).
   - Validasi ESLint pada `firestore.rules` lulus tanpa error dan aturan sudah di-deploy ke proyek Firebase aktif.

## PoC Verification

### 1. Validasi URL VRM & IPv6/Credential SSRF Protection
- **Pengujian**: Unit test `src/lib/vrmCatalog.test.ts` (`npm test`) menguji `https://[::1]/model.vrm`, `https://[::]/model.vrm`, `https://[fe80::1]/model.vrm`, `https://[fd00::1]/model.vrm`, `https://169.254.169.254/latest.vrm`, `https://user:pass@raw.githubusercontent.com/a/b/c/m.vrm`, `https://raw.githubusercontent.com:8443/a/b/c/m.vrm`, dan `https://raw.githubusercontent.com/a/b/c/../secret.vrm`.
- **Hasil**: Seluruh input berbahaya mengembalikan `null` dan ditolak sebelum permintaan jaringan dibuat.
- **Uji Endpoint Langsung**: Permintaan HTTP ke `/api/vrm-proxy` dengan URL metadata cloud, URL berkredensial, dan URL non-GLB diverifikasi mengembalikan status `400` / `415` pada server berjalan.

### 2. Memori Jangka Panjang & Sanitasi Konteks
- **Pengujian**: Unit test `src/lib/memory.test.ts` memverifikasi penghapusan karakter kontrol, pemotongan panjang maksimum, ekstraksi fakta eksplisit Bahasa Indonesia, deduplikasi case-insensitive, dan pembatasan jumlah fakta serta panjang konteks prompt (`<= 3800` karakter).
- **Uji WebSocket Langsung**: Pesan `init_memory` diteruskan ke sesi `gemini-4-live` sehingga Red Queen mengingat nama/preferensi pengguna saat menyapa dan merespons.

### 3. Integritas Build, Aturan Firestore, & Browser Live
- `npx eslint firestore.rules`: lulus (exit code 0).
- `npm run lint`, `npm test`, `npm run build`, dan `npm run build:server`: dijalankan dan diverifikasi di akhir alur verifikasi serta direplikasi pada `.github/workflows/ci.yml`.
- Verifikasi visual Playwright CLI pada latar belakang hitam murni (`#000000`), drag orbit kamera, pergantian ke model `Akane (Tema Merah)`, serta penyimpanan memori lintas reload.
