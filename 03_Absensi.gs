/** 03_Absensi.gs — scan publik, dashboard & log Guru Piket/Admin. */

// =====================================================================
// PUBLIK
// =====================================================================
function publicInfo_() {
  var S = settings_(), n = nowParts_();
  return { nama_sekolah: S.nama_sekolah, scan_dibuka: S.scan_dibuka, tanggal: n.tanggal, waktu: n.waktu,
    timezone: S.timezone, server_ms: new Date().getTime() };
}

function sesiOf_(waktu, list) {
  var ns = timeSec_(waktu), found = null;
  String(list || '').split(';').forEach(function (s) {
    var p = s.split('|');
    if (p.length === 3 && !found && ns >= timeSec_(p[1]) && ns <= timeSec_(p[2])) found = p[0].trim();
  });
  return found;
}
function doneKey_(tanggal, sesi, nis) { return 'done:' + tanggal + '|' + sesi + '|' + nis; }

function reject_(code, msg, device, kode, siswa, waktuAda) {
  if (code !== 'RATE_LIMITED') {
    try {
      appendObj_('scan_rejects', { waktu: ts_(), kode_terpotong: String(kode || '').slice(0, 4) + '***', alasan: code, device_id: device });
    } catch (e) { /* jangan gagalkan respons */ }
  }
  var r = { ok: false, code: code, message: msg };
  if (siswa) { r.nama = siswa.nama; r.kelas = kelasName_(siswa.kelas_id); if (waktuAda) r.waktu = waktuAda; }
  return r;
}

function scanSubmit_(p, ctx) {
  var cache = CacheService.getScriptCache();
  var idem = String(p.client_scan_id || '').replace(/[^\w-]/g, '').slice(0, 64);
  if (idem) { var prev = cache.get('idem:' + idem); if (prev) return JSON.parse(prev); }
  var res = scanCore_(p, cache);
  if (idem) cache.put('idem:' + idem, JSON.stringify(res), 120);
  return res;
}

function scanCore_(p, cache) {
  var S = settings_();
  var device = String(p.device_id || '-').replace(/[^\w.-]/g, '').slice(0, 40) || '-';
  var source = p.source === 'kamera' ? 'kamera' : 'scanner';

  // 2. normalisasi & format
  var code = String(p.barcode_code == null ? '' : p.barcode_code).trim().toUpperCase();
  if (!/^[A-Z0-9-]{6,32}$/.test(code)) return reject_('INVALID_FORMAT', 'Kode tidak valid, coba pindai ulang.', device, code);

  // 3. jendela scan
  var now = nowParts_(), ns = timeSec_(now.waktu);
  var closedMsg = 'Absensi belum dibuka atau sudah ditutup.';
  if (!S.scan_dibuka) return reject_('SCAN_CLOSED', closedMsg, device, code);
  var ws = timeSec_(S.jam_scan_mulai), we = timeSec_(S.jam_scan_selesai);
  if (ws != null && we != null && (ns < ws || ns > we)) return reject_('SCAN_CLOSED', closedMsg, device, code);
  if (isLibur_(now.tanggal)) return reject_('SCAN_CLOSED', 'Hari ini libur.', device, code);
  var sesi = 'harian';
  if (S.mode_absen === 'per_sesi') {
    sesi = sesiOf_(now.waktu, S.sesi_list);
    if (!sesi) return reject_('SCAN_CLOSED', closedMsg, device, code);
  }

  // 4. anti-spam (per perangkat & per kode) sebelum menyentuh sheet
  var dk = 'dev:' + device, dc = Number(cache.get(dk) || 0);
  if (dc >= 60) return reject_('RATE_LIMITED', 'Terlalu banyak pemindaian. Tunggu sebentar.', device, code);
  cache.put(dk, String(dc + 1), 60);
  var ak = 'scan:' + code;
  if (cache.get(ak)) return reject_('RATE_LIMITED', 'Tunggu beberapa detik lalu coba lagi.', device, code);
  cache.put(ak, '1', Math.max(1, Math.round(S.jeda_antiscan_detik || 5)));

  // 5-10. di dalam kunci
  return withLock_(function () {
    var s = siswaMap_()[code];
    if (!s || s.status_data !== 'aktif') return reject_('NOT_ELIGIBLE', 'Kartu tidak dapat digunakan. Hubungi tata usaha.', device, code);

    var dkey = doneKey_(now.tanggal, sesi, s.nis);
    var done = cache.get(dkey);
    if (!done) {
      var tail = readTail_('absensi_logs', 4000).rows;
      for (var i = tail.length - 1; i >= 0; i--) {
        var r = tail[i];
        if (r.tanggal === now.tanggal && String(r.nis) === s.nis && r.sesi === sesi && r.status_data === 'aktif') { done = r.waktu; break; }
      }
    }
    if (done) {
      cache.put(dkey, String(done), 21600);
      return reject_('ALREADY_SCANNED', 'Anda sudah absen hari ini pukul ' + String(done).slice(0, 5) + '.', device, code, s, String(done));
    }

    var batas = timeSec_(S.jam_masuk) + Math.round(S.toleransi_menit || 0) * 60;
    var status = ns <= batas ? 'Hadir' : 'Terlambat';
    var obj = stampCreate_({
      log_id: 'L' + now.tanggal.replace(/-/g, '') + '-' + uid8_(), tanggal: now.tanggal, waktu: now.waktu, nis: s.nis,
      kelas_id: s.kelas_id, barcode_code: code, sesi: sesi, status: status, keterangan: '',
      sumber_input: source, device_id: device, status_data: 'aktif'
    }, 'public');
    appendObj_('absensi_logs', obj);
    cache.put(dkey, now.waktu, 21600);
    return { ok: true, status: status, nama: s.nama, kelas: kelasName_(s.kelas_id), waktu: now.waktu, tanggal: now.tanggal,
      message: 'Absensi berhasil dicatat' };
  });
}

