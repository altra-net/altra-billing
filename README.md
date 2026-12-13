# ALTRA-BILLING — Armbian STB & MikroTik ROS v6 Edition

**ALTRA-BILLING** adalah sistem manajemen penagihan layanan internet (*WiFi Billing Management System*) untuk **RT-RW Net** dan **ISP Lokal** yang dirancang ringan (*zero-dependency*) agar dapat berjalan **24 jam non-stop di STB Armbian** (HG680P, B860H, dll.).

Dilengkapi database terpusat (`data/database.json`), monitor suhu CPU/RAM STB, **Auto-Isolir 1 Mbps MikroTik RouterOS v6 (API port 8728)**, **Message Template Studio**, **Portal Pelanggan**, serta mesin **Cron Job Otomatis** untuk penerbitan tagihan dan notifikasi WhatsApp & Telegram.

## Fitur Utama

- **Dashboard & Analitik Real-Time:** KPI pelanggan aktif/isolir, pendapatan bulanan, tunggakan, kolektibilitas, dan grafik Chart.js 6 bulan terakhir.
- **Auto-Isolir 1 Mbps MikroTik RouterOS v6:** Otomatis menurunkan profil PPPoE ke `ISOLIR-1M` & memutus (*kick*) sesi aktif pada H+3 keterlambatan, serta **Auto-Restore** ke profil paket normal saat seluruh tunggakan jatuh tempo dilunasi.
- **Database Terpusat & Cron Otomatis STB Armbian:** Admin, Kolektor, dan Portal Pelanggan berbagi data real-time; dilengkapi backup harian otomatis (14 hari terakhir) dan monitor suhu CPU/RAM/Uptime STB.
- **Manajemen Pelanggan & Paket:** CRUD lengkap, normalisasi nomor WA (`08` -> `628`), **Export Excel (`.xlsx`)**, dan **Import Excel/CSV**.
- **Tagihan, Pembayaran & Cetak PDF:** Generate tagihan massal, pencatatan pelunasan (Tunai/Transfer/QRIS), cetak **Invoice A4** (dengan logo usaha kustom) & **Struk Thermal 80mm**.
- **Message Template Studio:** 8 template bawaan WA & Telegram, editor variabel dinamis, konverter format WA <-> Telegram, Live Preview, Uji Kirim API, dan riwayat log.
- **Multi-Role & Portal Pelanggan:** Pemisahan hak akses Admin vs Kolektor, fitur Ganti Password Sendiri, serta Portal Cek Tagihan Mandiri via nomor WhatsApp.

## Instalasi Cepat 1 Langkah di STB Armbian

```bash
git clone https://github.com/adhyhimlu-hue/altra-billing.git /var/www/altra-billing
cd /var/www/altra-billing
sudo bash install-armbian.sh
```

Setelah selesai, buka di browser HP atau laptop pada jaringan lokal:
- **Dashboard Admin & Kolektor:** `http://<IP-STB>:8088/`
- **Portal Cek Tagihan Pelanggan:** `http://<IP-STB>:8088/?portal=pelanggan`

## Akun Default (Login Awal)

| Role | Username | Password | Hak Akses |
| --- | --- | --- | --- |
| **Admin** | `admin` | `admin123` | Akses penuh semua menu + Monitor STB, Cron & MikroTik |
| **Kolektor** | `kolektor1` | `123456` | Dashboard, Tagihan & Bayar, Laporan Keuangan (Setoran Pribadi), dan Akun Saya |

> **Penting:** Segera ubah password default melalui menu **Akun Saya -> Ganti Password Sendiri** dan hapus data dummy melalui **Integrasi API & Set -> Hapus Data Dummy** sebelum digunakan operasional.

## Konfigurasi MikroTik RouterOS v6 (Terminal Winbox)

```rsc
/ip service enable api
/ppp profile add name=ISOLIR-1M rate-limit=1M/1M
/user add name=billing group=full password=PASSWORD_KUAT
```

## Perintah Pengelolaan Harian STB Armbian

```bash
systemctl status altra-billing
journalctl -u altra-billing -f
curl -X POST http://127.0.0.1:8088/api/cron/run
cd /var/www/altra-billing && git pull origin main && systemctl restart altra-billing
```
# altra-billing
