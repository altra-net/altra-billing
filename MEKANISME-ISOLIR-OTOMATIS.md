# Mekanisme Isolir Otomatis & Auto-Restore (STB Armbian + MikroTik ROS v6 & v7)

## 1. Protokol yang Didukung
- **Binary API (Port 8728):** Kompatibel dengan MikroTik **ROS v6** dan **ROS v7**.
- **REST API HTTP (Port 80) / HTTPS (Port 443):** Native **RouterOS v7** (`/rest/...`), mendukung *self-signed SSL*.

## 2. Timeline Otomatis Cron Harian (08:00)
- **H-3:** Kirim WA Pengingat Sebelum Jatuh Tempo.
- **H-0:** Kirim WA Tagihan Jatuh Tempo.
- **H+1:** Status tagihan berubah ke `Jatuh Tempo`.
- **H+3 (atau lebih):** Status pelanggan diubah ke `Isolir`, profil PPPoE diturunkan ke `ISOLIR-1M` (1 Mbps), sesi aktif di-kick, WA Isolir dikirim, dan rekap dikirim ke Telegram Admin.

## 3. Auto-Restore Saat Pembayaran Lunas
- Saat seluruh tagihan jatuh tempo pelanggan ditandai **Lunas**, profil PPPoE otomatis dikembalikan ke profil paket normal dan sesi aktif di-restart.
