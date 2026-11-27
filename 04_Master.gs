/** 04_Master.gs — data master (tanpa hapus permanen), pengaturan, jejak audit, pemeriksa konsistensi. */

var MASTER = {
  siswas: { pk: 'nis', fields: ['nis', 'nama', 'kelas_id', 'barcode_code'], prefix: null },
  gurus: { pk: 'guru_id', fields: ['nama', 'nip'], prefix: 'G' },
  kelas: { pk: 'kelas_id', fields: ['nama_kelas', 'tahun_ajaran', 'kapasitas', 'wali_guru_id'], prefix: 'K' },
  mata_pelajaran: { pk: 'mapel_id', fields: ['kode', 'nama'], prefix: 'M' },
  users: { pk: 'user_id', fields: ['username', 'role', 'guru_id', 'nama'], prefix: 'U' },
  jadwal: { pk: 'jadwal_id', fields: ['tahun_ajaran', 'hari', 'jam_ke', 'jam_mulai', 'jam_selesai', 'kelas_id', 'mapel_id', 'guru_id'], prefix: 'J' }
};
var ROLES = ['admin', 'piket', 'guru', 'kepsek'];
var TRANSISI = { aktif: ['nonaktif'], nonaktif: ['aktif', 'arsip'], arsip: ['nonaktif'] };

function masterDef_(name) {
  var d = MASTER[name];
  if (!d) fail_('VALIDATION', 'Master tidak dikenal.');
  return d;
}
function publicRow_(r) {
  var o = {};
  Object.keys(r).forEach(function (k) { if (k !== '_row' && k !== 'password_hash' && k !== 'salt') o[k] = r[k]; });
  return o;
}
function activeRows_(name) {
  return readAll_(name).rows.filter(function (r) { return r.status_data === 'aktif'; });
}

function masterList_(p) {
  masterDef_(p.sheet);
  var st = p.status_data || 'aktif', q = String(p.q || '').toLowerCase().trim();
  var rows = readAll_(p.sheet).rows.filter(function (r) {
    if (st !== 'semua' && r.status_data !== st) return false;
    if (!q) return true;
    return Object.keys(r).some(function (k) { return k !== 'password_hash' && k !== 'salt' && String(r[k]).toLowerCase().indexOf(q) >= 0; });
  });
  return { rows: rows.slice(0, 500).map(publicRow_), total: rows.length };
}

