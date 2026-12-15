// ALTRA-BILLING v2.4.1 — Armbian STB Server, WhatsApp Baileys, Telegram & MikroTik ROS v6/v7
process.on('unhandledRejection', (err) => {
  console.error('[BAILEYS/NODE WARN]', err && err.message ? err.message : err);
});
process.on('uncaughtException', (err) => {
  console.error('[BAILEYS/NODE ERR]', err && err.message ? err.message : err);
});

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const os = require('os');
const net = require('net');
const crypto = require('crypto');

let baileysMod = null;
let makeWASocket = null;
let useMultiFileAuthState = null;
let makeCacheableSignalKeyStore = null;
let DisconnectReason = null;
let fetchLatestBaileysVersion = null;
let Browsers = null;
let QRCode = null;
let baileysPkgVersion = null;
let baileysLoadError = null;

try { QRCode = require('qrcode'); } catch (e) {}
try {
  const pkgPath = require.resolve('@whiskeysockets/baileys/package.json');
  baileysPkgVersion = JSON.parse(fs.readFileSync(pkgPath, 'utf8')).version || null;
} catch (e) {}

function bindBaileysExports(mod) {
  if (!mod) return false;
  baileysMod = mod;
  makeWASocket = mod.makeWASocket || mod.default?.makeWASocket || mod.default || mod;
  if (typeof makeWASocket !== 'function' && typeof mod.default?.default === 'function') {
    makeWASocket = mod.default.default;
  }
  useMultiFileAuthState = mod.useMultiFileAuthState || mod.default?.useMultiFileAuthState;
  makeCacheableSignalKeyStore = mod.makeCacheableSignalKeyStore || mod.default?.makeCacheableSignalKeyStore;
  DisconnectReason = mod.DisconnectReason || mod.default?.DisconnectReason;
  fetchLatestBaileysVersion = mod.fetchLatestBaileysVersion || mod.default?.fetchLatestBaileysVersion;
  Browsers = mod.Browsers || mod.default?.Browsers;
  return typeof makeWASocket === 'function' && typeof useMultiFileAuthState === 'function';
}

try {
  bindBaileysExports(require('@whiskeysockets/baileys'));
} catch (e) {
  baileysLoadError = e.message;
}

async function ensureBaileysLoaded() {
  if (typeof makeWASocket === 'function' && typeof useMultiFileAuthState === 'function') return true;
  try {
    const mod = await import('@whiskeysockets/baileys');
    if (bindBaileysExports(mod)) {
      baileysLoadError = null;
      waState.available = true;
      waState.baileysVersion = baileysPkgVersion;
      return true;
    }
  } catch (e) {
    baileysLoadError = e.message;
  }
  return false;
}

const PORT = Number(process.env.PORT || 8088);
const HOST = process.env.HOST || '0.0.0.0';
const ROOT_DIR = __dirname;
const DATA_DIR = path.join(ROOT_DIR, 'data');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const BAILEYS_AUTH_DIR = path.join(DATA_DIR, 'baileys-auth');
const DB_FILE = path.join(DATA_DIR, 'database.json');
const CRON_SECRET = process.env.CRON_SECRET || '';

let isCronRunning = false;
let waSock = null;
let waReconnectTimer = null;
let waConnectingLock = false;
let waReconnectAttempts = 0;
const MAX_WA_RECONNECT_ATTEMPTS = 10;

let waState = {
  available: !!makeWASocket,
  status: 'disconnected',
  qrDataUrl: null,
  phone: null,
  name: null,
  baileysVersion: baileysPkgVersion,
  lastError: null
};

const MONTH_NAMES = ['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
fs.mkdirSync(BACKUP_DIR, { recursive: true });
fs.mkdirSync(BAILEYS_AUTH_DIR, { recursive: true });

function createSimpleCache(maxSize = 500) {
  const store = new Map();
  return {
    get: (key) => store.get(key),
    set: (key, val) => {
      if (store.size >= maxSize) {
        const firstKey = store.keys().next().value;
        store.delete(firstKey);
      }
      store.set(key, val);
    },
    del: (key) => store.delete(key),
    flushAll: () => store.clear()
  };
}

function formatBaileysError(err) {
  if (!err) return 'Kesalahan tidak diketahui pada Baileys';
  const msg = err.message || err?.output?.payload?.message || 'Gagal kirim via Baileys';
  const code = err.data || (err?.output?.statusCode !== 500 ? err?.output?.statusCode : null);
  return code && !String(msg).includes(String(code)) ? `${msg} (code ${code})` : String(msg);
}

function clearRecipientSignalSessions(phoneDigits) {
  if (!phoneDigits) return 0;
  let removed = 0;
  try {
    const files = fs.readdirSync(BAILEYS_AUTH_DIR);
    for (const f of files) {
      if (f.startsWith('session-' + phoneDigits) || f.startsWith('sender-key-' + phoneDigits)) {
        fs.rmSync(path.join(BAILEYS_AUTH_DIR, f), { force: true });
        removed++;
      }
    }
  } catch (e) {}
  return removed;
}

function readDatabase() {
  try {
    return fs.existsSync(DB_FILE) ? JSON.parse(fs.readFileSync(DB_FILE, 'utf8')) : null;
  } catch (err) {
    console.error('[DB] Gagal membaca database.json:', err.message);
    return null;
  }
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
  } catch (err) {
    console.error('[BACKUP] Gagal:', err.message);
  }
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
  for (const name of Object.keys(nets)) {
    for (const netIf of nets[name] || []) {
      if (netIf.family === 'IPv4' && !netIf.internal) { lanIp = netIf.address; break; }
    }
  }
  let backupCount = 0;
  try { backupCount = fs.readdirSync(BACKUP_DIR).filter(f => f.startsWith('db-') && f.endsWith('.json')).length; } catch (e) {}
  return {
    hostname: os.hostname(),
    platform: os.platform() + ' (' + os.arch() + ')',
    nodeVersion: process.version,
    lanIp,
    port: PORT,
    cpuTempC,
    usedMemMB,
    totalMemMB,
    memPercent,
    loadAvg1m: Number((os.loadavg()[0] || 0).toFixed(2)),
    uptimeText,
    backupCount,
    dbInitialized: fs.existsSync(DB_FILE)
  };
}

