# Mekanisme Isolir Otomatis & Auto-Restore (STB Armbian + MikroTik ROS v6)

## 1. Timeline Otomatis Cron Harian (08:00)
- **H-3:** Kirim WA Pengingat Sebelum Jatuh Tempo (koneksi normal).
- **H-0 (Hari-H):** Kirim WA Tagihan Jatuh Tempo (koneksi normal).
- **H+1:** Status tagihan otomatis berubah menjadi `Jatuh Tempo`.
- **H+3 (atau lebih):** Status pelanggan diubah ke `Isolir`, profil PPPoE MikroTik diturunkan ke `ISOLIR-1M` (1 Mbps), sesi PPPoE aktif di-kick, WA Pemberitahuan Isolir dikirim, dan rekap dikirim ke Telegram Admin.

## 2. Auto-Restore Saat Pembayaran Lunas
- Saat Admin/Kolektor menandai tagihan **Lunas** dan tidak ada lagi tagihan jatuh tempo lainnya, status pelanggan otomatis kembali ke `Aktif`.
- Server STB mengembalikan profil PPPoE ke profil paket normal dan me-restart sesi PPPoE aktif pelanggan secara otomatis.

## 3. Konfigurasi Wajib MikroTik ROS v6
```rsc
/ip service enable api
/ppp profile add name=ISOLIR-1M rate-limit=1M/1M
/user add name=billing group=full password=PASSWORD_KUAT
```
