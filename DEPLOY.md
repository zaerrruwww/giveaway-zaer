# Deploy: tampilan di Vercel, server di Railway atau Render

```
Browser / OBS / TikTok LIVE Studio
        |  https
        v
  Vercel (hanya file statis: public/)  ---- websocket ---->  Railway / Render (server.js)
                                                              Socket.io + koneksi ke TikTok LIVE
```

Kenapa dipisah: server ini menyimpan peserta, pemenang, dan timer di memori serta menjaga koneksi ke TikTok LIVE berjam-jam. Fungsi Vercel bisa berpindah instance dan koneksinya diputus saat batas durasi tercapai (menurut dokumentasi Vercel), jadi dashboard dan overlay bisa tidak sinkron. Server yang selalu menyala lebih cocok. Vercel cukup melayani tampilan.

## 0. Siapkan repositori
1. Taruh folder ini di repositori GitHub (disarankan private). `.gitignore` sudah menyembunyikan `node_modules` dan `.env`.
2. Buat kunci admin (simpan, jangan dibagikan):
   `node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"`

## 1. Server di Railway
1. Railway: **New Project > Deploy from GitHub repo**, pilih repositori ini. Perintah start otomatis `npm start`.
2. Tab **Variables**, isi:
   - `ADMIN_KEY` = kunci dari langkah 0
   - `HOST` = `0.0.0.0` (opsional, server sudah mendeteksi Railway)
   - `ALLOWED_ORIGINS` = diisi di langkah 3
3. **Settings > Networking > Generate Domain**. Catat alamatnya, mis. `https://giveaway-production.up.railway.app`.
4. Buka `alamat-itu/health`. Harus tampil `ok`.

### Alternatif: Render
Pakai `render.yaml` (New > Blueprint) atau buat **Web Service** manual: build `npm install`, start `npm start`, health check `/health`, variabel sama seperti di atas. Paket gratis Render biasanya menidurkan layanan saat sepi, yang memutus siaran. Cek kebijakan terbaru kedua platform sebelum memilih paket.

## 2. Tampilan di Vercel
1. Vercel: **Add New > Project**, impor repositori yang sama. Framework: **Other** (sisanya sudah diatur `vercel.json`).
2. **Environment Variables**: `GIVEAWAY_SERVER` = alamat server dari langkah 1 (`https://...`, tanpa garis miring di akhir).
3. Deploy. Catat alamat tampilan, mis. `https://giveaway.vercel.app`.

## 3. Izinkan Vercel di server
Di Railway/Render ubah `ALLOWED_ORIGINS` menjadi alamat Vercel, mis. `https://giveaway.vercel.app`. Beberapa alamat dipisah koma; `*.vercel.app` mengizinkan semua subdomain Vercel (termasuk preview). Restart server.

## 4. Pakai
- **Dashboard (kontrol):** buka sekali `https://giveaway.vercel.app/?key=KUNCI_ADMIN`. Kunci disimpan di browser itu dan dihapus dari alamat. Jangan bagikan alamat yang memuat `?key=`.
- **Overlay:** `https://giveaway.vercel.app/?overlay=transparent&sound=0` (atau `green`). Tanpa kunci, jadi hanya-lihat.
- **TikTok LIVE Studio:** Add source > Link, tempel alamat overlay di atas, ukuran 1080 x 1920 (portrait). Alamat https publik inilah yang menyelesaikan penolakan `localhost`. Jika overlay macet, tambahkan `&r=2` (ganti angkanya tiap kali).
- **OBS:** Browser Source dengan alamat overlay yang sama.

## Perlu diketahui
- Peserta dan riwayat ada di memori server. Restart atau deploy ulang menghapusnya. Jangan deploy saat siaran.
- Satu server = satu giveaway pada satu waktu. Semua pemegang kunci mengontrol giveaway yang sama.
- Kunci bocor? Ganti `ADMIN_KEY` di server lalu restart. Percobaan kunci salah dibatasi per alamat IP.
- Belum teruji: koneksi ke TikTok LIVE dari IP server cloud (TikTok bisa membatasinya). Jika Connect gagal, lihat log server dan kirim teksnya.
- Menjalankan lokal tetap sama: `npm install && npm start`, tanpa kunci.
- Uji sebelum deploy: `ADMIN_KEY=abc ALLOWED_ORIGINS=http://localhost:5000 npm start`.
