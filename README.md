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

## Aturan undian
- Satu username hanya bisa masuk sekali per ronde.
- Pemenang yang sah masuk riwayat dan tidak bisa menang lagi sampai **Clear History**.
- Pemenang yang hangus atau diganti lewat Elim ulang tidak bisa ikut lagi sampai **Reset Peserta**.
- Saat eliminasi, maksimal 24 kartu ditampilkan; sisanya muncul sebagai "+N lainnya" dan ikut berkurang. Peserta yang tersingkir di satu ronde tetap boleh ikut ronde berikutnya.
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
