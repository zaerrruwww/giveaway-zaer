// Dijalankan Vercel saat build: menulis public/config.js dari variabel lingkungan GIVEAWAY_SERVER.
import { writeFileSync } from 'node:fs';

const raw = (process.env.GIVEAWAY_SERVER || '').trim().replace(/\/+$/, '');
if (!raw) {
  console.warn('PERINGATAN: GIVEAWAY_SERVER kosong. Tampilan akan mencari server di alamat yang sama dengan halamannya.');
} else if (!/^https:\/\/[^\s'"]+$/.test(raw)) {
  console.error(`GIVEAWAY_SERVER harus alamat https penuh, contoh https://giveaway.up.railway.app (diterima: ${raw})`);
  process.exit(1);
}

writeFileSync(
  new URL('../public/config.js', import.meta.url),
  `// Dibuat otomatis oleh scripts/make-config.mjs\nwindow.GIVEAWAY_SERVER = ${JSON.stringify(raw)};\n`
);
console.log(`public/config.js ditulis (server: ${raw || 'alamat yang sama'})`);
