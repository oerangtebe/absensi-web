/** 02_Core.gs — helper umum: lapisan DB, waktu, sesi login, audit, kunci, error. */

var HARI = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
var STATUS_ABSEN = ['Hadir', 'Terlambat', 'Izin', 'Sakit', 'Alpha'];
var TIME_COLS = { waktu: 1, jam_mulai: 1, jam_selesai: 1 };
var STR_COLS = { nis: 1, barcode_code: 1, kunci_unik: 1, tahun_ajaran: 1, nip: 1, kode: 1 };
var MEMO_ = {};

// ---------- error ----------
function fail_(code, msg, extra) {
  var e = new Error(msg);
  e.api = true; e.code = code; e.extra = extra || null;
  throw e;
}

// ---------- spreadsheet ----------
function ss_() {
  var id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
}
function sheet_(name) {
  var s = ss_().getSheetByName(name);
  if (!s) throw new Error('Sheet tidak ditemukan: ' + name + ' (jalankan setup())');
  return s;
}
function toObj_(h, vals, rowNum) {
  var o = { _row: rowNum };
  for (var i = 0; i < h.length; i++) {
    var v = vals[i], k = h[i];
    if (v instanceof Date) {
      var tz = Session.getScriptTimeZone();
      v = k === 'tanggal' ? Utilities.formatDate(v, tz, 'yyyy-MM-dd')
        : TIME_COLS[k] ? Utilities.formatDate(v, tz, 'HH:mm:ss')
        : Utilities.formatDate(v, tz, 'yyyy-MM-dd HH:mm:ss');
    } else if (STR_COLS[k] && v !== '') {
      v = String(v);
    }
    o[k] = v;
  }
  return o;
}
function readAll_(name) {
  var sh = sheet_(name), lr = sh.getLastRow(), lc = sh.getLastColumn();
  var headers = sh.getRange(1, 1, 1, lc).getValues()[0];
  var rows = [];
  if (lr > 1) {
    var vals = sh.getRange(2, 1, lr - 1, lc).getValues();
    for (var i = 0; i < vals.length; i++) rows.push(toObj_(headers, vals[i], i + 2));
  }
  return { sh: sh, headers: headers, rows: rows };
}
/** Baca n baris terakhir (cepat untuk absensi_logs yang terus membesar). */
function readTail_(name, n) {
  var sh = sheet_(name), lr = sh.getLastRow(), lc = sh.getLastColumn();
  var headers = sh.getRange(1, 1, 1, lc).getValues()[0];
  var start = Math.max(2, lr - n + 1), rows = [];
  if (lr >= 2) {
    var vals = sh.getRange(start, 1, lr - start + 1, lc).getValues();
    for (var i = 0; i < vals.length; i++) rows.push(toObj_(headers, vals[i], start + i));
  }
  return { rows: rows, truncated: start > 2 };
}
function appendObj_(name, obj) {
  var sh = sheet_(name), lc = sh.getLastColumn();
  var h = sh.getRange(1, 1, 1, lc).getValues()[0];
  var row = h.map(function (c) { return obj[c] == null ? '' : obj[c]; });
  var r = sh.getLastRow() + 1;
  sh.getRange(r, 1, 1, lc).setValues([row]);
  return r;
}
function updateObj_(name, rowNum, patch) {
  var sh = sheet_(name), lc = sh.getLastColumn();
  var h = sh.getRange(1, 1, 1, lc).getValues()[0];
  var rng = sh.getRange(rowNum, 1, 1, lc), cur = rng.getValues()[0];
  h.forEach(function (c, i) { if (Object.prototype.hasOwnProperty.call(patch, c)) cur[i] = patch[c]; });
  rng.setValues([cur]);
}