// =====================================================================
// RINGKASAN & REKAP (Piket/Admin)
// =====================================================================
function logsOnDate_(tanggal, full) {
  var rows;
  if (!full) {
    var t = readTail_('absensi_logs', 5000);
    rows = t.rows;
    if (t.truncated && rows.length && rows[0].tanggal > tanggal) full = true;
  }
  if (full) rows = readAll_('absensi_logs').rows;
  return rows.filter(function (r) { return r.tanggal === tanggal && r.status_data === 'aktif'; });
}

function summaryForDate_(tanggal) {
  var siswa = readAll_('siswas').rows.filter(function (s) { return s.status_data === 'aktif'; });
  var firstBy = {};
  logsOnDate_(tanggal).forEach(function (l) { if (!firstBy[l.nis]) firstBy[l.nis] = l; });
  var tot = { aktif: siswa.length, Hadir: 0, Terlambat: 0, Izin: 0, Sakit: 0, Alpha: 0, belum: 0 };
  var per = {}, belum = [];
  siswa.forEach(function (s) {
    var k = per[s.kelas_id] || (per[s.kelas_id] = { kelas_id: s.kelas_id, nama_kelas: kelasName_(s.kelas_id), aktif: 0, Hadir: 0, Terlambat: 0, Izin: 0, Sakit: 0, Alpha: 0, belum: 0 });
    k.aktif++;
    var l = firstBy[String(s.nis)];
    if (l && STATUS_ABSEN.indexOf(l.status) >= 0) { k[l.status]++; tot[l.status]++; }
    else { k.belum++; tot.belum++; belum.push({ nis: String(s.nis), nama: s.nama, kelas_id: s.kelas_id, kelas: kelasName_(s.kelas_id) }); }
  });
  var pct = function (o) { return o.aktif > 0 ? round1_((o.Hadir + o.Terlambat) / o.aktif * 100) : null; };
  var kelasArr = Object.keys(per).map(function (id) { var k = per[id]; k.persen = pct(k); return k; })
    .sort(function (a, b) { return a.nama_kelas < b.nama_kelas ? -1 : 1; });
  tot.persen = pct(tot);
  return { tanggal: tanggal, total: tot, per_kelas: kelasArr, belum: belum };
}

function piketDashboard_() {
  var n = nowParts_(), s = summaryForDate_(n.tanggal);
  return { tanggal: n.tanggal, diperbarui: n.waktu, total: s.total, per_kelas: s.per_kelas,
    belum_total: s.belum.length, belum_list: s.belum.slice(0, 20) };
}
function rekapKelas_(p) {
  var tanggal = p.tanggal || nowParts_().tanggal; ymd_(tanggal);
  var s = summaryForDate_(tanggal);
  return { tanggal: tanggal, total: s.total, per_kelas: s.per_kelas };
}
function siswaSearch_(p) {
  var q = String(p.q || '').toLowerCase().trim();
  if (q.length < 2) return { rows: [] };
  var rows = readAll_('siswas').rows.filter(function (s) {
    return s.status_data === 'aktif' && (!p.kelas_id || s.kelas_id === p.kelas_id) &&
      (String(s.nama).toLowerCase().indexOf(q) >= 0 || String(s.nis).toLowerCase().indexOf(q) >= 0);
  }).slice(0, 20).map(function (s) { return { nis: String(s.nis), nama: s.nama, kelas_id: s.kelas_id, kelas: kelasName_(s.kelas_id) }; });
  return { rows: rows };
}
function kelasOptions_() {
  var rows = [];
  var m = kelasMap_();
  Object.keys(m).forEach(function (id) { if (m[id].status_data === 'aktif') rows.push({ kelas_id: id, nama_kelas: m[id].nama_kelas }); });
  return { rows: rows.sort(function (a, b) { return a.nama_kelas < b.nama_kelas ? -1 : 1; }) };
}

