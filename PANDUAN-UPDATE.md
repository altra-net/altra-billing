# Panduan Update ALTRA-BILLING (Tanpa Kehilangan Data)

## 1. Update di STB Armbian
```bash
ssh root@IP_STB_ANDA
cp /var/www/altra-billing/data/database.json /var/www/altra-billing/data/database-sebelum-update.json
cd /var/www/altra-billing
git pull origin main
systemctl restart altra-billing
```
Lalu lakukan Hard Refresh (`Ctrl + Shift + R`) di browser.

## 2. Update di GitHub Pages / Browser Lokal
1. Backup database terlebih dahulu dari menu **Integrasi API & Set -> Backup Database (.json)**.
2. Timpa file `index.html` lama dengan versi terbaru.
3. Lakukan Hard Refresh (`Ctrl + Shift + R`).
