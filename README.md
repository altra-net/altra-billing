# ALTRA-BILLING — Sistem Manajemen Billing WiFi, WhatsApp Gateway & Auto-Isolir MikroTik

![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933?logo=node.js&logoColor=white)
![MikroTik](https://img.shields.io/badge/MikroTik-RouterOS%20v6%20%26%20v7-293239)
![Armbian](https://img.shields.io/badge/Target-STB%20Armbian%20%2F%20Linux-0F172A)
![License](https://img.shields.io/badge/License-MIT-blue)

**ALTRA-BILLING** adalah aplikasi manajemen penagihan internet (*WiFi Billing Management System*) untuk **RT-RW Net** dan **ISP Lokal** yang ringan, mandiri, dan dirancang untuk berjalan **24 jam non-stop di STB Armbian** (Amlogic S905X, B860H, HG680P, Orange Pi, Raspberry Pi, maupun VPS Linux) serta dapat dibungkus menjadi aplikasi desktop Linux via **Electron**.

---

## Fitur Utama

- **Dashboard Interaktif & Grafik Keuangan:** KPI real-time (pelanggan aktif/isolir, pendapatan bulan berjalan, kolektibilitas, total tunggakan), grafik tren 6 bulan, dan distribusi status invoice (*Chart.js*).
- **Manajemen Pelanggan & Paket Layanan:** CRUD pelanggan & paket bandwidth, sinkronisasi nama profil PPPoE MikroTik, serta **Import/Export Excel (`.xlsx`/`.csv`)**.
- **Tagihan Massal, Pembayaran & Cetak Dokumen:** Generate tagihan bulanan massal, pencatatan pembayaran dengan biaya tambahan/diskon, cetak **Invoice PDF A4** (dengan logo usaha & QRIS otomatis) dan **Struk Thermal 80mm**.
- **WhatsApp Gateway Multi-Engine:**
  - **Baileys Built-in (Scan QR di STB Armbian):** Tanpa biaya langganan pihak ketiga, dilengkapi validasi nomor `onWhatsApp()`, pelindung anti-crash Node.js v20, `makeCacheableSignalKeyStore`, dan pemulihan otomatis sesi Signal yang rusak.
  - **Gateway Eksternal:** Mendukung **Fonnte**, **MPWA** (`api_key`, `sender`, `number`, `message`), **Wablas**, dan **Generic / External Baileys** yang diteruskan melalui backend server STB (bebas error CORS browser).
- **Telegram Bot API:** Kirim notifikasi pembayaran masuk, laporan rekap keuangan, dan laporan eksekusi Cron harian otomatis ke admin/grup Telegram.
- **Auto-Isolir 1 Mbps & Auto-Restore MikroTik (ROS v6 & v7):**
  - Mendukung **Binary API (Port 8728)** untuk RouterOS v6 & v7.
  - Mendukung **REST API HTTP (80) / HTTPS (443)** untuk RouterOS v7 (mendukung *self-signed SSL*).
  - Memindahkan profil PPPoE ke `ISOLIR-1M` dan memutus sesi aktif (*kick*) otomatis saat jatuh tempo H+3, lalu mengembalikan (*restore*) ke profil normal otomatis saat tagihan dilunasi.
- **Pembayaran QRIS (Statis & Dinamis Auto-Nominal):** Menghasilkan kode QRIS dinamis sesuai nominal tagihan (*EMVCo CRC-16 CCITT*) yang tampil di **Portal Pelanggan**, **Modal Bayar Kolektor**, dan **Invoice PDF A4**.
- **Message Template Studio:** Editor template pesan WhatsApp & Telegram dengan variabel dinamis, *Live Preview* gelembung chat, konversi format WA ↔ Telegram, uji kirim langsung, dan riwayat log API.
- **Multi-Role (Admin & Kolektor) & Portal Pelanggan:** Pembatasan akses khusus Kolektor (rekap setoran per penagih) serta Portal Mandiri Pelanggan untuk cek tagihan via nomor WhatsApp.
- **Monitor STB Armbian & Backup Otomatis:** Pantau suhu CPU, RAM, *load average*, *uptime*, serta backup harian otomatis `data/database.json` (retensi 14 hari).

---

## Struktur Direktori

```text
altra-billing/
├── index.html                          # Frontend WebApp (Tailwind CSS, Chart.js, XLSX, jsPDF, QRCode)
├── server.js                           # Backend Server Node.js, Baileys WA, Telegram, MikroTik API & Cron
├── package.json                        # Konfigurasi dependensi & Electron Builder
├── install-armbian.sh                  # Installer otomatis STB Armbian (Node.js, systemd, crontab)
├── main.js                             # Entry point Electron Desktop App
├── build/
│   └── icon.svg                        # Ikon aplikasi
├── scripts/
│   └── build-linux.sh                  # Skrip build Linux AppImage / DEB / tar.gz
├── .github/workflows/
│   └── release-linux.yml               # GitHub Actions CI/CD rilis Linux otomatis
├── MEKANISME-ISOLIR-OTOMATIS.md        # Penjelasan alur Cron & Auto-Isolir MikroTik
├── PANDUAN-UPDATE.md                   # Panduan update aplikasi tanpa kehilangan data
└── data/                               # (Otomatis dibuat saat runtime, diabaikan oleh .gitignore)
    ├── database.json                   # Database utama aplikasi
    ├── backups/                        # Backup harian otomatis (maks. 14 file)
    └── baileys-auth/                   # Kredensial sesi WhatsApp Baileys
```

---

## Persyaratan Sistem

- **OS:** Armbian (Debian/Ubuntu ARM64/ARMhf), Ubuntu/Debian Server, atau Linux Desktop.
- **Runtime:** Node.js **v20.x** (minimal v18+).
- **Jaringan:** Akses jaringan lokal ke Router MikroTik (port `8728` untuk Binary API atau `80`/`443` untuk REST API v7) dan akses internet untuk WhatsApp Baileys / Telegram API.

---

## Instalasi di STB Armbian

### Opsi 1 — Instalasi Otomatis dari GitHub (Disarankan)

```bash
git clone https://github.com/adhyhimlu-hue/altra-billing.git /var/www/altra-billing
cd /var/www/altra-billing
sudo bash install-armbian.sh
```

*(Anda dapat mengganti URL repositori dengan variabel lingkungan: `REPO_URL=https://github.com/USERNAME/altra-billing.git sudo bash install-armbian.sh`.)*

### Opsi 2 — Instalasi dari Paket ZIP

```bash
cd /root
unzip -o altra-billing-perfected.zip
cd altra-billing
sudo bash install-armbian.sh
```

Skrip `install-armbian.sh` akan otomatis:
1. Memasang `git`, `curl`, dan **Node.js 20.x** jika belum terpasang.
2. Mencadangkan `data/database.json` lama (jika ada) ke `/root/altra-database-backup-*.json`.
3. Menyalin file aplikasi ke `/var/www/altra-billing` dan menjalankan `npm install --omit=dev`.
4. Membuat serta mengaktifkan layanan `systemd` **`altra-billing.service`** pada port **`8088`**.
5. Menjadwalkan **Cron harian pukul 08:00** untuk tagihan otomatis, pengingat WA, dan auto-isolir MikroTik.

### Akses Aplikasi

- **Dashboard Admin / Kolektor:** `http://<IP-STB-ANDA>:8088/`
- **Portal Pelanggan Mandiri:** `http://<IP-STB-ANDA>:8088/?portal=pelanggan`

**Kredensial Login Default:**
| Role | Username | Password |
| :--- | :--- | :--- |
| **Admin** | `admin` | `admin123` |
| **Kolektor** | `kolektor1` | `123456` |

> **Penting:** Segera ubah password bawaan melalui menu **Akun Saya → Ganti Password Sendiri** setelah login pertama kali.

---

## Konfigurasi Integrasi

### 1. WhatsApp Baileys Built-in (STB Armbian)

1. Buka menu **Integrasi API & Set → WhatsApp Gateway API**.
2. Ubah **Format Payload / Engine** ke **`Baileys Built-in (Scan QR di STB Armbian)`**.
3. Klik tombol **Hubungkan / QR**, tunggu 3–5 detik hingga gambar QR Code tampil.
4. Pindai QR Code dari **WhatsApp HP → Perangkat Tertaut → Tautkan Perangkat** hingga badge status berubah menjadi **`CONNECTED`**.
5. Isi **No. WhatsApp CS / Admin** di panel *Profil Usaha / ISP*, klik **Simpan Semua Pengaturan**, lalu tekan **Tes Kirim WA**.

### 1b. WhatsApp Gateway MPWA (POST & GET) / Custom WA Gateway

1. Buka menu **Integrasi API & Set → WhatsApp Gateway API**.
2. Pilih **Format Payload / Engine:** **`MPWA (api_key, sender, number, message)`**.
3. Isi **Endpoint URL (POST):** `https://domain-mpwa.com/send-message` (atau alamat IP lokal server MPWA Anda, mis. `http://192.168.88.252:8000/send-message`).
4. Isi **API Key / Authorization Token** sesuai API Key di dashboard MPWA Anda.
5. Isi **Nomor Pengirim / Sender (MPWA)** dengan nomor WhatsApp yang tertaut di MPWA (format `628...`).
6. Klik **Simpan Semua Pengaturan** lalu uji dengan tombol **Tes Kirim WA**.

### 2. MikroTik RouterOS v6 & v7 (Auto-Isolir 1 Mbps)

Jalankan perintah berikut di **WinBox → New Terminal** (aktifkan **Safe Mode `Ctrl + X`** terlebih dahulu):

```rsc
# 1. Buat profil bandwidth isolir 1 Mbps
/ppp profile add name=ISOLIR-1M rate-limit=1M/1M comment="Auto-Isolir ALTRA-BILLING"

# 2. Buat grup & akun API khusus billing (lebih aman dibanding group=full)
/user group add name=api-billing policy=read,write,api,test
/user add name=billing group=api-billing password=GANTI_PASSWORD_KUAT

# 3a. Opsi Binary API (Kompatibel ROS v6 & v7, batasi ke IP STB Armbian)
/ip service set api disabled=no port=8728 address=192.168.88.0/24

# 3b. Opsi REST API (Khusus ROS v7)
/ip service set www disabled=no port=80 address=192.168.88.0/24
```

Selanjutnya, pada menu **Integrasi API & Set → Integrasi MikroTik RouterOS v6 & v7**:
- Centang **Aktifkan Auto-Isolir MikroTik**, masukkan IP router, port (`8728`), username (`billing`), password, dan nama profil isolir (`ISOLIR-1M`).
- Pastikan **Nama Profil PPPoE MikroTik** pada menu **Paket Layanan** sama persis dengan daftar di **PPP → Profiles** WinBox, dan **Username PPPoE** pelanggan sama dengan **PPP → Secrets**.
- Klik **Simpan MikroTik** lalu tekan **Tes Koneksi MikroTik**.

### 3. Pembayaran QRIS (Statis & Dinamis)

1. Buka **Integrasi API & Set → Pembayaran QRIS**, centang **Aktifkan Pembayaran QRIS**.
2. Untuk **QRIS Dinamis (nominal otomatis terisi saat di-scan)**, tempel string QRIS statis Anda (diawali `000201...`) pada kolom **String Payload QRIS Statis**.
3. Untuk **QRIS Statis**, unggah gambar QRIS pada kotak *Upload QRIS*.

---

## Referensi Endpoint API Backend

| Method | Endpoint | Keterangan |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Cek status server & ketersediaan modul Baileys |
| `GET` | `/api/system` | Telemetri STB Armbian (suhu CPU, RAM, *load*, *uptime*, jumlah backup) |
| `GET` / `POST` | `/api/db` | Ambil atau simpan database `data/database.json` secara atomik |
| `GET` | `/api/wa/status` | Status koneksi WhatsApp Baileys & data QR Code (`base64`) |
| `POST` | `/api/wa/connect` | Inisialisasi koneksi WebSocket Baileys / minta QR baru |
| `POST` | `/api/wa/logout` | Putuskan sesi WhatsApp & bersihkan folder `data/baileys-auth` |
| `POST` | `/api/wa/send` | Kirim pesan WhatsApp (Baileys Built-in / Fonnte / MPWA / Wablas / Generic) |
| `POST` | `/api/tg/send` | Kirim pesan notifikasi via Telegram Bot API |
| `POST` | `/api/mikrotik/test` | Uji koneksi router MikroTik & cek ketersediaan profil `ISOLIR-1M` |
| `POST` | `/api/mikrotik/sync` | Eksekusi isolir atau restore profil PPPoE pelanggan secara manual |
| `POST` | `/api/cron/run` | Picu mesin Cron harian (mendukung header `x-cron-secret` jika `CRON_SECRET` diset) |

---

## Build Aplikasi Desktop Linux (Electron)

```bash
npm install
npm run build:linux
```

Hasil build (`.AppImage`, `.deb`, `.tar.gz`, dan `SHA256SUMS.txt`) tersedia di folder `dist/`. Workflow GitHub Actions di `.github/workflows/release-linux.yml` juga otomatis membuat rilis saat tag versi (mis. `v2.3.1`) di-push ke GitHub.

---

## Troubleshooting

- **Error `bad-request (code 400)` saat kirim WhatsApp Baileys:**
  1. Pastikan nomor tujuan benar-benar terdaftar aktif di WhatsApp.
  2. Jika tetap muncul pada semua nomor, bersihkan sesi lama dan perbarui paket Baileys ke versi terbaru:
     ```bash
     cd /var/www/altra-billing
     rm -rf data/baileys-auth/*
     npm install @whiskeysockets/baileys@latest qrcode
     systemctl restart altra-billing
     ```
     Lalu pindai ulang QR Code dari menu **Integrasi API & Set**.
- **QR Code tidak muncul di browser:** Tekan `Ctrl + Shift + R` untuk membersihkan cache, pastikan indikator sidebar menampilkan **STB Server Sync**, lalu klik **Hubungkan / QR** satu kali dan tunggu 4 detik.
- **Limit 1 Mbps MikroTik tidak membatasi kecepatan pelanggan:** Jika aturan `fasttrack-connection` aktif di `/ip firewall filter`, paket PPPoE Simple Queue akan terlewati (*bypass*). Kecualikan trafik pelanggan isolir dari aturan FastTrack.
- **Cek Log Layanan Real-Time:**
  ```bash
  journalctl -u altra-billing -f
  ```

---

## Lisensi

Dirilis di bawah lisensi [MIT](LICENSE).