// ---------- validator per master ----------
function genBarcode_(all) {
  var prefix = String(settings_().awalan_barcode || 'SMK').toUpperCase().replace(/[^A-Z0-9]/g, '') || 'SMK';
  var used = {};
  all.forEach(function (r) { if (r.barcode_code) used[String(r.barcode_code).toUpperCase()] = 1; });
  readAll_('barcode_terblokir').rows.forEach(function (r) { used[String(r.barcode_code).toUpperCase()] = 1; });
  for (var i = 0; i < 50; i++) {
    var code = prefix + '-' + ('00000000' + Math.floor(Math.random() * 1e8)).slice(-8);
    if (!used[code]) return code;
  }
  fail_('SERVER_ERROR', 'Gagal membuat kode barcode unik.');
}
function vSiswa_(v, ex, all) {
  if (!/^[A-Za-z0-9]{3,20}$/.test(v.nis)) fail_('VALIDATION', 'NIS harus 3-20 huruf/angka.');
  if (!v.nama) fail_('VALIDATION', 'Nama wajib diisi.');
  var kel = kelasMap_()[v.kelas_id];
  if (!kel || kel.status_data !== 'aktif') fail_('VALIDATION', 'Kelas tidak valid atau tidak aktif.');
  if (!ex && all.some(function (r) { return String(r.nis) === v.nis; })) fail_('DUPLICATE', 'NIS sudah terdaftar.');
  if (!v.barcode_code) {
    v.barcode_code = ex ? String(ex.barcode_code) : genBarcode_(all);
  } else {
    v.barcode_code = v.barcode_code.toUpperCase();
    if (!/^[A-Z0-9-]{6,32}$/.test(v.barcode_code)) fail_('VALIDATION', 'Kode barcode: 6-32 karakter A-Z, 0-9, strip.');
    if (all.some(function (r) { return String(r.barcode_code).toUpperCase() === v.barcode_code && String(r.nis) !== v.nis; }))
      fail_('DUPLICATE', 'Kode barcode sudah dipakai siswa lain.');
    if ((!ex || String(ex.barcode_code) !== v.barcode_code) &&
      readAll_('barcode_terblokir').rows.some(function (r) { return String(r.barcode_code).toUpperCase() === v.barcode_code; }))
      fail_('DUPLICATE', 'Kode barcode ini pernah diblokir dan tidak dapat dipakai lagi.');
  }
}
function vGuru_(v, ex, all) {
  if (!v.nama) fail_('VALIDATION', 'Nama guru wajib diisi.');
  if (v.nip && all.some(function (r) { return String(r.nip) === v.nip && (!ex || r.guru_id !== ex.guru_id); })) fail_('DUPLICATE', 'NIP sudah terdaftar.');
}
function vKelas_(v, ex, all) {
  if (!v.nama_kelas || !v.tahun_ajaran) fail_('VALIDATION', 'Nama kelas dan tahun ajaran wajib diisi.');
  v.kapasitas = Number(v.kapasitas);
  if (!isFinite(v.kapasitas) || v.kapasitas < 1 || Math.floor(v.kapasitas) !== v.kapasitas) fail_('VALIDATION', 'Kapasitas harus bilangan bulat positif.');
  if (v.wali_guru_id) {
    var g = activeRows_('gurus').filter(function (r) { return r.guru_id === v.wali_guru_id; })[0];
    if (!g) fail_('VALIDATION', 'Wali kelas harus guru aktif.');
  }
  if (all.some(function (r) { return r.nama_kelas === v.nama_kelas && r.tahun_ajaran === v.tahun_ajaran && (!ex || r.kelas_id !== ex.kelas_id); }))
    fail_('DUPLICATE', 'Nama kelas sudah ada pada tahun ajaran ini.');
}
function vMapel_(v, ex, all) {
  if (!v.kode || !v.nama) fail_('VALIDATION', 'Kode dan nama mata pelajaran wajib diisi.');
  if (all.some(function (r) { return String(r.kode).toUpperCase() === v.kode.toUpperCase() && (!ex || r.mapel_id !== ex.mapel_id); }))
    fail_('DUPLICATE', 'Kode mata pelajaran sudah ada.');
}
function vUser_(v, ex, all, d) {
  v.username = String(v.username || '').toLowerCase();
  if (!/^[a-z0-9._-]{3,30}$/.test(v.username)) fail_('VALIDATION', 'Username 3-30 karakter (huruf, angka, titik, strip).');
  if (ROLES.indexOf(v.role) < 0) fail_('VALIDATION', 'Peran tidak valid.');
  if (!v.nama) fail_('VALIDATION', 'Nama wajib diisi.');
  if (all.some(function (r) { return String(r.username).toLowerCase() === v.username && (!ex || r.user_id !== ex.user_id); }))
    fail_('DUPLICATE', 'Username sudah dipakai.');
  if (v.role === 'guru' || v.role === 'piket') {
    if (!activeRows_('gurus').some(function (g) { return g.guru_id === v.guru_id; })) fail_('VALIDATION', 'Peran guru/piket wajib terhubung ke guru aktif.');
  } else { v.guru_id = ''; }
  var pw = String(d.password || '');
  if (!ex && pw.length < 8) fail_('VALIDATION', 'Kata sandi awal minimal 8 karakter.');
  if (pw && pw.length < 8) fail_('VALIDATION', 'Kata sandi minimal 8 karakter.');
  if (ex && ex.role === 'admin' && v.role !== 'admin' && !otherAdmin_(ex.user_id)) fail_('VALIDATION', 'Tidak boleh mengubah peran admin terakhir.');
}
function otherAdmin_(exceptId) {
  return activeRows_('users').some(function (u) { return u.role === 'admin' && u.user_id !== exceptId; });
}
function vJadwal_(v, ex, all) {
  if (!v.tahun_ajaran) fail_('VALIDATION', 'Tahun ajaran wajib diisi.');
  if (HARI.indexOf(v.hari) < 0) fail_('VALIDATION', 'Hari tidak valid.');
  v.jam_ke = Number(v.jam_ke);
  if (!isFinite(v.jam_ke) || v.jam_ke < 1 || Math.floor(v.jam_ke) !== v.jam_ke) fail_('VALIDATION', 'Jam ke- harus bilangan bulat >= 1.');
  var a = timeSec_(v.jam_mulai), b = timeSec_(v.jam_selesai);
  if (a == null || b == null) fail_('VALIDATION', 'Jam mulai/selesai harus HH:MM.');
  if (b <= a) fail_('VALIDATION', 'Jam selesai harus setelah jam mulai.');
  v.jam_mulai = normTime_(v.jam_mulai).slice(0, 5); v.jam_selesai = normTime_(v.jam_selesai).slice(0, 5);
  var kel = kelasMap_()[v.kelas_id];
  if (!kel || kel.status_data !== 'aktif') fail_('VALIDATION', 'Kelas tidak valid atau tidak aktif.');
  if (!activeRows_('mata_pelajaran').some(function (r) { return r.mapel_id === v.mapel_id; })) fail_('VALIDATION', 'Mata pelajaran tidak valid atau tidak aktif.');
  if (!activeRows_('gurus').some(function (r) { return r.guru_id === v.guru_id; })) fail_('VALIDATION', 'Guru tidak valid atau tidak aktif.');
  all.forEach(function (r) {
    if (r.status_data !== 'aktif' || (ex && r.jadwal_id === ex.jadwal_id)) return;
    if (r.tahun_ajaran !== v.tahun_ajaran || r.hari !== v.hari) return;
    var ra = timeSec_(r.jam_mulai), rb = timeSec_(r.jam_selesai);
    if (a < rb && b > ra) {
      if (r.kelas_id === v.kelas_id) fail_('BENTROK', 'Bentrok: kelas ini sudah punya jadwal pada jam tersebut (' + r.jadwal_id + ').');
      if (r.guru_id === v.guru_id) fail_('BENTROK', 'Bentrok: guru ini sudah mengajar pada jam tersebut (' + r.jadwal_id + ').');
    }
  });
}
var VALIDATORS = { siswas: vSiswa_, gurus: vGuru_, kelas: vKelas_, mata_pelajaran: vMapel_, users: vUser_, jadwal: vJadwal_ };
var NUMERIC_FIELDS = { kapasitas: 1, jam_ke: 1 };

