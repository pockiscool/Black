# BBM Classic Private Webchat (Cloudflare Workers + Durable Objects)

## Isi Paket
- `package.json` — Konfigurasi dependensi Wrangler
- `wrangler.toml` — Konfigurasi Cloudflare Workers & Durable Objects
- `src/index.js` — Script lengkap backend WebSocket + frontend BBM Classic

## Cara Instal & Deploy ke Cloudflare
1. Ekstrak file ZIP ini ke sebuah folder.
2. Buka terminal/CMD di dalam folder tersebut.
3. Jalankan perintah berikut secara berurutan:
   ```bash
   npm install
   npx wrangler login
   npm run deploy
   ```
4. Setelah selesai, Wrangler akan menampilkan URL publik aplikasi Anda (`https://bbm-classic-webchat.<subdomain>.workers.dev`).