function getNowParts(timezone = 'Asia/Makassar') {
  const full = new Intl.DateTimeFormat('sv-SE', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  }).format(new Date());
  const [datePart, timePart] = full.split(' ');
  const [year, month, day] = datePart.split('-').map(Number);
  return { datePart, timePart, full, year, month, day };
}

function formatRupiah(num) { return 'Rp ' + (Number(num) || 0).toLocaleString('id-ID'); }
function formatDateIndo(iso) {
  if (!iso) return '-';
  const p = String(iso).split(' ')[0].split('-');
  return p.length === 3 ? (parseInt(p[2], 10) + ' ' + (MONTH_NAMES[parseInt(p[1], 10) - 1] || p[1]) + ' ' + p[0]) : iso;
}
function formatPeriodName(m, y) { return MONTH_NAMES[(Number(m) || 1) - 1] + ' ' + y; }
function normalizeWhatsApp(phone) {
  const raw = String(phone || '').trim();
  if (raw.endsWith('@g.us') || raw.endsWith('@s.whatsapp.net')) return raw;
  let c = raw.replace(/\D/g, '');
  if (c.startsWith('0')) c = '62' + c.slice(1);
  else if (c.startsWith('8')) c = '62' + c;
  return c;
}
function escapeHtml(str) { return String(str ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function diffDaysISO(fromISO, toISO) { return Math.round((new Date(toISO + 'T00:00:00Z') - new Date(fromISO + 'T00:00:00Z')) / 86400000); }
function parseTemplate(body, map) { return String(body || '').replace(/\{([a-z_]+)\}/g, (m, k) => (map[k] !== undefined ? map[k] : m)); }
function buildVarMap(db, inv, cus, pkg) {
  return {
    nama: cus?.name || 'Pelanggan',
    id_pelanggan: cus?.id || '-',
    paket: pkg?.name || '-',
    tagihan: formatRupiah(inv.totalAmount),
    jatuh_tempo: formatDateIndo(inv.dueDate),
    bulan: formatPeriodName(inv.month, inv.year),
    status: inv.status || '-',
    invoice_id: inv.id || '-',
    metode_bayar: inv.paymentMethod || '-',
    tanggal_bayar: inv.paidAt || '-',
    nomor_rekening: db.settings?.bankInfo || '-',
    nama_isp: db.settings?.ispName || 'ALTRA-BILLING'
  };
}
function pushLog(db, channel, target, status, response, timestamp) {
  if (!Array.isArray(db.logs)) db.logs = [];
  const entry = {
    id: 'LOG-' + Date.now() + '-' + Math.floor(100 + Math.random() * 900),
    timestamp,
    channel,
    target,
    status,
    response: String(response || '').slice(0, 250)
  };
  db.logs.unshift(entry);
  if (db.logs.length > 80) db.logs.length = 80;
  return entry;
}

async function sendWhatsAppServer(db, phone, message, timestamp, overrideSettings = null) {
  const s = overrideSettings || db.settings || {};
  const { waEndpoint, waApiKey, waPayloadType } = s;
  const mode = waPayloadType || 'baileys-builtin';
  const target = normalizeWhatsApp(phone);
  const textMsg = String(message || '').trim();

  if (!target || (!target.endsWith('@g.us') && !target.endsWith('@s.whatsapp.net') && (target.length < 10 || target.length > 15))) {
    const errTxt = 'Nomor WhatsApp tidak valid (' + (phone || '-') + ')';
    const log = pushLog(db, 'WhatsApp', phone || '-', 'Gagal', errTxt, timestamp);
    return { ok: false, error: errTxt, log };
  }
  if (!textMsg) {
    const log = pushLog(db, 'WhatsApp', target, 'Gagal', 'Isi pesan WhatsApp kosong', timestamp);
    return { ok: false, error: 'Isi pesan WhatsApp kosong', log };
  }

  // Jalur 1: Baileys Built-in (STB Armbian)
  if (mode === 'baileys-builtin') {
    if (!waSock || waState.status !== 'connected') {
      const msgErr = 'Baileys belum terhubung (Status: ' + (waState.status || 'disconnected') + ')';
      const log = pushLog(db, 'WhatsApp Baileys', target, 'Gagal', msgErr, timestamp);
      return { ok: false, error: msgErr, log };
    }
    try {
      let jid = target;
      const digitsOnly = target.split('@')[0].replace(/\D/g, '');
      if (!target.endsWith('@g.us') && !target.endsWith('@s.whatsapp.net')) {
        const ownPhone = String(waState.phone || '').replace(/\D/g, '');
        if (ownPhone && digitsOnly === ownPhone) {
          jid = ownPhone + '@s.whatsapp.net';
        } else if (typeof waSock.onWhatsApp === 'function') {
          const checkRes = await waSock.onWhatsApp(digitsOnly).catch(() => []);
          if (!Array.isArray(checkRes) || !checkRes[0] || !checkRes[0].exists) {
            const notReg = 'Nomor ' + digitsOnly + ' tidak terdaftar di WhatsApp';
            const log = pushLog(db, 'WhatsApp Baileys', digitsOnly, 'Gagal', notReg, timestamp);
            return { ok: false, error: notReg, log };
          }
          jid = checkRes[0].jid;
        } else {
          jid = digitsOnly + '@s.whatsapp.net';
        }
      }

      let sent;
      try {
        sent = await waSock.sendMessage(jid, { text: textMsg });
      } catch (firstErr) {
        const firstMsg = formatBaileysError(firstErr);
        console.warn('[BAILEYS SEND RETRY]', jid, firstMsg);
        if (firstMsg.includes('bad-request') || firstMsg.includes('400')) {
          clearRecipientSignalSessions(digitsOnly);
        }
        await new Promise(r => setTimeout(r, 1000));
        sent = await waSock.sendMessage(jid, { text: textMsg });
      }

      const msgId = sent?.key?.id || 'SENT';
      const log = pushLog(db, 'WhatsApp Baileys', target, 'Berhasil', 'Terkirim via Baileys (ID: ' + msgId + ')', timestamp);
      return { ok: true, id: msgId, jid, log };
    } catch (err) {
      const detail = formatBaileysError(err);
      const log = pushLog(db, 'WhatsApp Baileys', target, 'Gagal', detail, timestamp);
      return { ok: false, error: detail, log };
    }
  }

  // Jalur 2: Gateway Eksternal (Fonnte / MPWA POST & GET / Wablas / Generic Self-Hosted)
  const cleanEndpoint = String(waEndpoint || '').trim();
  const cleanApiKey = String(waApiKey || '').trim();
  if (!cleanEndpoint || !cleanApiKey) {
    return { ok: false, skipped: true, error: 'Endpoint URL & API Key WhatsApp belum diisi' };
  }
  const isMpwaAny = mode === 'mpwa' || mode === 'mpwa-get';
  const channelLabel = isMpwaAny ? 'WhatsApp MPWA' : 'WhatsApp API';
  if (!/^https?:\/\//i.test(cleanEndpoint)) {
    const errTxt = 'Endpoint URL harus diawali http:// atau https://';
    const log = pushLog(db, channelLabel, target, 'Gagal', errTxt, timestamp);
    return { ok: false, error: errTxt, log };
  }
  const senderNum = normalizeWhatsApp(s.waSender || s.ispPhone || '');
  if (isMpwaAny && !senderNum) {
    const errTxt = 'Nomor Pengirim (Sender MPWA) belum diisi di pengaturan';
    const log = pushLog(db, channelLabel, target, 'Gagal', errTxt, timestamp);
    return { ok: false, error: errTxt, log };
  }

  async function doGatewayRequest(reqMethod, urlStr, reqHeaders, reqBody) {
    let targetUrl = urlStr;
    const makeOpts = () => ({
      method: reqMethod,
      headers: reqHeaders,
      ...(reqBody !== undefined ? { body: reqBody } : {}),
      redirect: 'manual',
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined
    });
    let res = await fetch(targetUrl, makeOpts());
    for (let hop = 0; hop < 3 && [301, 302, 303, 307, 308].includes(res.status); hop++) {
      const loc = res.headers.get('location');
      if (!loc) break;
      targetUrl = new URL(loc, targetUrl).toString();
      res = await fetch(targetUrl, makeOpts());
    }
    const contentType = String(res.headers.get('content-type') || '').toLowerCase();
    const text = await res.text();
    let parsed = null;
    try { parsed = JSON.parse(text); } catch (e) {}
    const isHtmlResp = contentType.includes('text/html') || /^\s*<(?:!doctype|html|head|body)/i.test(text);
    const jsonFailed = parsed
      ? (parsed.status === false || parsed.status === 'false' || parsed.success === false || parsed.ok === false || (parsed.error && !parsed.ok && parsed.status !== true))
      : false;
    const isOk = res.ok && !isHtmlResp && !jsonFailed;
    let info = '';
    if (parsed) {
      info = parsed.msg || parsed.reason || parsed.message || (typeof parsed.error === 'string' ? parsed.error : '') || (isOk ? 'Terkirim' : ('HTTP ' + res.status));
    } else if (isHtmlResp) {
      info = 'HTTP ' + res.status + ' — URL mengembalikan HTML (' + targetUrl + ')';
    } else {
      info = text.trim() || ('HTTP ' + res.status);
    }
    return { isOk, info, status: res.status, targetUrl, parsed };
  }

  try {
    let result;
    if (mode === 'mpwa-get') {
      const u = new URL(cleanEndpoint);
      u.searchParams.set('api_key', cleanApiKey);
      u.searchParams.set('sender', senderNum);
      u.searchParams.set('number', target);
      u.searchParams.set('message', textMsg);
      result = await doGatewayRequest('GET', u.toString(), { Accept: 'application/json', 'x-api-key': cleanApiKey }, undefined);
    } else if (mode === 'mpwa') {
      const mpwaPayload = { api_key: cleanApiKey, sender: senderNum, number: target, phone: target, to: target, message: textMsg };
      const jsonHeaders = { 'Content-Type': 'application/json', Accept: 'application/json', 'x-api-key': cleanApiKey };
      result = await doGatewayRequest('POST', cleanEndpoint, jsonHeaders, JSON.stringify(mpwaPayload));
      // Fallback otomatis ke application/x-www-form-urlencoded jika server MPWA (PHP/Laravel) tidak membaca raw JSON body
      if (!result.isOk && [400, 401, 415, 422].includes(result.status)) {
        const formBody = new URLSearchParams({ api_key: cleanApiKey, sender: senderNum, number: target, message: textMsg }).toString();
        const formHeaders = { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json', 'x-api-key': cleanApiKey };
        const retryForm = await doGatewayRequest('POST', cleanEndpoint, formHeaders, formBody);
        if (retryForm.isOk) result = retryForm;
      }
    } else if (mode === 'wablas') {
      const headers = { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: cleanApiKey };
      result = await doGatewayRequest('POST', cleanEndpoint, headers, JSON.stringify({ phone: target, message: textMsg }));
    } else if (mode === 'generic') {
      const genPayload = { api_key: cleanApiKey, sender: senderNum || undefined, number: target, phone: target, target, to: target, message: textMsg, text: textMsg };
      const headers = { 'Content-Type': 'application/json', Accept: 'application/json', 'x-api-key': cleanApiKey, Authorization: cleanApiKey };
      result = await doGatewayRequest('POST', cleanEndpoint, headers, JSON.stringify(genPayload));
    } else {
      const headers = { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: cleanApiKey };
      result = await doGatewayRequest('POST', cleanEndpoint, headers, JSON.stringify({ target, message: textMsg }));
    }

    const log = pushLog(db, channelLabel, target, result.isOk ? 'Berhasil' : 'Gagal', result.info, timestamp);
    return result.isOk
      ? { ok: true, response: result.info, log }
      : { ok: false, error: result.info, httpStatus: result.status, url: result.targetUrl, log };
  } catch (err) {
    const errMsg = (err && (err.name === 'TimeoutError' || err.name === 'AbortError'))
      ? 'Timeout menghubungi server WhatsApp Gateway (lebih dari 15 detik)'
      : (err?.message || 'Gagal menghubungi server WhatsApp Gateway');
    const log = pushLog(db, channelLabel, target, 'Gagal', errMsg, timestamp);
    return { ok: false, error: errMsg, log };
  }
}

async function sendTelegramServer(db, htmlMessage, timestamp, overrideSettings = null) {
  const { tgBotToken, tgChatId } = overrideSettings || db.settings || {};
  const cleanToken = String(tgBotToken || '').trim();
  const cleanChatId = String(tgChatId || '').trim();
  if (!cleanToken || !cleanChatId) return { ok: false, skipped: true, error: 'Bot Token & Chat ID Telegram belum diisi' };
  try {
    const res = await fetch('https://api.telegram.org/bot' + cleanToken + '/sendMessage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: cleanChatId, text: htmlMessage, parse_mode: 'HTML' }),
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined
    });
    const raw = await res.text();
    let data = {};
    try { data = JSON.parse(raw); } catch (e) {}
    const ok = res.ok && !!data.ok;
    const desc = data.description || (ok ? 'OK' : ('HTTP ' + res.status));
    const log = pushLog(db, overrideSettings ? 'Telegram API' : 'Telegram (Cron)', cleanChatId, ok ? 'Berhasil' : 'Gagal', desc, timestamp);
    return ok ? { ok: true, log } : { ok: false, error: desc, log };
  } catch (err) {
    const errMsg = (err && (err.name === 'TimeoutError' || err.name === 'AbortError'))
      ? 'Timeout menghubungi API Telegram (lebih dari 15 detik)'
      : (err?.message || 'Error Telegram API');
    const log = pushLog(db, overrideSettings ? 'Telegram API' : 'Telegram (Cron)', cleanChatId, 'Gagal', errMsg, timestamp);
    return { ok: false, error: errMsg, log };
  }
}

class MikroTikBinaryClient {
  constructor({ host, port = 8728, user, password, timeout = 6000 }) {
    this.host = host;
    this.port = Number(port) || 8728;
    this.user = user;
    this.password = password || '';
    this.timeout = timeout;
    this.socket = null;
    this.buffer = Buffer.alloc(0);
    this.currentSentence = [];
    this.pending = null;
  }
  static encodeLength(len) {
    if (len < 0x80) return Buffer.from([len]);
    if (len < 0x4000) return Buffer.from([(len >> 8) | 0x80, len & 0xff]);
    if (len < 0x200000) return Buffer.from([(len >> 16) | 0xc0, (len >> 8) & 0xff, len & 0xff]);
    if (len < 0x10000000) return Buffer.from([(len >> 24) | 0xe0, (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff]);
    return Buffer.from([0xf0, (len >> 24) & 0xff, (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff]);
  }
  static encodeSentence(words) {
    const parts = words.map(w => {
      const b = Buffer.from(String(w), 'utf8');
      return Buffer.concat([MikroTikBinaryClient.encodeLength(b.length), b]);
    });
    parts.push(Buffer.from([0]));
    return Buffer.concat(parts);
  }
  static decodeLength(buf, offset) {
    if (offset >= buf.length) return null;
    const b0 = buf[offset];
    if ((b0 & 0x80) === 0) return { length: b0, bytesRead: 1 };
    if ((b0 & 0xc0) === 0x80) return buf.length - offset < 2 ? null : { length: ((b0 & 0x3f) << 8) | buf[offset + 1], bytesRead: 2 };
    if ((b0 & 0xe0) === 0xc0) return buf.length - offset < 3 ? null : { length: ((b0 & 0x1f) << 16) | (buf[offset + 1] << 8) | buf[offset + 2], bytesRead: 3 };
    if ((b0 & 0xf0) === 0xe0) return buf.length - offset < 4 ? null : { length: ((b0 & 0x0f) << 24) | (buf[offset + 1] << 16) | (buf[offset + 2] << 8) | buf[offset + 3], bytesRead: 4 };
    return buf.length - offset < 5 ? null : { length: buf.readUInt32BE(offset + 1), bytesRead: 5 };
  }
  static parseAttrs(words) {
    const obj = {};
    for (let i = 1; i < words.length; i++) {
      const w = words[i];
      if (w.startsWith('=')) {
        const eq = w.indexOf('=', 1);
        if (eq !== -1) obj[w.slice(1, eq)] = w.slice(eq + 1);
      }
    }
    return obj;
  }
  connect() {
    return new Promise((resolve, reject) => {
      const sock = net.createConnection({ host: this.host, port: this.port });
      this.socket = sock;
      sock.setTimeout(this.timeout);
      const onErr = err => reject(new Error('Koneksi MikroTik gagal: ' + err.message));
      const onConnectTimeout = () => { sock.destroy(); reject(new Error('Timeout koneksi ke MikroTik')); };
      sock.once('error', onErr);
      sock.once('timeout', onConnectTimeout);
      sock.once('connect', () => {
        sock.removeListener('error', onErr);
        sock.removeListener('timeout', onConnectTimeout);
        sock.on('timeout', () => {
          sock.destroy();
          if (this.pending) { const p = this.pending; this.pending = null; p.reject(new Error('Timeout menunggu respons MikroTik')); }
        });
        sock.on('data', chunk => this._onData(chunk));
        sock.on('error', err => { if (this.pending) { const p = this.pending; this.pending = null; p.reject(err); } });
        sock.on('close', () => { if (this.pending) { const p = this.pending; this.pending = null; p.reject(new Error('Koneksi MikroTik terputus')); } });
        resolve();
      });
    });
  }
  _onData(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    let offset = 0;
    while (offset < this.buffer.length) {
      const d = MikroTikBinaryClient.decodeLength(this.buffer, offset);
      if (!d) break;
      if (d.length === 0) {
        offset += d.bytesRead;
        const s = this.currentSentence;
        this.currentSentence = [];
        if (s.length) this._handleSentence(s);
        continue;
      }
      const start = offset + d.bytesRead, end = start + d.length;
      if (this.buffer.length < end) break;
      this.currentSentence.push(this.buffer.toString('utf8', start, end));
      offset = end;
    }
    if (offset > 0) this.buffer = this.buffer.slice(offset);
  }
  _handleSentence(s) {
    if (!this.pending) return;
    const type = s[0], attrs = MikroTikBinaryClient.parseAttrs(s);
    if (type === '!re') this.pending.rows.push(attrs);
    else if (type === '!trap') this.pending.trapError = attrs.message || 'MikroTik trap error';
    else if (type === '!fatal') { const p = this.pending; this.pending = null; p.reject(new Error(s[1] || 'Fatal error')); }
    else if (type === '!done') {
      const p = this.pending;
      this.pending = null;
      if (p.trapError) p.reject(new Error(p.trapError));
      else p.resolve({ rows: p.rows, done: attrs });
    }
  }
  exec(words) {
    return new Promise((resolve, reject) => {
      if (!this.socket || this.socket.destroyed) return reject(new Error('Socket MikroTik tidak aktif'));
      this.pending = { resolve, reject, rows: [], trapError: null };
      this.socket.write(MikroTikBinaryClient.encodeSentence(words));
    });
  }
  async login() {
    const res = await this.exec(['/login', '=name=' + this.user, '=password=' + this.password]);
    if (res.done && res.done.ret) {
      const ch = Buffer.from(res.done.ret, 'hex');
      const md5 = crypto.createHash('md5').update(Buffer.concat([Buffer.from([0]), Buffer.from(this.password, 'utf8'), ch])).digest('hex');
      await this.exec(['/login', '=name=' + this.user, '=response=00' + md5]);
    }
  }
  close() { if (this.socket && !this.socket.destroyed) this.socket.destroy(); }
}

function mikrotikRestRequest({ host, port, user, password, useHttps = false, method = 'GET', endpoint = '', body = null, timeout = 6000 }) {
  return new Promise((resolve, reject) => {
    const lib = useHttps ? https : http;
    const payloadStr = body !== null ? JSON.stringify(body) : null;
    const headers = { Authorization: 'Basic ' + Buffer.from(user + ':' + (password || '')).toString('base64'), Accept: 'application/json' };
    if (payloadStr !== null) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(payloadStr);
    }
    const opts = { hostname: host, port: Number(port) || (useHttps ? 443 : 80), path: '/rest' + endpoint, method, headers, timeout };
    if (useHttps) opts.rejectUnauthorized = false;
    const req = lib.request(opts, res => {
      const ch = [];
      res.on('data', c => ch.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(ch).toString('utf8');
        let p = null;
        try { p = raw ? JSON.parse(raw) : null; } catch (e) { p = raw; }
        if (res.statusCode >= 200 && res.statusCode < 300) resolve(p);
        else reject(new Error('MikroTik REST (' + res.statusCode + '): ' + ((p && p.detail) || (p && p.message) || res.statusCode)));
      });
    });
    req.on('timeout', () => { req.destroy(); reject(new Error('Timeout koneksi REST API MikroTik')); });
    req.on('error', err => reject(new Error('Koneksi MikroTik REST gagal: ' + err.message)));
    if (payloadStr !== null) req.write(payloadStr);
    req.end();
  });
}

async function syncCustomerMikroTik(db, cus, action, timestamp) {
  const s = db.settings || {};
  if (!s.mtEnabled) return { ok: false, skipped: true };
  if (!s.mtHost || !s.mtUser) return { ok: false, error: 'Host/Username MikroTik belum diisi.' };
  const pppoeUser = String(cus?.pppoe || '').trim();
  if (!pppoeUser) return { ok: false, error: 'Username PPPoE kosong.' };
  const pkg = (db.packages || []).find(p => p.id === cus.packageId);
  const targetProfile = action === 'isolir' ? String(s.mtIsolirProfile || 'ISOLIR-1M').trim() : String(pkg?.mikrotikProfile || pkg?.name || 'default').trim();
  const mtMode = s.mtMode || 'api';

  if (mtMode === 'rest-http' || mtMode === 'rest-https') {
    const useHttps = mtMode === 'rest-https';
    const base = { host: s.mtHost, port: s.mtPort || (useHttps ? 443 : 80), user: s.mtUser, password: s.mtPassword || '', useHttps };
    try {
      const secs = await mikrotikRestRequest({ ...base, method: 'GET', endpoint: '/ppp/secret?name=' + encodeURIComponent(pppoeUser) });
      if (!Array.isArray(secs) || !secs.length) throw new Error('PPPoE secret tidak ditemukan.');
      await mikrotikRestRequest({ ...base, method: 'PATCH', endpoint: '/ppp/secret/' + encodeURIComponent(secs[0]['.id']), body: { profile: targetProfile } });
      const acts = await mikrotikRestRequest({ ...base, method: 'GET', endpoint: '/ppp/active?name=' + encodeURIComponent(pppoeUser) });
      let kicked = 0;
      if (Array.isArray(acts)) {
        for (const a of acts) {
          if (a['.id']) {
            await mikrotikRestRequest({ ...base, method: 'DELETE', endpoint: '/ppp/active/' + encodeURIComponent(a['.id']) });
            kicked++;
          }
        }
      }
      const msg = '[ROS7 REST] Profil ' + pppoeUser + ' -> ' + targetProfile + ' (' + kicked + ' sesi di-kick)';
      const log = pushLog(db, 'MikroTik ROS7', pppoeUser, 'Berhasil', msg, timestamp);
      return { ok: true, profile: targetProfile, kicked, message: msg, log };
    } catch (err) {
      const log = pushLog(db, 'MikroTik ROS7', pppoeUser, 'Gagal', err.message, timestamp);
      return { ok: false, error: err.message, log };
    }
  }

  const client = new MikroTikBinaryClient({ host: s.mtHost, port: s.mtPort || 8728, user: s.mtUser, password: s.mtPassword || '' });
  try {
    await client.connect();
    await client.login();
    const sec = await client.exec(['/ppp/secret/print', '?name=' + pppoeUser]);
    if (!sec.rows.length) throw new Error('PPPoE secret tidak ditemukan.');
    await client.exec(['/ppp/secret/set', '=.id=' + sec.rows[0]['.id'], '=profile=' + targetProfile]);
    const act = await client.exec(['/ppp/active/print', '?name=' + pppoeUser]);
    let kicked = 0;
    for (const a of act.rows) {
      if (a['.id']) {
        await client.exec(['/ppp/active/remove', '=.id=' + a['.id']]);
        kicked++;
      }
    }
    const msg = '[API 8728] Profil ' + pppoeUser + ' -> ' + targetProfile + ' (' + kicked + ' sesi di-kick)';
    const log = pushLog(db, 'MikroTik API', pppoeUser, 'Berhasil', msg, timestamp);
    return { ok: true, profile: targetProfile, kicked, message: msg, log };
  } catch (err) {
    const log = pushLog(db, 'MikroTik API', pppoeUser, 'Gagal', err.message, timestamp);
    return { ok: false, error: err.message, log };
  } finally {
    client.close();
  }
}

async function testMikroTikConnection(cfg) {
  if (!cfg.mtHost || !cfg.mtUser) return { ok: false, error: 'Host/IP dan Username MikroTik wajib diisi.' };
  const mtMode = cfg.mtMode || 'api';
  const isolirName = String(cfg.mtIsolirProfile || 'ISOLIR-1M').trim();

  if (mtMode === 'rest-http' || mtMode === 'rest-https') {
    const useHttps = mtMode === 'rest-https';
    const base = { host: cfg.mtHost, port: cfg.mtPort || (useHttps ? 443 : 80), user: cfg.mtUser, password: cfg.mtPassword || '', useHttps };
    try {
      const idRes = await mikrotikRestRequest({ ...base, method: 'GET', endpoint: '/system/identity' });
      const resInfo = await mikrotikRestRequest({ ...base, method: 'GET', endpoint: '/system/resource' }).catch(() => ({}));
      const profRes = await mikrotikRestRequest({ ...base, method: 'GET', endpoint: '/ppp/profile' });
      const identity = idRes?.name || 'MikroTik';
      const ver = resInfo?.version || 'v7.x';
      const profiles = Array.isArray(profRes) ? profRes.map(r => r.name).filter(Boolean) : [];
      const hasIsolirProfile = profiles.includes(isolirName);
      return {
        ok: true,
        identity,
        rosVersion: ver,
        profiles,
        hasIsolirProfile,
        message: hasIsolirProfile
          ? ('Terhubung via REST API ke "' + identity + '" (RouterOS ' + ver + ')! Profil "' + isolirName + '" ditemukan.')
          : ('Terhubung ke "' + identity + '" (RouterOS ' + ver + '), namun profil "' + isolirName + '" belum dibuat.')
      };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  const client = new MikroTikBinaryClient({ host: cfg.mtHost, port: cfg.mtPort || 8728, user: cfg.mtUser, password: cfg.mtPassword || '' });
  try {
    await client.connect();
    await client.login();
    const idRes = await client.exec(['/system/identity/print']);
    const resInfo = await client.exec(['/system/resource/print']).catch(() => ({ rows: [] }));
    const profRes = await client.exec(['/ppp/profile/print']);
    const identity = idRes.rows[0]?.name || 'MikroTik';
    const ver = resInfo.rows[0]?.version || 'ROS v6/v7';
    const profiles = profRes.rows.map(r => r.name).filter(Boolean);
    const hasIsolirProfile = profiles.includes(isolirName);
    return {
      ok: true,
      identity,
      rosVersion: ver,
      profiles,
      hasIsolirProfile,
      message: hasIsolirProfile
        ? ('Terhubung via Binary API ke "' + identity + '" (RouterOS ' + ver + ')! Profil "' + isolirName + '" ditemukan.')
        : ('Terhubung ke "' + identity + '" (RouterOS ' + ver + '), namun profil "' + isolirName + '" belum dibuat.')
    };
  } catch (err) {
    return { ok: false, error: err.message };
  } finally {
    client.close();
  }
}

async function runDailyCronJob() {
  if (isCronRunning) return { ok: false, message: 'Proses Cron sedang berjalan.' };
  isCronRunning = true;
  try {
    const db = readDatabase();
    if (!db || !Array.isArray(db.customers) || !Array.isArray(db.invoices)) {
      return { ok: false, message: 'Database belum terinisialisasi.' };
    }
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
      db.invoices.unshift({
        id: invId,
        customerId: cus.id,
        packageId: cus.packageId,
        month: now.month,
        year: now.year,
        baseAmount: price,
        extraFee: 0,
        discount: 0,
        totalAmount: price,
        dueDate,
        status,
        paymentMethod: '',
        paidAt: '',
        collectedBy: '',
        remindersSent: [],
        isDummy: false
      });
      generatedCount++;
    });

    for (const inv of db.invoices) {
      if (inv.status === 'Lunas') continue;
      if (inv.status === 'Belum Bayar' && inv.dueDate < now.datePart) {
        inv.status = 'Jatuh Tempo';
        overdueUpdated++;
      }
      const cus = db.customers.find(c => c.id === inv.customerId);
      if (!cus) continue;
      const pkg = (db.packages || []).find(p => p.id === inv.packageId);
      const daysLeft = diffDaysISO(now.datePart, inv.dueDate);
      if (!Array.isArray(inv.remindersSent)) inv.remindersSent = [];
      let reminderTag = '', tplCategory = '';
      if (daysLeft === 3) {
        reminderTag = 'H-3';
        tplCategory = 'Pengingat Sebelum Jatuh Tempo';
      } else if (daysLeft === 0) {
        reminderTag = 'H-0';
        tplCategory = 'Tagihan Jatuh Tempo';
      } else if (daysLeft <= -3) {
        reminderTag = 'ISOLIR-H+3';
        tplCategory = 'Pemberitahuan Isolir Layanan';
        if (cus.status !== 'Isolir') {
          cus.status = 'Isolir';
          const mtRes = await syncCustomerMikroTik(db, cus, 'isolir', now.full);
          if (mtRes.ok) mtIsolatedCount++;
        }
      }
      if (reminderTag && !inv.remindersSent.includes(reminderTag)) {
        const tpl = (db.templates || []).find(t => t.channel === 'WhatsApp' && t.category === tplCategory);
        if (tpl) {
          const msg = parseTemplate(tpl.body, buildVarMap(db, inv, cus, pkg));
          const res = await sendWhatsAppServer(db, cus.phone, msg, now.full);
          if (res.ok) {
            inv.remindersSent.push(reminderTag);
            waSentCount++;
          } else if (!res.skipped) {
            waFailedCount++;
          }
          await new Promise(r => setTimeout(r, 1200));
        }
      }
    }

    writeDatabaseAtomic(db);
    const curMonthInvs = db.invoices.filter(i => Number(i.month) === now.month && Number(i.year) === now.year);
    const monthlyIncome = curMonthInvs.filter(i => i.status === 'Lunas').reduce((s, i) => s + Number(i.totalAmount || 0), 0);
    const unpaidInvs = db.invoices.filter(i => i.status !== 'Lunas');
    const totalArrears = unpaidInvs.reduce((s, i) => s + Number(i.totalAmount || 0), 0);
    const tgMsg = '🤖 <b>LAPORAN CRON HARIAN ALTRA-BILLING</b>\n<b>' + escapeHtml(db.settings?.ispName || 'ALTRA-BILLING') + '</b>\nTanggal: ' + formatDateIndo(now.datePart) + '\n━━━━━━━━━━━━━━━━━━\n• Tagihan Baru: <b>' + generatedCount + '</b>\n• Jatuh Tempo Baru: <b>' + overdueUpdated + '</b>\n• Auto-Isolir MikroTik: <b>' + mtIsolatedCount + '</b>\n• WA Terkirim: <b>' + waSentCount + '</b> (Gagal: ' + waFailedCount + ')\n• Pendapatan Bulan Ini: <b>' + formatRupiah(monthlyIncome) + '</b>\n• Total Tunggakan (' + unpaidInvs.length + ' inv): <b>' + formatRupiah(totalArrears) + '</b>';
    await sendTelegramServer(db, tgMsg, now.full);
    writeDatabaseAtomic(db);
    return { ok: true, timestamp: now.full, generatedCount, overdueUpdated, mtIsolatedCount, waSentCount, waFailedCount };
  } finally {
    isCronRunning = false;
  }
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(payload));
}

function readRequestBody(req, maxBytes = 10 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on('data', chunk => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Payload terlalu besar'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function safeJsonParse(raw) {
  if (!raw || !String(raw).trim()) return {};
  try {
    return JSON.parse(raw);
  } catch (e) {
    const err = new Error('Format JSON tidak valid');
    err.statusCode = 400;
    throw err;
  }
}

async function initBaileysSocket() {
  const ready = await ensureBaileysLoaded();
  if (!ready) {
    waState.available = false;
    waState.lastError = 'Modul @whiskeysockets/baileys gagal dimuat: ' + (baileysLoadError || 'jalankan npm install');
    return waState;
  }
  if (waSock && waState.status === 'connected') return waState;
  if (waConnectingLock) return waState;

  waConnectingLock = true;
  if (waReconnectTimer) {
    clearTimeout(waReconnectTimer);
    waReconnectTimer = null;
  }

  try {
    if (waSock) {
      try {
        waSock.ev.removeAllListeners();
        waSock.ws.close();
      } catch (e) {}
      waSock = null;
    }

    fs.mkdirSync(BAILEYS_AUTH_DIR, { recursive: true });
    waState.available = true;
    waState.status = 'connecting';
    waState.lastError = null;

    const { state, saveCreds } = await useMultiFileAuthState(BAILEYS_AUTH_DIR);
    let version;
    try {
      if (typeof fetchLatestBaileysVersion === 'function') {
        const v = await fetchLatestBaileysVersion();
        version = v.version;
      }
    } catch (e) {}

    const noopLogger = {
      level: 'silent',
      trace() {},
      debug() {},
      info() {},
      warn() {},
      error() {},
      fatal() {},
      child() { return noopLogger; }
    };

    const cachedKeys = typeof makeCacheableSignalKeyStore === 'function'
      ? makeCacheableSignalKeyStore(state.keys, noopLogger)
      : state.keys;

    waSock = makeWASocket({
      ...(version ? { version } : {}),
      auth: { creds: state.creds, keys: cachedKeys },
      printQRInTerminal: false,
      logger: noopLogger,
      browser: (Browsers && typeof Browsers.ubuntu === 'function') ? Browsers.ubuntu('Chrome') : ['Ubuntu', 'Chrome', '22.04.4'],
      syncFullHistory: false,
      markOnlineOnConnect: false,
      generateHighQualityLinkPreview: false,
      shouldSyncHistoryMessage: () => false,
      getMessage: async () => undefined,
      msgRetryCounterCache: createSimpleCache(500),
      userDevicesCache: createSimpleCache(500),
      connectTimeoutMs: 30000,
      defaultQueryTimeoutMs: 30000
    });

    waSock.ev.on('creds.update', saveCreds);

    waSock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;
      if (qr) {
        waReconnectAttempts = 0;
        waState.status = 'qr_ready';
        waState.lastError = null;
        try {
          waState.qrDataUrl = QRCode ? await QRCode.toDataURL(qr, { width: 260, margin: 1 }) : null;
        } catch (e) {
          waState.qrDataUrl = null;
        }
      }
      if (connection === 'open') {
        waReconnectAttempts = 0;
        waState.status = 'connected';
        waState.qrDataUrl = null;
        waState.lastError = null;
        waState.phone = (waSock.user?.id || '').split(':')[0].split('@')[0] || null;
        waState.name = waSock.user?.name || 'WhatsApp Terhubung';
        console.log('[BAILEYS] Terhubung sebagai:', waState.phone);
      }
      if (connection === 'close') {
        const code = lastDisconnect?.error?.output?.statusCode;
        const errMsg = formatBaileysError(lastDisconnect?.error);
        waSock = null;
        waState.qrDataUrl = null;

        if (code === DisconnectReason?.loggedOut || code === 401) {
          waState.status = 'disconnected';
          waState.phone = null;
          waState.name = null;
          waState.lastError = 'Sesi keluar (logged out). Klik Hubungkan / QR untuk menautkan ulang.';
          fs.rmSync(BAILEYS_AUTH_DIR, { recursive: true, force: true });
          fs.mkdirSync(BAILEYS_AUTH_DIR, { recursive: true });
        } else if (code === 405) {
          waState.status = 'disconnected';
          waState.lastError = 'Koneksi ditolak server WhatsApp (405). Perbarui paket @whiskeysockets/baileys lalu klik Hubungkan / QR.';
        } else if (waReconnectAttempts >= MAX_WA_RECONNECT_ATTEMPTS) {
          waState.status = 'disconnected';
          waState.lastError = 'Gagal menyambung ulang setelah ' + MAX_WA_RECONNECT_ATTEMPTS + ' percobaan (' + errMsg + '). Klik Putus Sesi lalu Hubungkan / QR.';
        } else {
          waReconnectAttempts++;
          const delayMs = Math.min(20000, 3500 * waReconnectAttempts);
          waState.status = 'reconnecting';
          waState.lastError = errMsg + ' (mencoba ulang #' + waReconnectAttempts + ')';
          if (!waReconnectTimer) {
            waReconnectTimer = setTimeout(() => {
              waReconnectTimer = null;
              initBaileysSocket();
            }, delayMs);
          }
        }
      }
    });
  } catch (err) {
    waState.status = 'disconnected';
    waState.lastError = formatBaileysError(err);
  } finally {
    waConnectingLock = false;
  }
  return waState;
}