function masterSave_(p, ctx) {
  var def = masterDef_(p.sheet), d = p.data || {}, mode = p.mode === 'update' ? 'update' : 'create';
  var v = {};
  def.fields.forEach(function (f) { v[f] = NUMERIC_FIELDS[f] ? d[f] : cleanText_(d[f], 300); });
  var id = String(mode === 'update' ? (d[def.pk] || '') : (def.prefix ? '' : v[def.pk] || '')).trim();
  return withLock_(function () {
    MEMO_.kelas = null;
    var all = readAll_(p.sheet).rows;
    var ex = null;
    if (mode === 'update') {
      ex = all.filter(function (r) { return String(r[def.pk]) === id; })[0];
      if (!ex) fail_('NOT_FOUND', 'Data tidak ditemukan.');
      if (Number(ex.versi) !== Number(d.versi)) fail_('CONFLICT', 'Data sudah diubah pengguna lain. Muat ulang.');
      if (ex.status_data === 'arsip') fail_('VALIDATION', 'Data diarsipkan. Pulihkan dahulu sebelum mengubah.');
      v[def.pk] = id;
    }
    VALIDATORS[p.sheet](v, ex, all, d);

    var pw = String(d.password || ''), extra = {};
    if (p.sheet === 'users' && pw) { extra.salt = Utilities.getUuid(); extra.password_hash = hashPw_(pw, extra.salt); }
    var alasan = cleanText_(p.alasan, 300);

    var out;
    if (!ex) {
      var obj = {};
      Object.keys(v).forEach(function (k) { obj[k] = v[k]; });
      Object.keys(extra).forEach(function (k) { obj[k] = extra[k]; });
      if (def.prefix) obj[def.pk] = def.prefix + '-' + uid8_();
      obj.status_data = 'aktif';
      createRow_(p.sheet, obj, ctx, obj[def.pk], alasan);
      out = obj;
    } else {
      var patch = {};
      def.fields.forEach(function (f) { if (f !== def.pk) patch[f] = v[f]; });
      Object.keys(extra).forEach(function (k) { patch[k] = extra[k]; });
      out = changeRow_(p.sheet, ex, patch, ctx, id, alasan, 'ubah');
      if (p.sheet === 'siswas' && String(ex.barcode_code) && String(ex.barcode_code) !== v.barcode_code) {
        appendObj_('barcode_terblokir', { barcode_code: String(ex.barcode_code).toUpperCase(), nis: id, waktu: ts_(), alasan: 'diganti' });
      }
      if (p.sheet === 'users') CacheService.getScriptCache().remove('ustat:' + id);
    }
    if (p.sheet === 'siswas') clearSiswaCache_();
    MEMO_.kelas = null;
    return { ok: true, row: publicRow_(out) };
  });
}