// ---------- waktu ----------
function tz_() { return settings_().timezone || 'Asia/Jakarta'; }
function nowParts_(d) {
  d = d || new Date();
  var tz = tz_();
  return {
    tanggal: Utilities.formatDate(d, tz, 'yyyy-MM-dd'),
    waktu: Utilities.formatDate(d, tz, 'HH:mm:ss'),
    hari: HARI[Number(Utilities.formatDate(d, tz, 'u')) % 7]
  };
}
function ts_() { var n = nowParts_(); return n.tanggal + ' ' + n.waktu; }
function ymd_(s) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  if (!m) fail_('VALIDATION', 'Format tanggal harus YYYY-MM-DD');
  var t = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  if (Utilities.formatDate(new Date(t), 'UTC', 'yyyy-MM-dd') !== s) fail_('VALIDATION', 'Tanggal tidak valid');
  return t;
}
function diffDays_(a, b) { return Math.round((ymd_(b) - ymd_(a)) / 86400000); } // b - a
function addDays_(s, n) { return Utilities.formatDate(new Date(ymd_(s) + n * 86400000), 'UTC', 'yyyy-MM-dd'); }
function hariOf_(s) { return HARI[new Date(ymd_(s)).getUTCDay()]; }
function timeSec_(s) {
  var m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(s == null ? '' : s));
  if (!m || +m[1] > 23 || +m[2] > 59 || +(m[3] || 0) > 59) return null;
  return +m[1] * 3600 + +m[2] * 60 + (+m[3] || 0);
}
function normTime_(s) {
  var t = timeSec_(s);
  if (t == null) return null;
  var p = function (n) { return (n < 10 ? '0' : '') + n; };
  return p(Math.floor(t / 3600)) + ':' + p(Math.floor(t % 3600 / 60)) + ':' + p(t % 60);
}
function liburSet_() {
  if (MEMO_.libur) return MEMO_.libur;
  var o = {};
  readAll_('kalender_libur').rows.forEach(function (r) { if (r.tanggal) o[r.tanggal] = r.keterangan || true; });
  return (MEMO_.libur = o);
}
function isLibur_(tanggal) { return !!liburSet_()[tanggal]; }

// ---------- pengaturan ----------
function castSetting_(v, t) {
  if (v instanceof Date) v = Utilities.formatDate(v, Session.getScriptTimeZone(), 'HH:mm');
  if (t === 'number') return Number(v);
  if (t === 'bool') return String(v).toUpperCase() === 'TRUE';
  return String(v == null ? '' : v);
}
function settings_() {
  if (MEMO_.settings) return MEMO_.settings;
  var c = CacheService.getScriptCache(), raw = c.get('settings');
  if (raw) return (MEMO_.settings = JSON.parse(raw));
  var out = {};
  DEFAULT_SETTINGS.forEach(function (d) { out[d[0]] = castSetting_(d[1], d[2]); });
  readAll_('pengaturan').rows.forEach(function (r) { out[r.key] = castSetting_(r.value, r.tipe); });
  try { c.put('settings', JSON.stringify(out), 60); } catch (e) { /* abaikan */ }
  return (MEMO_.settings = out);
}
function clearSettingsCache_() { MEMO_.settings = null; CacheService.getScriptCache().remove('settings'); }

// ---------- master helper ----------
function kelasMap_() {
  if (MEMO_.kelas) return MEMO_.kelas;
  var m = {};
  readAll_('kelas').rows.forEach(function (r) { m[r.kelas_id] = r; });
  return (MEMO_.kelas = m);
}
function kelasName_(id) { var k = kelasMap_()[id]; return k ? k.nama_kelas : String(id || ''); }
function siswaMap_() { // barcode_code -> siswa (untuk scan), di-cache 5 menit
  var c = CacheService.getScriptCache(), raw = c.get('siswa_map');
  if (raw) return JSON.parse(raw);
  var m = {};
  readAll_('siswas').rows.forEach(function (r) {
    if (r.barcode_code) m[String(r.barcode_code).toUpperCase()] = { nis: String(r.nis), nama: r.nama, kelas_id: r.kelas_id, status_data: r.status_data };
  });
  try { c.put('siswa_map', JSON.stringify(m), 300); } catch (e) { /* data besar: lewati cache */ }
  return m;
}
function clearSiswaCache_() { CacheService.getScriptCache().remove('siswa_map'); }

// ---------- teks & angka ----------
function cleanText_(v, max) {
  var s = String(v == null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim();
  if (max && s.length > max) fail_('VALIDATION', 'Teks terlalu panjang (maks ' + max + ' karakter)');
  if (/^[=+\-@]/.test(s)) s = "'" + s; // cegah injeksi formula
  return s;
}
function uid8_() { return Utilities.getUuid().replace(/-/g, '').slice(0, 8).toUpperCase(); }
function round1_(n) { return Math.round(n * 10) / 10; }

// ---------- kunci ----------
function withLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(8000)) fail_('SERVER_BUSY', 'Sistem sibuk, silakan ulangi.');
  try { return fn(); } finally { lock.releaseLock(); }
}