ensureBaileysLoaded().then((ok) => {
  waState.available = ok;
  waState.baileysVersion = baileysPkgVersion;
  if (ok && fs.existsSync(path.join(BAILEYS_AUTH_DIR, 'creds.json'))) {
    initBaileysSocket();
  }
});

const server = http.createServer(async (req, res) => {
  const pathname = new URL(req.url, 'http://' + (req.headers.host || 'localhost')).pathname;
  try {
    if (pathname === '/api/health' && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, mode: 'armbian-server', baileysAvailable: !!makeWASocket, baileysVersion: baileysPkgVersion, time: new Date().toISOString() });
    }
    if (pathname === '/api/system' && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, system: getArmbianSystemInfo() });
    }
    if (pathname === '/api/wa/status' && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, wa: waState });
    }
    if (pathname === '/api/wa/connect' && req.method === 'POST') {
      waReconnectAttempts = 0;
      return sendJson(res, 200, { ok: true, wa: await initBaileysSocket() });
    }
    if (pathname === '/api/wa/logout' && req.method === 'POST') {
      waReconnectAttempts = 0;
      if (waReconnectTimer) {
        clearTimeout(waReconnectTimer);
        waReconnectTimer = null;
      }
      try { if (waSock) await waSock.logout(); } catch (e) {}
      waSock = null;
      waState = { available: !!makeWASocket, status: 'disconnected', qrDataUrl: null, phone: null, name: null, lastError: null };
      fs.rmSync(BAILEYS_AUTH_DIR, { recursive: true, force: true });
      fs.mkdirSync(BAILEYS_AUTH_DIR, { recursive: true });
      return sendJson(res, 200, { ok: true, wa: waState });
    }
    if (pathname === '/api/wa/send' && req.method === 'POST') {
      const body = safeJsonParse(await readRequestBody(req));
      const phoneTarget = body.phone || body.target || body.number || '';
      const msgBody = body.message || body.text || '';
      const db = readDatabase() || { settings: { waPayloadType: 'baileys-builtin' }, logs: [] };
      const overrideSettings = {
        ...(db.settings || {}),
        ...(body.waPayloadType ? { waPayloadType: body.waPayloadType } : {}),
        ...(body.waEndpoint ? { waEndpoint: body.waEndpoint } : {}),
        ...(body.waApiKey ? { waApiKey: body.waApiKey } : {}),
        ...(body.waSender ? { waSender: body.waSender } : {})
      };
      if (!overrideSettings.waPayloadType) overrideSettings.waPayloadType = 'baileys-builtin';
      const now = getNowParts(overrideSettings.timezone || 'Asia/Makassar');
      const r = await sendWhatsAppServer(db, phoneTarget, msgBody, now.full, overrideSettings);
      if (fs.existsSync(DB_FILE)) writeDatabaseAtomic(db);
      return sendJson(res, r.ok ? 200 : 400, r);
    }
    if (pathname === '/api/tg/send' && req.method === 'POST') {
      const body = safeJsonParse(await readRequestBody(req));
      const db = readDatabase() || { settings: {}, logs: [] };
      const overrideSettings = {
        tgBotToken: body.tgBotToken || db.settings?.tgBotToken || '',
        tgChatId: body.tgChatId || body.chatId || db.settings?.tgChatId || ''
      };
      const now = getNowParts(db.settings?.timezone || 'Asia/Makassar');
      const r = await sendTelegramServer(db, body.message || body.text || '', now.full, overrideSettings);
      if (fs.existsSync(DB_FILE)) writeDatabaseAtomic(db);
      return sendJson(res, r.ok ? 200 : 400, r);
    }
    if (pathname === '/api/db' && req.method === 'GET') {
      const db = readDatabase();
      return sendJson(res, 200, db ? { initialized: true, data: db } : { initialized: false, data: null });
    }
    if (pathname === '/api/db' && req.method === 'POST') {
      const parsed = safeJsonParse(await readRequestBody(req));
      if (!parsed || !Array.isArray(parsed.customers) || !Array.isArray(parsed.invoices)) {
        return sendJson(res, 400, { ok: false, error: 'Struktur tidak valid' });
      }
      writeDatabaseAtomic(parsed);
      return sendJson(res, 200, { ok: true });
    }
    if (pathname === '/api/cron/run' && req.method === 'POST') {
      if (CRON_SECRET && req.headers['x-cron-secret'] !== CRON_SECRET) {
        return sendJson(res, 401, { ok: false, error: 'Unauthorized' });
      }
      return sendJson(res, 200, await runDailyCronJob());
    }
    if (pathname === '/api/mikrotik/test' && req.method === 'POST') {
      const body = safeJsonParse(await readRequestBody(req));
      const db = readDatabase();
      const resTest = await testMikroTikConnection({ ...(db?.settings || {}), ...body });
      return sendJson(res, resTest.ok ? 200 : 400, resTest);
    }
    if (pathname === '/api/mikrotik/sync' && req.method === 'POST') {
      const { customerId, action } = safeJsonParse(await readRequestBody(req));
      const db = readDatabase();
      if (!db) return sendJson(res, 400, { ok: false, error: 'DB belum siap' });
      const cus = (db.customers || []).find(c => c.id === customerId);
      if (!cus) return sendJson(res, 404, { ok: false, error: 'Pelanggan tidak ditemukan' });
      const now = getNowParts(db.settings?.timezone || 'Asia/Makassar');
      const r = await syncCustomerMikroTik(db, cus, action === 'isolir' ? 'isolir' : 'restore', now.full);
      writeDatabaseAtomic(db);
      return sendJson(res, r.ok || r.skipped ? 200 : 400, r);
    }
    if (pathname === '/' || pathname === '/index.html') {
      const indexFile = fs.existsSync(path.join(ROOT_DIR, 'index.html')) ? path.join(ROOT_DIR, 'index.html') : path.join(ROOT_DIR, 'altra-billing.html');
      if (!fs.existsSync(indexFile)) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('index.html tidak ditemukan.');
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return fs.createReadStream(indexFile).pipe(res);
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
  } catch (err) {
    const status = err.statusCode || 500;
    console.error('[SERVER ERROR]', err.message);
    sendJson(res, status, { ok: false, error: err.message });
  }
});

server.listen(PORT, HOST, () => {
  console.log('ALTRA-BILLING Server aktif di http://' + HOST + ':' + PORT);
});