function masterSetStatus_(p, ctx) {
  var def = masterDef_(p.sheet), target = String(p.status || '');
  var alasan = cleanText_(p.alasan, 300);
  if (alasan.length < 3) fail_('VALIDATION', 'Alasan wajib diisi.');
  return withLock_(function () {
    MEMO_.kelas = null;
    var id = String(p.id || '');
    var r = readAll_(p.sheet).rows.filter(function (x) { return String(x[def.pk]) === id; })[0];
    if (!r) fail_('NOT_FOUND', 'Data tidak ditemukan.');
    if ((TRANSISI[r.status_data] || []).indexOf(target) < 0)
      fail_('VALIDATION', 'Perubahan status ' + r.status_data + ' ke ' + target + ' tidak diizinkan.');
    if (target !== 'aktif') {
      var jad = activeRows_('jadwal');
      var block = [];
      if (p.sheet === 'gurus') block = jad.filter(function (j) { return j.guru_id === id; }).map(function (j) { return 'jadwal ' + j.jadwal_id; });
      if (p.sheet === 'mata_pelajaran') block = jad.filter(function (j) { return j.mapel_id === id; }).map(function (j) { return 'jadwal ' + j.jadwal_id; });
      if (p.sheet === 'kelas') {
        block = jad.filter(function (j) { return j.kelas_id === id; }).map(function (j) { return 'jadwal ' + j.jadwal_id; })
          .concat(activeRows_('siswas').filter(function (s) { return s.kelas_id === id; }).map(function (s) { return 'siswa ' + s.nis; }));
      }
      if (p.sheet === 'users') {
        if (id === ctx.user.user_id) fail_('VALIDATION', 'Anda tidak dapat menonaktifkan akun sendiri.');
        if (r.role === 'admin' && !otherAdmin_(id)) fail_('VALIDATION', 'Tidak boleh menonaktifkan admin aktif terakhir.');
      }
      if (block.length) fail_('MASIH_DIPAKAI', 'Masih dipakai oleh ' + block.length + ' data aktif. Pindahkan dahulu.', { penghalang: block.slice(0, 20) });
    } else {
      if (p.sheet === 'siswas') {
        var kel = kelasMap_()[r.kelas_id];
        if (!kel || kel.status_data !== 'aktif') fail_('VALIDATION', 'Kelas siswa tidak aktif. Pindahkan siswa ke kelas aktif dahulu.');
      }
      if (p.sheet === 'jadwal') {
        var tmp = { tahun_ajaran: r.tahun_ajaran, hari: r.hari, jam_ke: r.jam_ke, jam_mulai: r.jam_mulai, jam_selesai: r.jam_selesai, kelas_id: r.kelas_id, mapel_id: r.mapel_id, guru_id: r.guru_id };
        vJadwal_(tmp, r, readAll_('jadwal').rows);
      }
    }
    var upd = changeRow_(p.sheet, r, { status_data: target }, ctx, id, alasan, target === 'aktif' ? 'pulihkan' : target === 'arsip' ? 'arsip' : 'nonaktif');
    if (p.sheet === 'siswas') clearSiswaCache_();
    if (p.sheet === 'users') CacheService.getScriptCache().remove('ustat:' + id);
    MEMO_.kelas = null;
    return { ok: true, row: publicRow_(upd) };
  });
}