// =====================================================================
// LOG HARIAN: daftar, catat manual, koreksi, batal, pulihkan
// =====================================================================
function srcOf_(user) { return user.role === 'admin' ? 'admin' : 'piket'; }

function assertEditWindow_(user, tanggal) {
  var now = nowParts_(), d = diffDays_(tanggal, now.tanggal);
  if (d < 0) fail_('VALIDATION', 'Tanggal tidak boleh di masa depan.');
  if (user.role !== 'admin' && d > settings_().batas_koreksi_piket_hari)
    fail_('LOCKED', 'Tanggal ini di luar batas koreksi Guru Piket. Hubungi Admin.');
}

function validateLog_(status, waktu, ket) {
  if (STATUS_ABSEN.indexOf(status) < 0) fail_('VALIDATION', 'Status tidak valid.');
  var w = '';
  if (status === 'Hadir' || status === 'Terlambat') {
    w = normTime_(waktu);
    if (!w) fail_('VALIDATION', 'Waktu wajib diisi (HH:MM) untuk Hadir/Terlambat.');
  } else if (waktu) {
    fail_('VALIDATION', 'Waktu harus dikosongkan untuk ' + status + '.');
  }
  if ((status === 'Izin' || status === 'Sakit') && !ket) fail_('VALIDATION', 'Keterangan wajib untuk Izin/Sakit.');
  return { status: status, waktu: w, keterangan: ket };
}

function logList_(p, ctx) {
  var dari = p.dari || p.tanggal || nowParts_().tanggal, sampai = p.sampai || p.tanggal || dari;
  ymd_(dari); ymd_(sampai);
  if (diffDays_(dari, sampai) < 0) fail_('VALIDATION', 'Rentang tanggal terbalik.');
  if (diffDays_(dari, sampai) > 92) fail_('VALIDATION', 'Rentang maksimal 92 hari.');
  var q = String(p.q || '').toLowerCase().trim();
  var sMap = {};
  readAll_('siswas').rows.forEach(function (s) { sMap[String(s.nis)] = s; });
  var sd = p.status_data || 'aktif';
  var rows = readAll_('absensi_logs').rows.filter(function (l) {
    if (l.tanggal < dari || l.tanggal > sampai) return false;
    if (sd !== 'semua' && l.status_data !== sd) return false;
    if (p.kelas_id && l.kelas_id !== p.kelas_id) return false;
    if (p.status && l.status !== p.status) return false;
    if (p.sumber && l.sumber_input !== p.sumber) return false;
    if (q) { var s = sMap[String(l.nis)]; if (String(l.nis).toLowerCase().indexOf(q) < 0 && !(s && String(s.nama).toLowerCase().indexOf(q) >= 0)) return false; }
    return true;
  });
  rows.sort(function (a, b) { return (b.tanggal + b.waktu) < (a.tanggal + a.waktu) ? -1 : 1; });
  var page = Math.max(1, Number(p.page) || 1), per = 200, total = rows.length;
  var out = rows.slice((page - 1) * per, page * per).map(function (l) {
    var s = sMap[String(l.nis)];
    return { log_id: l.log_id, tanggal: l.tanggal, waktu: l.waktu, nis: String(l.nis), nama: s ? s.nama : '(tidak ditemukan)',
      kelas_id: l.kelas_id, kelas: kelasName_(l.kelas_id), sesi: l.sesi, status: l.status, keterangan: l.keterangan,
      sumber_input: l.sumber_input, status_data: l.status_data, diubah_oleh: l.diubah_oleh, diubah_pada: l.diubah_pada, versi: l.versi };
  });
  return { rows: out, total: total, page: page, per_page: per };
}

