const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const net = require('net');
const crypto = require('crypto');

const PORT = Number(process.env.PORT || 8088);
const HOST = process.env.HOST || '0.0.0.0';
const ROOT_DIR = __dirname;
const DATA_DIR = path.join(ROOT_DIR, 'data');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const DB_FILE = path.join(DATA_DIR, 'database.json');
const CRON_SECRET = process.env.CRON_SECRET || '';
let isCronRunning = false;

const MONTH_NAMES = ['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
fs.mkdirSync(BACKUP_DIR, { recursive: true });

function readDatabase() {
  try { return fs.existsSync(DB_FILE) ? JSON.parse(fs.readFileSync(DB_FILE, 'utf8')) : null; }
  catch (err) { console.error('[DB] Gagal membaca database.json:', err.message); return null; }
}
function writeDatabaseAtomic(data) {
  const tmpFile = DB_FILE + '.' + process.pid + '.' + Date.now() + '.' + Math.random().toString(36).slice(2, 8) + '.tmp';
  fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpFile, DB_FILE);
}
function createDailyBackup(data, dateISO) {
  try {
    const backupPath = path.join(BACKUP_DIR, 'db-' + dateISO + '.json');
    if (!fs.existsSync(backupPath)) {
      fs.writeFileSync(backupPath, JSON.stringify(data, null, 2), 'utf8');
      const files = fs.readdirSync(BACKUP_DIR).filter(f => f.startsWith('db-') && f.endsWith('.json')).sort().reverse();
      files.slice(14).forEach(oldFile => fs.unlinkSync(path.join(BACKUP_DIR, oldFile)));
    }
  } catch (err) { console.error('[BACKUP] Gagal:', err.message); }
}
function getArmbianSystemInfo() {
  let cpuTempC = null;
  try {
    const raw = Number(fs.readFileSync('/sys/class/thermal/thermal_zone0/temp', 'utf8').trim());
    if (!Number.isNaN(raw) && raw > 0) cpuTempC = Number((raw > 1000 ? raw / 1000 : raw).toFixed(1));
  } catch (e) {}
  const totalMemMB = Math.round(os.totalmem() / 1024 / 1024);
  const usedMemMB = Math.max(0, totalMemMB - Math.round(os.freemem() / 1024 / 1024));
  const memPercent = totalMemMB ? Math.round((usedMemMB / totalMemMB) * 100) : 0;
  const upSec = Math.floor(os.uptime());
  const uptimeText = Math.floor(upSec / 86400) + 'h ' + Math.floor((upSec % 86400) / 3600) + 'j ' + Math.floor((upSec % 3600) / 60) + 'm';
  let lanIp = '127.0.0.1';
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) { for (const netIf of nets[name] || []) { if (netIf.family === 'IPv4' && !netIf.internal) { lanIp = netIf.address; break; } } }
  let backupCount = 0;
  try { backupCount = fs.readdirSync(BACKUP_DIR).filter(f => f.startsWith('db-') && f.endsWith('.json')).length; } catch (e) {}
  return { hostname: os.hostname(), platform: os.platform() + ' (' + os.arch() + ')', nodeVersion: process.version, lanIp, port: PORT, cpuTempC, usedMemMB, totalMemMB, memPercent, loadAvg1m: Number((os.loadavg()[0] || 0).toFixed(2)), uptimeText, backupCount, dbInitialized: fs.existsSync(DB_FILE) };
}
function getNowParts(timezone = 'Asia/Makassar') {
  const full = new Intl.DateTimeFormat('sv-SE', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date());
  const [datePart, timePart] = full.split(' ');
  const [year, month, day] = datePart.split('-').map(Number);
  return { datePart, timePart, full, year, month, day };
}
function formatRupiah(num) { return 'Rp ' + (Number(num) || 0).toLocaleString('id-ID'); }
function formatDateIndo(iso) { if (!iso) return '-'; const p = String(iso).split(' ')[0].split('-'); return p.length === 3 ? (parseInt(p[2], 10) + ' ' + (MONTH_NAMES[parseInt(p[1], 10) - 1] || p[1]) + ' ' + p[0]) : iso; }
function formatPeriodName(m, y) { return MONTH_NAMES[(Number(m) || 1) - 1] + ' ' + y; }
function normalizeWhatsApp(phone) { let c = String(phone || '').replace(/\D/g, ''); if (c.startsWith('0')) c = '62' + c.slice(1); else if (c.startsWith('8')) c = '62' + c; return c; }
function escapeHtml(str) { return String(str ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function diffDaysISO(fromISO, toISO) { return Math.round((new Date(toISO + 'T00:00:00Z') - new Date(fromISO + 'T00:00:00Z')) / 86400000); }
function parseTemplate(body, map) { return String(body || '').replace(/\{([a-z_]+)\}/g, (m, k) => (map[k] !== undefined ? map[k] : m)); }
function buildVarMap(db, inv, cus, pkg) {
  return { nama: cus?.name || 'Pelanggan', id_pelanggan: cus?.id || '-', paket: pkg?.name || '-', tagihan: formatRupiah(inv.totalAmount), jatuh_tempo: formatDateIndo(inv.dueDate), bulan: formatPeriodName(inv.month, inv.year), status: inv.status || '-', invoice_id: inv.id || '-', metode_bayar: inv.paymentMethod || '-', tanggal_bayar: inv.paidAt || '-', nomor_rekening: db.settings?.bankInfo || '-', nama_isp: db.settings?.ispName || 'ALTRA-BILLING' };
}
function pushLog(db, channel, target, status, response, timestamp) {
  if (!Array.isArray(db.logs)) db.logs = [];
  db.logs.unshift({ id: 'LOG-CRON-' + Date.now() + '-' + Math.floor(100 + Math.random() * 900), timestamp, channel, target, status, response: String(response || '').slice(0, 250) });
  if (db.logs.length > 60) db.logs.length = 60;
}
async function sendWhatsAppServer(db, phone, message, timestamp) {
  const { waEndpoint, waApiKey, waPayloadType } = db.settings || {};
  if (!waEndpoint || !waApiKey) return { ok: false, skipped: true };
  const target = normalizeWhatsApp(phone);
  if (target.length < 10 || target.length > 15) return { ok: false, error: 'Nomor tidak valid' };
  let payload = { target, message };
  if (waPayloadType === 'wablas') payload = { phone: target, message };
  else if (waPayloadType === 'generic') payload = { number: target, message };
  try {
    const res = await fetch(waEndpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': waApiKey }, body: JSON.stringify(payload) });
    const text = await res.text();
    pushLog(db, 'WhatsApp (Cron)', target, res.ok ? 'Berhasil' : 'Gagal', text || ('HTTP ' + res.status), timestamp);
    return { ok: res.ok };
  } catch (err) { pushLog(db, 'WhatsApp (Cron)', target, 'Gagal', err.message, timestamp); return { ok: false, error: err.message }; }
}
async function sendTelegramServer(db, htmlMessage, timestamp) {
  const { tgBotToken, tgChatId } = db.settings || {};
  if (!tgBotToken || !tgChatId) return { ok: false, skipped: true };
  try {
    const res = await fetch('https://api.telegram.org/bot' + tgBotToken + '/sendMessage', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: tgChatId, text: htmlMessage, parse_mode: 'HTML' }) });
    const data = await res.json();
    const ok = res.ok && data.ok;
    pushLog(db, 'Telegram (Cron)', tgChatId, ok ? 'Berhasil' : 'Gagal', data.description || 'OK', timestamp);
    return { ok };
  } catch (err) { pushLog(db, 'Telegram (Cron)', tgChatId, 'Gagal', err.message, timestamp); return { ok: false, error: err.message }; }
}
class MikroTikROS6Client {
  constructor({ host, port = 8728, user, password, timeout = 6000 }) { this.host = host; this.port = Number(port) || 8728; this.user = user; this.password = password || ''; this.timeout = timeout; this.socket = null; this.buffer = Buffer.alloc(0); this.currentSentence = []; this.pending = null; }
  static encodeLength(len) { if (len < 0x80) return Buffer.from([len]); if (len < 0x4000) return Buffer.from([(len >> 8) | 0x80, len & 0xff]); if (len < 0x200000) return Buffer.from([(len >> 16) | 0xc0, (len >> 8) & 0xff, len & 0xff]); if (len < 0x10000000) return Buffer.from([(len >> 24) | 0xe0, (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff]); return Buffer.from([0xf0, (len >> 24) & 0xff, (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff]); }
  static encodeSentence(words) { const parts = words.map(w => { const b = Buffer.from(String(w), 'utf8'); return Buffer.concat([MikroTikROS6Client.encodeLength(b.length), b]); }); parts.push(Buffer.from([0])); return Buffer.concat(parts); }
  static decodeLength(buf, offset) { if (offset >= buf.length) return null; const b0 = buf[offset]; if ((b0 & 0x80) === 0) return { length: b0, bytesRead: 1 }; if ((b0 & 0xc0) === 0x80) return buf.length - offset < 2 ? null : { length: ((b0 & 0x3f) << 8) | buf[offset + 1], bytesRead: 2 }; if ((b0 & 0xe0) === 0xc0) return buf.length - offset < 3 ? null : { length: ((b0 & 0x1f) << 16) | (buf[offset + 1] << 8) | buf[offset + 2], bytesRead: 3 }; if ((b0 & 0xf0) === 0xe0) return buf.length - offset < 4 ? null : { length: ((b0 & 0x0f) << 24) | (buf[offset + 1] << 16) | (buf[offset + 2] << 8) | buf[offset + 3], bytesRead: 4 }; return buf.length - offset < 5 ? null : { length: buf.readUInt32BE(offset + 1), bytesRead: 5 }; }
  static parseAttrs(words) { const obj = {}; for (let i = 1; i < words.length; i++) { const w = words[i]; if (w.startsWith('=')) { const eq = w.indexOf('=', 1); if (eq !== -1) obj[w.slice(1, eq)] = w.slice(eq + 1); } } return obj; }
  connect() { return new Promise((resolve, reject) => { const sock = net.createConnection({ host: this.host, port: this.port }); this.socket = sock; sock.setTimeout(this.timeout); const onErr = err => reject(new Error('Koneksi MikroTik gagal: ' + err.message)); sock.once('error', onErr); sock.once('timeout', () => { sock.destroy(); reject(new Error('Timeout koneksi ke MikroTik')); }); sock.once('connect', () => { sock.removeListener('error', onErr); sock.on('data', chunk => this._onData(chunk)); sock.on('error', err => { if (this.pending) { const p = this.pending; this.pending = null; p.reject(err); } }); sock.on('close', () => { if (this.pending) { const p = this.pending; this.pending = null; p.reject(new Error('Koneksi MikroTik terputus')); } }); resolve(); }); }); }
  _onData(chunk) { this.buffer = Buffer.concat([this.buffer, chunk]); let offset = 0; while (offset < this.buffer.length) { const d = MikroTikROS6Client.decodeLength(this.buffer, offset); if (!d) break; if (d.length === 0) { offset += d.bytesRead; const s = this.currentSentence; this.currentSentence = []; if (s.length) this._handleSentence(s); continue; } const start = offset + d.bytesRead, end = start + d.length; if (this.buffer.length < end) break; this.currentSentence.push(this.buffer.toString('utf8', start, end)); offset = end; } if (offset > 0) this.buffer = this.buffer.slice(offset); }
  _handleSentence(s) { if (!this.pending) return; const type = s[0], attrs = MikroTikROS6Client.parseAttrs(s); if (type === '!re') this.pending.rows.push(attrs); else if (type === '!trap') this.pending.trapError = attrs.message || 'MikroTik trap error'; else if (type === '!fatal') { const p = this.pending; this.pending = null; p.reject(new Error(s[1] || 'Fatal error')); } else if (type === '!done') { const p = this.pending; this.pending = null; if (p.trapError) p.reject(new Error(p.trapError)); else p.resolve({ rows: p.rows, done: attrs }); } }
  exec(words) { return new Promise((resolve, reject) => { if (!this.socket || this.socket.destroyed) return reject(new Error('Socket MikroTik tidak aktif')); this.pending = { resolve, reject, rows: [], trapError: null }; this.socket.write(MikroTikROS6Client.encodeSentence(words)); }); }
  async login() { const res = await this.exec(['/login', '=name=' + this.user, '=password=' + this.password]); if (res.done && res.done.ret) { const ch = Buffer.from(res.done.ret, 'hex'); const md5 = crypto.createHash('md5').update(Buffer.concat([Buffer.from([0]), Buffer.from(this.password, 'utf8'), ch])).digest('hex'); await this.exec(['/login', '=name=' + this.user, '=response=00' + md5]); } }
  close() { if (this.socket && !this.socket.destroyed) this.socket.destroy(); }
}
async function syncCustomerMikroTik(db, cus, action, timestamp) {
  const s = db.settings || {}; if (!s.mtEnabled) return { ok: false, skipped: true };
  if (!s.mtHost || !s.mtUser) return { ok: false, error: 'Host/Username MikroTik belum diisi.' };
  const pppoeUser = String(cus?.pppoe || '').trim(); if (!pppoeUser) return { ok: false, error: 'Username PPPoE kosong.' };
  const pkg = (db.packages || []).find(p => p.id === cus.packageId);
  const targetProfile = action === 'isolir' ? String(s.mtIsolirProfile || 'ISOLIR-1M').trim() : String(pkg?.mikrotikProfile || pkg?.name || 'default').trim();
  const client = new MikroTikROS6Client({ host: s.mtHost, port: s.mtPort || 8728, user: s.mtUser, password: s.mtPassword || '' });
  try { await client.connect(); await client.login(); const sec = await client.exec(['/ppp/secret/print', '?name=' + pppoeUser]); if (!sec.rows.length) throw new Error('PPPoE secret tidak ditemukan.'); await client.exec(['/ppp/secret/set', '=.id=' + sec.rows[0]['.id'], '=profile=' + targetProfile]); const act = await client.exec(['/ppp/active/print', '?name=' + pppoeUser]); let kicked = 0; for (const a of act.rows) { if (a['.id']) { await client.exec(['/ppp/active/remove', '=.id=' + a['.id']]); kicked++; } } const msg = 'Profil ' + pppoeUser + ' -> ' + targetProfile + ' (' + kicked + ' sesi di-kick)'; pushLog(db, 'MikroTik ROS6', pppoeUser, 'Berhasil', msg, timestamp); return { ok: true, profile: targetProfile, kicked, message: msg }; }
  catch (err) { pushLog(db, 'MikroTik ROS6', pppoeUser, 'Gagal', err.message, timestamp); return { ok: false, error: err.message }; } finally { client.close(); }
}
async function testMikroTikConnection(cfg) {
  if (!cfg.mtHost || !cfg.mtUser) return { ok: false, error: 'Host/IP dan Username MikroTik wajib diisi.' };
  const client = new MikroTikROS6Client({ host: cfg.mtHost, port: cfg.mtPort || 8728, user: cfg.mtUser, password: cfg.mtPassword || '' });
  try { await client.connect(); await client.login(); const idRes = await client.exec(['/system/identity/print']); const profRes = await client.exec(['/ppp/profile/print']); const identity = idRes.rows[0]?.name || 'MikroTik'; const profiles = profRes.rows.map(r => r.name).filter(Boolean); const isolirName = String(cfg.mtIsolirProfile || 'ISOLIR-1M').trim(); const hasIsolirProfile = profiles.includes(isolirName); return { ok: true, identity, profiles, hasIsolirProfile, message: hasIsolirProfile ? ('Terhubung ke "' + identity + '"! Profil "' + isolirName + '" ditemukan.') : ('Terhubung ke "' + identity + '", namun profil "' + isolirName + '" belum dibuat.') }; }
  catch (err) { return { ok: false, error: err.message }; } finally { client.close(); }
}
async function runDailyCronJob() {
  if (isCronRunning) return { ok: false, message: 'Proses Cron sedang berjalan.' };
  isCronRunning = true;
  try {
  const db = readDatabase();
  if (!db || !Array.isArray(db.customers) || !Array.isArray(db.invoices)) return { ok: false, message: 'Database belum terinisialisasi.' };
  const now = getNowParts(db.settings?.timezone || 'Asia/Makassar');
  const pad = n => String(n).padStart(2, '0');
  createDailyBackup(db, now.datePart);
  let generatedCount = 0, overdueUpdated = 0, waSentCount = 0, waFailedCount = 0, mtIsolatedCount = 0;
  const existingIds = new Set(db.invoices.map(i => i.id));
  db.customers.filter(c => c.status === 'Aktif').forEach((cus, idx) => {
    const exists = db.invoices.some(inv => inv.customerId === cus.id && Number(inv.month) === now.month && Number(inv.year) === now.year);
    if (exists) return;
    const pkg = (db.packages || []).find(p => p.id === cus.packageId);
    const price = pkg ? Number(pkg.price) : 0;
    const safeDueDay = Math.min(28, Math.max(1, parseInt(cus.dueDay || 10, 10) || 10));
    const dueDate = now.year + '-' + pad(now.month) + '-' + pad(safeDueDay);
    const status = dueDate < now.datePart ? 'Jatuh Tempo' : 'Belum Bayar';
    let invId = 'INV-' + now.year + pad(now.month) + '-' + Math.floor(1000 + Math.random() * 9000) + '-' + (idx + 1);
    while (existingIds.has(invId)) invId = 'INV-' + now.year + pad(now.month) + '-' + Math.floor(10000 + Math.random() * 90000);
    existingIds.add(invId);
    db.invoices.unshift({ id: invId, customerId: cus.id, packageId: cus.packageId, month: now.month, year: now.year, baseAmount: price, extraFee: 0, discount: 0, totalAmount: price, dueDate, status, paymentMethod: '', paidAt: '', collectedBy: '', remindersSent: [], isDummy: false });
    generatedCount++;
  });
  for (const inv of db.invoices) {
    if (inv.status === 'Lunas') continue;
    if (inv.status === 'Belum Bayar' && inv.dueDate < now.datePart) { inv.status = 'Jatuh Tempo'; overdueUpdated++; }
    const cus = db.customers.find(c => c.id === inv.customerId);
    if (!cus) continue;
    const pkg = (db.packages || []).find(p => p.id === inv.packageId);
    const daysLeft = diffDaysISO(now.datePart, inv.dueDate);
    if (!Array.isArray(inv.remindersSent)) inv.remindersSent = [];
    let reminderTag = '', tplCategory = '';
    if (daysLeft === 3) { reminderTag = 'H-3'; tplCategory = 'Pengingat Sebelum Jatuh Tempo'; }
    else if (daysLeft === 0) { reminderTag = 'H-0'; tplCategory = 'Tagihan Jatuh Tempo'; }
    else if (daysLeft <= -3) { reminderTag = 'ISOLIR-H+3'; tplCategory = 'Pemberitahuan Isolir Layanan'; if (cus.status !== 'Isolir') { cus.status = 'Isolir'; const mtRes = await syncCustomerMikroTik(db, cus, 'isolir', now.full); if (mtRes.ok) mtIsolatedCount++; } }
    if (reminderTag && !inv.remindersSent.includes(reminderTag)) {
      const tpl = (db.templates || []).find(t => t.channel === 'WhatsApp' && t.category === tplCategory);
      if (tpl) {
        const res = await sendWhatsAppServer(db, cus.phone, parseTemplate(tpl.body, buildVarMap(db, inv, cus, pkg)), now.full);
        if (res.ok) { inv.remindersSent.push(reminderTag); waSentCount++; } else if (!res.skipped) { waFailedCount++; }
        await new Promise(r => setTimeout(r, 1200));
      }
    }
  }
  writeDatabaseAtomic(db);
  const curMonthInvs = db.invoices.filter(i => Number(i.month) === now.month && Number(i.year) === now.year);
  const monthlyIncome = curMonthInvs.filter(i => i.status === 'Lunas').reduce((s, i) => s + Number(i.totalAmount || 0), 0);
  const unpaidInvs = db.invoices.filter(i => i.status !== 'Lunas');
  const totalArrears = unpaidInvs.reduce((s, i) => s + Number(i.totalAmount || 0), 0);
  const tgMsg = '🤖 <b>LAPORAN CRON HARIAN ALTRA-BILLING</b>\n<b>' + escapeHtml(db.settings?.ispName || 'ALTRA-BILLING') + '</b>\nTanggal: ' + formatDateIndo(now.datePart) + ' (' + now.timePart.slice(0, 5) + ')\n━━━━━━━━━━━━━━━━━━\n• Tagihan Baru: <b>' + generatedCount + '</b>\n• Jatuh Tempo Baru: <b>' + overdueUpdated + '</b>\n• Auto-Isolir MikroTik (1Mbps): <b>' + mtIsolatedCount + '</b>\n• WA Terkirim: <b>' + waSentCount + '</b> (Gagal: ' + waFailedCount + ')\n• Pendapatan Bulan Ini: <b>' + formatRupiah(monthlyIncome) + '</b>\n• Total Tunggakan (' + unpaidInvs.length + ' inv): <b>' + formatRupiah(totalArrears) + '</b>\n━━━━━━━━━━━━━━━━━━\n<i>Berjalan otomatis dari STB Armbian.</i>';
  await sendTelegramServer(db, tgMsg, now.full);
  writeDatabaseAtomic(db);
  const result = { ok: true, timestamp: now.full, generatedCount, overdueUpdated, mtIsolatedCount, waSentCount, waFailedCount };
  console.log('[CRON] Selesai:', JSON.stringify(result));
  return result;
  } finally { isCronRunning = false; }
}
function sendJson(res, code, payload) { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(payload)); }
function readRequestBody(req, maxBytes = 10 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let total = 0; const chunks = [];
    req.on('data', chunk => { total += chunk.length; if (total > maxBytes) { reject(new Error('Payload terlalu besar')); req.destroy(); return; } chunks.push(chunk); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
const server = http.createServer(async (req, res) => {
  const pathname = new URL(req.url, 'http://' + (req.headers.host || 'localhost')).pathname;
  try {
    if (pathname === '/api/health' && req.method === 'GET') return sendJson(res, 200, { ok: true, mode: 'armbian-server', time: new Date().toISOString() });
    if (pathname === '/api/system' && req.method === 'GET') return sendJson(res, 200, { ok: true, system: getArmbianSystemInfo() });
    if (pathname === '/api/db' && req.method === 'GET') { const db = readDatabase(); return sendJson(res, 200, db ? { initialized: true, data: db } : { initialized: false, data: null }); }
    if (pathname === '/api/db' && req.method === 'POST') { const parsed = JSON.parse(await readRequestBody(req)); if (!parsed || !Array.isArray(parsed.customers) || !Array.isArray(parsed.invoices)) return sendJson(res, 400, { ok: false, error: 'Struktur tidak valid' }); writeDatabaseAtomic(parsed); return sendJson(res, 200, { ok: true }); }
    if (pathname === '/api/cron/run' && req.method === 'POST') { if (CRON_SECRET && req.headers['x-cron-secret'] !== CRON_SECRET) return sendJson(res, 401, { ok: false, error: 'Unauthorized' }); return sendJson(res, 200, await runDailyCronJob()); }
    if (pathname === '/api/mikrotik/test' && req.method === 'POST') { const raw = await readRequestBody(req); const body = raw ? JSON.parse(raw) : {}; const db = readDatabase(); const resTest = await testMikroTikConnection({ ...(db?.settings || {}), ...body }); return sendJson(res, resTest.ok ? 200 : 400, resTest); }
    if (pathname === '/api/mikrotik/sync' && req.method === 'POST') { const { customerId, action } = JSON.parse((await readRequestBody(req)) || '{}'); const db = readDatabase(); if (!db) return sendJson(res, 400, { ok: false, error: 'DB belum siap' }); const cus = (db.customers || []).find(c => c.id === customerId); if (!cus) return sendJson(res, 404, { ok: false, error: 'Pelanggan tidak ditemukan' }); const now = getNowParts(db.settings?.timezone || 'Asia/Makassar'); const r = await syncCustomerMikroTik(db, cus, action === 'isolir' ? 'isolir' : 'restore', now.full); writeDatabaseAtomic(db); return sendJson(res, r.ok || r.skipped ? 200 : 400, r); }
    if (pathname === '/' || pathname === '/index.html') {
      const indexFile = fs.existsSync(path.join(ROOT_DIR, 'index.html')) ? path.join(ROOT_DIR, 'index.html') : path.join(ROOT_DIR, 'altra-billing.html');
      if (!fs.existsSync(indexFile)) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('index.html tidak ditemukan.'); }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return fs.createReadStream(indexFile).pipe(res);
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Not Found');
  } catch (err) { console.error('[SERVER ERROR]', err.message); sendJson(res, 500, { ok: false, error: err.message }); }
});
server.listen(PORT, HOST, () => { console.log('ALTRA-BILLING Server aktif di http://' + HOST + ':' + PORT); });