// ---------- pengaturan ----------
function settingsGet_() {
  return { rows: readAll_('pengaturan').rows.map(function (r) { return { key: r.key, value: String(r.value), tipe: r.tipe, deskripsi: r.deskripsi }; }) };
}
function settingsSet_(p, ctx) {
  var key = String(p.key || ''), val = String(p.value == null ? '' : p.value).trim();
  var alasan = cleanText_(p.alasan, 300);
  return withLock_(function () {
    var r = readAll_('pengaturan').rows.filter(function (x) { return x.key === key; })[0];
    if (!r) fail_('NOT_FOUND', 'Pengaturan tidak dikenal.');
    var range = { toleransi_menit: [0, 180], jeda_antiscan_detik: [0, 120], batas_koreksi_piket_hari: [0, 30], batas_edit_agenda_hari: [0, 60], ambang_kehadiran: [0, 100] }[key];
    if (r.tipe === 'number') {
      var n = Number(val);
      if (val === '' || !isFinite(n)) fail_('VALIDATION', 'Harus berupa angka.');
      if (range && (n < range[0] || n > range[1])) fail_('VALIDATION', 'Nilai harus antara ' + range[0] + ' dan ' + range[1] + '.');
    } else if (r.tipe === 'bool') {
      val = val.toUpperCase();
      if (val !== 'TRUE' && val !== 'FALSE') fail_('VALIDATION', 'Harus TRUE atau FALSE.');
    } else if (r.tipe === 'time') {
      if (timeSec_(val) == null) fail_('VALIDATION', 'Format jam harus HH:MM.');
      val = normTime_(val).slice(0, 5);
    } else {
      val = cleanText_(val, 500);
    }
    if (key === 'mode_absen' && val !== 'harian' && val !== 'per_sesi') fail_('VALIDATION', 'Mode harus harian atau per_sesi.');
    if (key === 'timezone') { try { Utilities.formatDate(new Date(), val, 'yyyy'); } catch (e) { fail_('VALIDATION', 'Zona waktu tidak valid.'); } }
    if (key === 'sesi_list' && val && !val.split(';').every(function (s) { var q = s.split('|'); return q.length === 3 && timeSec_(q[1]) != null && timeSec_(q[2]) != null; }))
      fail_('VALIDATION', 'Format sesi: Nama|HH:MM|HH:MM;Nama2|HH:MM|HH:MM');
    changeRow_('pengaturan', r, { value: val }, { user: ctx.user, device: ctx.device }, key, alasan, 'ubah_pengaturan');
    clearSettingsCache_();
    return { ok: true, key: key, value: val };
  });
}
function changePassword_(p, ctx) {
  var pw = String(p.password_baru || '');
  if (pw.length < 8) fail_('VALIDATION', 'Kata sandi baru minimal 8 karakter.');
  return withLock_(function () {
    var r = readAll_('users').rows.filter(function (x) { return x.user_id === ctx.user.user_id; })[0];
    if (!r || !eq_(hashPw_(String(p.password_lama || ''), r.salt), r.password_hash)) fail_('LOGIN_FAILED', 'Kata sandi lama salah.');
    var salt = Utilities.getUuid();
    changeRow_('users', r, { salt: salt, password_hash: hashPw_(pw, salt) }, ctx, r.user_id, 'ganti sandi', 'ganti_sandi');
    return { ok: true };
  });
}