function logCreate_(p, ctx) {
  var S = settings_(), tanggal = p.tanggal || nowParts_().tanggal;
  ymd_(tanggal); assertEditWindow_(ctx.user, tanggal);
  var f = validateLog_(String(p.status || ''), p.waktu, cleanText_(p.keterangan, 300));
  var nis = String(p.nis || '').trim();
  var sesi = 'harian';
  if (S.mode_absen === 'per_sesi') {
    sesi = cleanText_(p.sesi, 30) || (f.waktu ? sesiOf_(f.waktu, S.sesi_list) : '');
    if (!sesi) fail_('VALIDATION', 'Sesi wajib diisi pada mode per sesi.');
  }
  return withLock_(function () {
    var s = readAll_('siswas').rows.filter(function (x) { return String(x.nis) === nis; })[0];
    if (!s || s.status_data !== 'aktif') fail_('NOT_FOUND', 'Siswa tidak ditemukan atau tidak aktif.');
    var dup = logsOnDate_(tanggal, true).filter(function (l) { return String(l.nis) === nis && l.sesi === sesi; })[0];
    if (dup) fail_('DUPLICATE', 'Siswa sudah punya catatan pada tanggal/sesi ini. Gunakan Koreksi.', { log_id: dup.log_id });
    var obj = { log_id: 'L' + tanggal.replace(/-/g, '') + '-' + uid8_(), tanggal: tanggal, waktu: f.waktu, nis: nis,
      kelas_id: s.kelas_id, barcode_code: String(s.barcode_code || ''), sesi: sesi, status: f.status, keterangan: f.keterangan,
      sumber_input: srcOf_(ctx.user), device_id: ctx.device || '', status_data: 'aktif' };
    createRow_('absensi_logs', obj, ctx, obj.log_id, cleanText_(p.alasan, 300));
    CacheService.getScriptCache().remove(doneKey_(tanggal, sesi, nis));
    return { ok: true, log: obj };
  });
}

function logCorrect_(p, ctx) {
  var alasan = cleanText_(p.alasan, 300);
  if (alasan.length < 5) fail_('VALIDATION', 'Alasan koreksi wajib (minimal 5 karakter).');
  return withLock_(function () {
    var r = readAll_('absensi_logs').rows.filter(function (x) { return x.log_id === p.log_id; })[0];
    if (!r) fail_('NOT_FOUND', 'Baris log tidak ditemukan.');
    if (r.status_data !== 'aktif') fail_('VALIDATION', 'Baris sudah dibatalkan. Pulihkan dahulu (Admin).');
    if (Number(r.versi) !== Number(p.versi)) fail_('CONFLICT', 'Data sudah diubah pengguna lain. Muat ulang lalu coba lagi.');
    assertEditWindow_(ctx.user, r.tanggal);
    var f = validateLog_(String(p.status || ''), p.waktu, cleanText_(p.keterangan, 300));
    var upd = changeRow_('absensi_logs', r, { status: f.status, waktu: f.waktu, keterangan: f.keterangan, sumber_input: srcOf_(ctx.user) },
      ctx, r.log_id, alasan, 'koreksi');
    CacheService.getScriptCache().remove(doneKey_(r.tanggal, r.sesi, r.nis));
    return { ok: true, log: upd };
  });
}

function logCancel_(p, ctx) {
  var alasan = cleanText_(p.alasan, 300);
  if (alasan.length < 5) fail_('VALIDATION', 'Alasan pembatalan wajib (minimal 5 karakter).');
  return withLock_(function () {
    var r = readAll_('absensi_logs').rows.filter(function (x) { return x.log_id === p.log_id; })[0];
    if (!r) fail_('NOT_FOUND', 'Baris log tidak ditemukan.');
    if (r.status_data !== 'aktif') fail_('VALIDATION', 'Baris sudah dibatalkan.');
    if (Number(r.versi) !== Number(p.versi)) fail_('CONFLICT', 'Data sudah diubah pengguna lain. Muat ulang.');
    assertEditWindow_(ctx.user, r.tanggal);
    var upd = changeRow_('absensi_logs', r, { status_data: 'dibatalkan', sumber_input: srcOf_(ctx.user) }, ctx, r.log_id, alasan, 'batal');
    CacheService.getScriptCache().remove(doneKey_(r.tanggal, r.sesi, r.nis));
    return { ok: true, log: upd };
  });
}

function logRestore_(p, ctx) { // Admin
  var alasan = cleanText_(p.alasan, 300);
  if (alasan.length < 5) fail_('VALIDATION', 'Alasan pemulihan wajib (minimal 5 karakter).');
  return withLock_(function () {
    var all = readAll_('absensi_logs').rows;
    var r = all.filter(function (x) { return x.log_id === p.log_id; })[0];
    if (!r) fail_('NOT_FOUND', 'Baris log tidak ditemukan.');
    if (r.status_data !== 'dibatalkan') fail_('VALIDATION', 'Baris tidak dalam status dibatalkan.');
    var dup = all.filter(function (x) { return x.status_data === 'aktif' && x.tanggal === r.tanggal && String(x.nis) === String(r.nis) && x.sesi === r.sesi; })[0];
    if (dup) fail_('DUPLICATE', 'Sudah ada catatan aktif untuk siswa/tanggal/sesi ini.', { log_id: dup.log_id });
    var upd = changeRow_('absensi_logs', r, { status_data: 'aktif', sumber_input: 'admin' }, ctx, r.log_id, alasan, 'pulihkan');
    CacheService.getScriptCache().remove(doneKey_(r.tanggal, r.sesi, r.nis));
    return { ok: true, log: upd };
  });
}
