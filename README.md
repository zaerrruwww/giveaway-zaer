# Giveaway Live TikTok

## Instalasi
1. Pasang [Node.js](https://nodejs.org) versi 20 atau lebih baru (pilih LTS).
2. Ekstrak folder ini, buka terminal/CMD di dalamnya, lalu jalankan:

       npm install
       npm start

3. Buka http://localhost:3000

## Cara pakai
1. Mulai LIVE di TikTok, isi username tanpa `@`, klik **Connect**.
2. Penonton mengetik `!ikut` (bisa diganti).
3. Klik **Mulai Eliminasi**. Kartu peserta tersingkir satu per satu (acak) sampai tinggal satu orang. Dia mengetik `HADIR` sebelum waktu habis. Jika tidak, klik **Elim ulang** (eliminasi diulang tanpa dia). Tombol **Batalkan** (atau Esc) mengembalikan pemenang ke daftar peserta.

Coba dulu tanpa live: buka **Mode uji** di panel kiri.

## OBS / TikTok LIVE Studio
Tambahkan sumber Browser/Link dengan salah satu URL:
- `http://localhost:3000/?overlay=transparent` (OBS)
- `http://localhost:3000/?overlay=green` (pakai filter Chroma Key)

Overlay tidak punya bar tombol. Semua kontrol (mulai eliminasi, elim ulang, suara) dilakukan dari dashboard `http://localhost:3000` di browser biasa; overlay ikut sinkron. Di tab dashboard yang sedang overlay, tekan Esc untuk kembali.
Agar suara tidak dobel, klik tombol Suara di dashboard (mute), atau tambahkan `&sound=0` pada URL overlay.

## Deploy online (Vercel + Railway/Render)
Lihat **DEPLOY.md**. Tampilan di Vercel, server di Railway/Render, kontrol lewat kunci admin. Alamat https publiknya juga menyelesaikan masalah Add Link di TikTok LIVE Studio.

## Memasukkan overlay ke TikTok LIVE Studio
Dialog **Add source > Link** di TikTok LIVE Studio menolak alamat `localhost` / `127.0.0.1` (ini laporan pengembang lain, dan bisa berubah di versi LIVE Studio). Dua jalan keluar:

**A. Lewat OBS (paling andal)**
1. Di OBS tambahkan **Browser Source** ke `http://localhost:3000/?overlay=transparent&sound=0` (ukuran mis. 1080 x 1920 untuk portrait).
2. Klik **Start Virtual Camera** di OBS.
3. Di TikTok LIVE Studio, tambahkan sumber kamera dan pilih **OBS Virtual Camera**.

**B. Lewat tunnel HTTPS publik (tanpa OBS)**
1. Jalankan tunnel ke aplikasi ini, contohnya Cloudflare Tunnel: `cloudflared tunnel --url http://localhost:3000` (hasilnya alamat `https://....trycloudflare.com`).
2. Di LIVE Studio: **Add source > Link**, tempel `https://alamat-tunnel/?overlay=transparent&sound=0`, atur ukuran 1080 x 1920 (portrait) atau 1920 x 1080 (landscape).
3. LIVE Studio tidak punya tombol refresh untuk sumber Link. Jika overlay macet, ubah sumbernya dan tambahkan `&r=2` di akhir alamat (ganti angkanya tiap kali).

Keamanan: tampilan yang dibuka lewat tunnel otomatis **hanya-lihat**; tombol mulai, elim ulang, reset, dan pengaturan hanya bisa dipakai dari komputer host (`http://localhost:3000`). Tetap jangan bagikan alamat tunnel, karena siapa pun yang punya bisa melihat daftar peserta.

Saya belum bisa menguji TikTok LIVE Studio langsung. Jika Link gagal, pakai jalan A.

## Aturan undian
- Satu username hanya bisa masuk sekali per ronde.
- Pemenang yang sah masuk riwayat dan tidak bisa menang lagi sampai **Clear History**.
- Pemenang yang hangus atau diganti lewat Elim ulang tidak bisa ikut lagi sampai **Reset Peserta**.
- Sebelum tiap eliminasi ada fase memilih: sorotan kuning loncat acak di antara peserta yang masih ada, makin lambat, lalu mendarat di yang akan tersingkir (berkedip merah), baru kartunya hilang dan kotak yang tersisa membesar.
- **Tersingkir per putaran** (1 sampai 20, default 1) mengatur berapa orang yang dipilih tiap putaran. Tiga peserta terakhir selalu satu per satu. Perkiraan durasi tampil di bawah pengaturan kecepatan.
- Semua peserta tampil sebagai kotak persegi; ukuran kotak menyesuaikan otomatis agar semuanya muat. Jika terlalu banyak untuk menampilkan nama, kotak hanya berisi avatar (nama muncul saat kursor diarahkan).
- Peserta yang tersingkir di satu ronde tetap boleh ikut ronde berikutnya.
- Riwayat disimpan di memori: hilang jika server dimatikan.

## Jika gagal terhubung
- Pastikan akun sedang LIVE.
- `tiktok-live-connector` bukan API resmi dan memakai server tanda tangan pihak ketiga (Euler Stream)
  yang punya batas gratis. Jika kena batas, daftar API key di https://www.eulerstream.com lalu:
  - Windows (CMD): `set EULER_API_KEY=kunci_anda && npm start`
  - Mac/Linux: `EULER_API_KEY=kunci_anda npm start`
- Port bentrok: `set PORT=3001 && npm start` (Mac/Linux: `PORT=3001 npm start`).
- Suara tidak bunyi: klik sekali di halaman (aturan autoplay browser).
- Confetti butuh internet (CDN).