// ---------- jejak audit ----------
function auditList_(p) {
  var q = String(p.q || '').toLowerCase().trim();
  var rows = readAll_('audit_logs').rows.filter(function (a) {
    if (p.sheet && a.sheet !== p.sheet) return false;
    if (p.kunci_baris && String(a.kunci_baris) !== String(p.kunci_baris)) return false;
    if (p.user_id && a.user_id !== p.user_id) return false;
    if (p.dari && String(a.waktu).slice(0, 10) < p.dari) return false;
    if (p.sampai && String(a.waktu).slice(0, 10) > p.sampai) return false;
    if (q && JSON.stringify(a).toLowerCase().indexOf(q) < 0) return false;
    return true;
  }).reverse();
  var page = Math.max(1, Number(p.page) || 1), per = 100;
  return { rows: rows.slice((page - 1) * per, page * per).map(publicRow_), total: rows.length, page: page, per_page: per };
}

// ---------- pemeriksa konsistensi (hanya melapor) ----------
function consistencyCheck_() {
  var found = [];
  var add = function (jenis, detail) { if (found.length < 300) found.push({ jenis: jenis, detail: detail }); };
  var siswa = readAll_('siswas').rows, kelas = kelasMap_();
  var sSet = {};
  siswa.forEach(function (s) { sSet[String(s.nis)] = s; });
  var codeCount = {};
  siswa.forEach(function (s) {
    var k = kelas[s.kelas_id];
    if (s.status_data === 'aktif' && (!k || k.status_data !== 'aktif')) add('siswa_kelas_tidak_aktif', 'NIS ' + s.nis + ' kelas ' + s.kelas_id);
    var c = String(s.barcode_code || '').toUpperCase();
    if (c) codeCount[c] = (codeCount[c] || 0) + 1;
  });
  Object.keys(codeCount).forEach(function (c) { if (codeCount[c] > 1) add('barcode_ganda', c); });
  var seen = {};
  readAll_('absensi_logs').rows.forEach(function (l) {
    if (!sSet[String(l.nis)]) add('log_yatim', l.log_id + ' nis ' + l.nis);
    if (l.status_data !== 'aktif') return;
    var key = l.tanggal + '|' + l.sesi + '|' + l.nis;
    if (seen[key]) add('log_duplikat', l.log_id + ' dan ' + seen[key]); else seen[key] = l.log_id;
    var wajibWaktu = l.status === 'Hadir' || l.status === 'Terlambat';
    if (wajibWaktu && !l.waktu) add('log_tanpa_waktu', l.log_id);
    if (!wajibWaktu && l.waktu) add('log_waktu_tidak_semestinya', l.log_id);
  });
  Object.keys(kelas).forEach(function (id) {
    var k = kelas[id];
    if (k.status_data === 'aktif' && !k.wali_guru_id) add('kelas_tanpa_wali', id + ' ' + k.nama_kelas);
  });
  var jad = activeRows_('jadwal');
  for (var i = 0; i < jad.length; i++) for (var j = i + 1; j < jad.length; j++) {
    var a = jad[i], b = jad[j];
    if (a.tahun_ajaran !== b.tahun_ajaran || a.hari !== b.hari) continue;
    if (timeSec_(a.jam_mulai) < timeSec_(b.jam_selesai) && timeSec_(a.jam_selesai) > timeSec_(b.jam_mulai) && (a.kelas_id === b.kelas_id || a.guru_id === b.guru_id))
      add('jadwal_bentrok', a.jadwal_id + ' vs ' + b.jadwal_id);
  }
  return { jumlah: found.length, temuan: found, diperiksa_pada: ts_() };
}