// ---------- audit & tulis aman ----------
function maskVal_(field, v) {
  if (field === 'password_hash' || field === 'salt') return '***';
  return String(v == null ? '' : v).slice(0, 500);
}
function audit_(ctx, aksi, sheetName, key, changes, alasan) {
  if (!changes.length) return;
  var t = ts_(), u = ctx.user || {};
  var rows = changes.map(function (c) {
    return [uid8_(), t, u.user_id || '-', u.role || '-', aksi, sheetName, String(key), c.field,
      maskVal_(c.field, c.lama), maskVal_(c.field, c.baru), alasan || '', (ctx.device || '')];
  });
  var sh = sheet_('audit_logs');
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
}
function stampCreate_(obj, userId) {
  var t = ts_();
  obj.dibuat_oleh = userId; obj.dibuat_pada = t; obj.diubah_oleh = userId; obj.diubah_pada = t; obj.versi = 1;
  return obj;
}
/** Tambah baris + audit; jika audit gagal, baris dibatalkan. Harus dipanggil di dalam withLock_. */
function createRow_(name, obj, ctx, key, alasan) {
  stampCreate_(obj, ctx.user.user_id);
  var row = appendObj_(name, obj);
  try { audit_(ctx, 'tambah', name, key, [{ field: '*', lama: '', baru: JSON.stringify(obj).slice(0, 450) }], alasan); }
  catch (e) { sheet_(name).deleteRow(row); throw e; }
  return row;
}
/** Ubah baris + audit per field; jika audit gagal, nilai lama dikembalikan. */
function changeRow_(name, r, patch, ctx, key, alasan, aksi) {
  var changes = [], oldPart = {};
  Object.keys(patch).forEach(function (f) {
    var a = r[f] == null ? '' : String(r[f]), b = patch[f] == null ? '' : String(patch[f]);
    if (a !== b) changes.push({ field: f, lama: r[f], baru: patch[f] });
    oldPart[f] = r[f];
  });
  if (!changes.length) return r;
  var meta = { diubah_oleh: ctx.user.user_id, diubah_pada: ts_(), versi: Number(r.versi || 1) + 1 };
  ['diubah_oleh', 'diubah_pada', 'versi'].forEach(function (f) { oldPart[f] = r[f]; });
  var full = {};
  Object.keys(patch).forEach(function (f) { full[f] = patch[f]; });
  Object.keys(meta).forEach(function (f) { full[f] = meta[f]; });
  updateObj_(name, r._row, full);
  try { audit_(ctx, aksi || 'ubah', name, key, changes, alasan); }
  catch (e) { updateObj_(name, r._row, oldPart); throw e; }
  var out = {};
  Object.keys(r).forEach(function (f) { out[f] = r[f]; });
  Object.keys(full).forEach(function (f) { out[f] = full[f]; });
  return out;
}

// ---------- login & sesi ----------
function hashPw_(pw, salt) {
  var d = salt + '|' + pw;
  for (var i = 0; i < 300; i++) {
    d = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, d + salt));
  }
  return d;
}
function eq_(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  var r = 0;
  for (var i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
function login_(p) {
  var uname = String(p.username || '').trim().toLowerCase(), pw = String(p.password || '');
  var c = CacheService.getScriptCache(), fk = 'fail:' + uname;
  if (Number(c.get(fk) || 0) >= 5) fail_('LOGIN_LOCKED', 'Terlalu banyak percobaan. Coba lagi beberapa menit.');
  var u = readAll_('users').rows.filter(function (r) { return String(r.username).toLowerCase() === uname; })[0];
  var good = u && u.status_data === 'aktif' && eq_(hashPw_(pw, u.salt), u.password_hash);
  if (!good) {
    c.put(fk, String(Number(c.get(fk) || 0) + 1), 300);
    fail_('LOGIN_FAILED', 'Username atau kata sandi salah.');
  }
  c.remove(fk);
  var token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  var info = { user_id: u.user_id, username: u.username, nama: u.nama, role: u.role, guru_id: u.guru_id };
  c.put('sess:' + token, JSON.stringify(info), 21600);
  return { token: token, user: info };
}
function session_(token) {
  if (!token) return null;
  var c = CacheService.getScriptCache(), raw = c.get('sess:' + token);
  if (!raw) return null;
  var u = JSON.parse(raw);
  var st = c.get('ustat:' + u.user_id);
  if (!st) {
    var r = readAll_('users').rows.filter(function (x) { return x.user_id === u.user_id; })[0];
    st = JSON.stringify({ s: r ? r.status_data : 'x', role: r ? r.role : '', guru_id: r ? r.guru_id : '' });
    c.put('ustat:' + u.user_id, st, 30);
  }
  st = JSON.parse(st);
  if (st.s !== 'aktif') { c.remove('sess:' + token); return null; }
  u.role = st.role; u.guru_id = st.guru_id;
  return u;
}
