# point.md — Catatan Diskusi (lanjutkan dari sini)

## Preferensi user
- Catat setiap poin diskusi di `point.md`, terutama sebelum limit token, agar bisa diunduh dan dilanjutkan di akun lain.
- Bahasa: Indonesia.

## Permintaan awal (13 Des 2026)
Aplikasi web Giveaway Real-Time untuk TikTok Live.
- Backend: Node.js, Express, Socket.io, tiktok-live-connector.
- Frontend: HTML/CSS (dark glassmorphism, responsif portrait/landscape), Vanilla JS, Web Audio API, canvas-confetti (CDN).
- Fitur: connect/disconnect username, status + penonton, kata kunci (default `!ikut`), registrasi anti-duplikat, animasi masuk bounce + avatar, Start Draw / Reset / Clear History, mode overlay transparan & chroma #00FF00, mute, undian slot machine + ticking melambat, kartu pemenang + confetti, countdown klaim "HADIR" (default 30 dtk), re-roll, riwayat pemenang.
- Output: package.json, server.js, public/index.html, public/style.css, public/app.js + panduan instalasi. Kode lengkap, tanpa disingkat.

## Keputusan teknis
- tiktok-live-connector **2.6.0** (ESM, Node >= 20). Field v3: `data.user.displayId` (username), `data.content` (komentar), `data.user.avatarThumb.urlList`, `data.total` (penonton).
- Server menjadi sumber kebenaran (peserta, pemenang, timer) supaya dashboard dan overlay OBS sinkron.
- Overlay bisa lewat tombol atau URL `?overlay=transparent` / `?overlay=green`.
- Riwayat hanya berisi pemenang SAH; yang hangus dikeluarkan dari ronde sampai Reset Peserta.
- Riwayat disimpan di memori server (hilang jika server dimatikan).

## Status (13 Des 2026)
- [x] Cek library
- [x] Backend (server.js, package.json)
- [x] Frontend (public/index.html, style.css, app.js) + README.md
- [x] Uji dengan peserta simulasi: daftar, undian, klaim HADIR, re-roll, waktu habis, overlay chroma, layar portrait — lolos
- [ ] Belum diuji: koneksi ke LIVE TikTok asli (jaringan sandbox memblokir TikTok) dan suara didengar langsung

## File
tiktok-giveaway/ : package.json, server.js, README.md, point.md, public/{index.html, style.css, app.js}

## Langkah berikutnya (kalau dilanjutkan di akun lain)
1. Upload tiktok-giveaway.zip (sudah berisi point.md) ke chat baru.
2. Jalankan `npm install && npm start`, coba Connect saat LIVE; bila error, kirim teks log terminal.

## Ide pengembangan (belum diminta/dikerjakan)
- Simpan riwayat ke file agar tidak hilang saat restart.
- Tombol sahkan manual jika komentar HADIR tidak terbaca.

## Diskusi 2 (13 Des 2026)
- User mengirim link https://github.com/miqdadbadjuber/anti-slop (tanpa instruksi).
- Isinya: aturan untuk AI coding agent agar UI, teks, dan kode tidak generik (MIT). Mode "During" (saat membangun) dan "After" (audit, temuan disetujui user dulu).
- Usulan: audit aplikasi giveaway dengan mode "After". User menjawab IYA.

## Diskusi 3 (13 Des 2026)
- Audit antislop selesai: anti-slop/audit-001-2026-12-13.md (13 temuan: 8 tinggi, 4 sedang, 1 rendah).
- **Menunggu user memilih nomor yang diperbaiki** (dan untuk no. 9: glassmorphism dipertahankan atau dikurangi). Belum ada kode diubah.
- Saran: perbaiki 1-8 dulu.

## Diskusi 4 (13 Des 2026)
- User: "maish sama aja" (masih sama). Temuan audit memang belum diterapkan saat itu.
- Sudah diterapkan no. 1-13. Tema baru: tiket undian (tinta gelap, krem, kuning), tanpa gradien pink-ungu dan emoji, blur hanya di kartu pemenang. Tambah tombol Batalkan.
- Laporan: anti-slop/audit-001-followup-2026-12-13.md. Menunggu tanggapan user soal tampilan baru.

## Diskusi 5 (13 Des 2026)
- User kirim screenshot bar kontrol overlay (Start Draw, Re-roll, Suara, Keluar overlay) dan minta: bar itu dihapus, tambah **sistem elim** (bukan roll).
- Bar overlay dihapus total (HTML, CSS, JS). Overlay sekarang bersih; kontrol hanya dari dashboard. Esc tetap keluar dari overlay di tab dashboard.
- Mesin slot diganti arena eliminasi: kartu tiket peserta tersingkir acak satu per satu (dicoret lalu hilang), penghitung "N tersisa", makin lambat di akhir, yang terakhir jadi pemenang lalu klaim HADIR seperti sebelumnya.
- Re-roll diganti **Elim ulang**: pemenang yang tidak hadir dikeluarkan, eliminasi diulang dari awal di antara peserta yang tersisa. Tombol Start Draw menjadi **Mulai Eliminasi**.
- Teknis: server membuat urutan tersingkir (Fisher-Yates, crypto randomInt) + jadwal waktu; klien memutar jadwal itu sehingga dashboard dan overlay OBS sama persis, juga bila overlay dibuka di tengah proses. Maks 24 kartu tampil, sisanya "+N lainnya". Event socket: `draw:start`, `draw:again` (dulu `draw:reroll`).
- Diuji (server.js dan app.js asli di Chromium, library diganti stub karena jaringan sandbox mati): 10 dan 38 peserta, elim ulang, klaim HADIR, overlay chroma sinkron, bar tidak ada, Esc keluar overlay, tanpa galat.
- Belum diuji: koneksi LIVE asli, suara didengar langsung, OBS asli.
- Ide lanjutan (belum diminta): pilih jumlah pemenang per ronde, kecepatan eliminasi bisa diatur, simpan riwayat ke file.

