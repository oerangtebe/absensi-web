/** 05_Agenda_Laporan.gs — jadwal & agenda Guru Mapel, pantau Admin, laporan bulanan, dashboard eksekutif. */

// =====================================================================
// JADWAL & AGENDA
// =====================================================================
function jadwalFor_(id) {
  var j = readAll_('jadwal').rows.filter(function (r) { return r.jadwal_id === String(id) && r.status_data === 'aktif'; })[0];
  if (!j) fail_('NOT_FOUND', 'Jadwal tidak ditemukan.');
  return j;
}
function assertGuruJadwal_(ctx, j) {
  if (ctx.user.role === 'guru' && j.guru_id !== ctx.user.guru_id) fail_('FORBIDDEN', 'Jadwal ini bukan milik Anda.');
}
function checkTanggalJadwal_(j, tanggal) {
  ymd_(tanggal);
  if (hariOf_(tanggal) !== j.hari) fail_('VALIDATION', 'Tanggal tidak sesuai hari jadwal (' + j.hari + ').');
  if (diffDays_(tanggal, nowParts_().tanggal) < 0) fail_('VALIDATION', 'Tanggal tidak boleh di masa depan.');
}
function agendaLocked_(ag) {
  var S = settings_();
  if (ag.dibuka_sampai) {
    try {
      var d = Utilities.parseDate(String(ag.dibuka_sampai), S.timezone, 'yyyy-MM-dd HH:mm:ss');
      if (new Date() <= d) return false;
    } catch (e) { /* abaikan */ }
  }
  return diffDays_(ag.tanggal, nowParts_().tanggal) > S.batas_edit_agenda_hari;
}
function agendaIndex_() {
  var idx = {};
  readAll_('agenda_pembelajaran').rows.forEach(function (a) { if (a.status_data === 'aktif') idx[a.kunci_unik] = a; });
  return idx;
}
function classAttendance_(kelas_id, tanggal) {
  var siswa = readAll_('siswas').rows.filter(function (s) { return s.kelas_id === kelas_id && s.status_data === 'aktif'; });
  var logs = logsOnDate_(tanggal).filter(function (l) { return l.kelas_id === kelas_id; });
  var byNis = {};
  logs.forEach(function (l) { if (!byNis[l.nis]) byNis[l.nis] = l; });
  var counts = { Hadir: 0, Terlambat: 0, Izin: 0, Sakit: 0, Alpha: 0 };
  Object.keys(byNis).forEach(function (n) { if (counts[byNis[n].status] != null) counts[byNis[n].status]++; });
  return { siswa: siswa, byNis: byNis, counts: counts, aktif: siswa.length };
}
function agendaView_(a) {
  var o = {};
  Object.keys(a).forEach(function (k) { if (k !== '_row') o[k] = a[k]; });
  o.terkunci = agendaLocked_(a);
  return o;
}
function statusAgenda_(j, tanggal, ag, now) {
  if (ag) return agendaLocked_(ag) ? 'terkunci' : 'terisi';
  if (tanggal === now.tanggal) {
    if (now.waktu < normTime_(j.jam_mulai)) return 'belum_waktunya';
    return 'belum_diisi';
  }
  return agendaLocked_({ tanggal: tanggal }) ? 'terkunci' : 'belum_diisi';
}

function guruJadwal_(p, ctx) {
  var gid = ctx.user.role === 'guru' ? ctx.user.guru_id : String(p.guru_id || '');
  var mapel = {};
  readAll_('mata_pelajaran').rows.forEach(function (m) { mapel[m.mapel_id] = m.nama; });
  var rows = activeRows_('jadwal').filter(function (j) { return j.guru_id === gid; })
    .sort(function (a, b) { return HARI.indexOf(a.hari) - HARI.indexOf(b.hari) || a.jam_ke - b.jam_ke; })
    .map(function (j) {
      return { jadwal_id: j.jadwal_id, hari: j.hari, jam_ke: j.jam_ke, jam_mulai: String(j.jam_mulai).slice(0, 5), jam_selesai: String(j.jam_selesai).slice(0, 5),
        kelas_id: j.kelas_id, kelas: kelasName_(j.kelas_id), mapel_id: j.mapel_id, mapel: mapel[j.mapel_id] || j.mapel_id };
    });
  return { rows: rows };
}

function guruDashboard_(p, ctx) {
  var now = nowParts_(), S = settings_(), idx = agendaIndex_();
  var gid = ctx.user.role === 'guru' ? ctx.user.guru_id : String(p.guru_id || '');
  var jad = guruJadwal_({ guru_id: gid }, ctx).rows;
  var hariIni = jad.filter(function (j) { return j.hari === now.hari; }).map(function (j) {
    var ag = idx[now.tanggal + '|' + j.jadwal_id];
    j.tanggal = now.tanggal; j.status_agenda = statusAgenda_(j, now.tanggal, ag, now); j.agenda_id = ag ? ag.agenda_id : null;
    return j;
  });
  var tertunda = [];
  for (var d = 1; d <= S.batas_edit_agenda_hari; d++) {
    var t = addDays_(now.tanggal, -d);
    if (isLibur_(t)) continue;
    var h = hariOf_(t);
    jad.filter(function (j) { return j.hari === h; }).forEach(function (j) {
      if (!idx[t + '|' + j.jadwal_id]) tertunda.push({ tanggal: t, jadwal_id: j.jadwal_id, jam_ke: j.jam_ke, kelas: j.kelas, mapel: j.mapel });
    });
  }
  var terisi = hariIni.filter(function (j) { return j.status_agenda === 'terisi' || j.status_agenda === 'terkunci'; }).length;
  return { tanggal: now.tanggal, hari: now.hari, jadwal_hari_ini: hariIni, terisi: terisi, total: hariIni.length, tertunda: tertunda };
}

function guruKelasLog_(p, ctx) {
  var j = jadwalFor_(p.jadwal_id); assertGuruJadwal_(ctx, j);
  var tanggal = String(p.tanggal || nowParts_().tanggal);
  checkTanggalJadwal_(j, tanggal);
  var att = classAttendance_(j.kelas_id, tanggal);
  var seen = {}, rows = [];
  att.siswa.forEach(function (s) {
    var l = att.byNis[String(s.nis)];
    seen[String(s.nis)] = 1;
    rows.push({ nis: String(s.nis), nama: s.nama, status: l ? l.status : 'Belum tercatat', waktu: l ? String(l.waktu).slice(0, 5) : '', keterangan: l ? l.keterangan : '' });
  });
  var sMap = {};
  readAll_('siswas').rows.forEach(function (s) { sMap[String(s.nis)] = s; });
  Object.keys(att.byNis).forEach(function (nis) { // siswa yang sudah pindah/arsip tetapi punya log pada tanggal itu
    if (seen[nis]) return;
    var l = att.byNis[nis];
    rows.push({ nis: nis, nama: sMap[nis] ? sMap[nis].nama : nis, status: l.status, waktu: String(l.waktu).slice(0, 5), keterangan: l.keterangan });
  });
  rows.sort(function (a, b) { return a.nama < b.nama ? -1 : 1; });
  var ag = agendaIndex_()[tanggal + '|' + j.jadwal_id];
  return { jadwal_id: j.jadwal_id, tanggal: tanggal, kelas: kelasName_(j.kelas_id), jumlah_siswa: att.aktif, ringkasan: att.counts,
    rows: rows, agenda_mode: ag ? 'edit' : 'create', agenda_id: ag ? ag.agenda_id : null };
}

function agendaResolve_(p, ctx) {
  var j = jadwalFor_(p.jadwal_id); assertGuruJadwal_(ctx, j);
  var tanggal = String(p.tanggal || ''); checkTanggalJadwal_(j, tanggal);
  var att = classAttendance_(j.kelas_id, tanggal), kel = kelasMap_()[j.kelas_id];
  var ag = agendaIndex_()[tanggal + '|' + j.jadwal_id];
  var kunci = ag ? agendaLocked_(ag) : agendaLocked_({ tanggal: tanggal });
  return {
    mode: ag ? 'edit' : 'create',
    agenda: ag ? agendaView_(ag) : null,
    terkunci: kunci && ctx.user.role !== 'admin',
    jadwal: { jadwal_id: j.jadwal_id, tanggal: tanggal, kelas_id: j.kelas_id, kelas: kelasName_(j.kelas_id), mapel_id: j.mapel_id, jam_ke: j.jam_ke,
      jam_mulai: String(j.jam_mulai).slice(0, 5), jam_selesai: String(j.jam_selesai).slice(0, 5) },
    nilai_awal: { jml_hadir: att.counts.Hadir, jml_terlambat: att.counts.Terlambat, jml_izin: att.counts.Izin, jml_sakit: att.counts.Sakit,
      jml_alpha: att.counts.Alpha },
    jumlah_siswa: att.aktif, kapasitas: Math.max(att.aktif, Number(kel && kel.kapasitas) || 0)
  };
}

function agendaSave_(p, ctx) {
  var j = jadwalFor_(p.jadwal_id); assertGuruJadwal_(ctx, j);
  var tanggal = String(p.tanggal || ''); checkTanggalJadwal_(j, tanggal);
  var v = { topik: cleanText_(p.topik, 200), uraian: cleanText_(p.uraian_kegiatan, 2000),
    kendala: cleanText_(p.catatan_kendala, 1000), catatan: cleanText_(p.catatan_kehadiran, 1000) };
  if (v.topik.length < 3) fail_('VALIDATION', 'Topik/materi pokok wajib diisi (minimal 3 karakter).');
  if (v.uraian.length < 10) fail_('VALIDATION', 'Uraian kegiatan wajib diisi (minimal 10 karakter).');
  var cnt = {}, total = 0;
  ['hadir', 'terlambat', 'izin', 'sakit', 'alpha'].forEach(function (k) {
    var n = Number(p['jml_' + k]);
    if (!isFinite(n) || n < 0 || Math.floor(n) !== n) fail_('VALIDATION', 'Jumlah ' + k + ' harus bilangan bulat >= 0.');
    cnt[k] = n; total += n;
  });
  return withLock_(function () {
    MEMO_.kelas = null;
    var att = classAttendance_(j.kelas_id, tanggal), kel = kelasMap_()[j.kelas_id];
    var cap = Math.max(att.aktif, Number(kel && kel.kapasitas) || 0);
    if (total > cap) fail_('KAPASITAS', 'Jumlah kehadiran (' + total + ') melebihi kapasitas kelas (' + cap + ').');
    var beda = cnt.hadir !== att.counts.Hadir || cnt.terlambat !== att.counts.Terlambat || cnt.izin !== att.counts.Izin ||
      cnt.sakit !== att.counts.Sakit || cnt.alpha !== att.counts.Alpha;
    var warnings = [];
    if (total < att.aktif) warnings.push('Jumlah kehadiran (' + total + ') kurang dari siswa aktif (' + att.aktif + ').');
    if ((total < att.aktif || beda) && !v.catatan)
      fail_('CATATAN_REQUIRED', 'Isi catatan kehadiran siswa: angka berbeda dari log absensi atau belum mencakup seluruh siswa.');

    var key = tanggal + '|' + j.jadwal_id;
    var existing = readAll_('agenda_pembelajaran').rows.filter(function (r) { return r.kunci_unik === key && r.status_data === 'aktif'; })[0];
    if (p.agenda_id) {
      if (!existing || existing.agenda_id !== p.agenda_id) fail_('NOT_FOUND', 'Agenda tidak ditemukan.');
      if (Number(existing.versi) !== Number(p.versi)) fail_('CONFLICT', 'Agenda sudah diubah. Muat ulang lalu coba lagi.');
    } else if (existing) {
      fail_('AGENDA_EXISTS', 'Agenda untuk jadwal dan tanggal ini sudah ada. Membuka mode edit.', { agenda_id: existing.agenda_id });
    }
    if (ctx.user.role !== 'admin' && agendaLocked_(existing || { tanggal: tanggal }))
      fail_('LOCKED', 'Batas waktu pengisian/edit agenda telah lewat. Ajukan pembukaan kunci ke Admin.');

    var fields = { topik: v.topik, uraian_kegiatan: v.uraian, catatan_kendala: v.kendala, catatan_kehadiran: v.catatan,
      jml_hadir: cnt.hadir, jml_terlambat: cnt.terlambat, jml_izin: cnt.izin, jml_sakit: cnt.sakit, jml_alpha: cnt.alpha };
    var out;
    if (!existing) {
      var obj = { agenda_id: 'A-' + uid8_(), kunci_unik: key, tanggal: tanggal, jadwal_id: j.jadwal_id, kelas_id: j.kelas_id,
        mapel_id: j.mapel_id, guru_id: j.guru_id, jam_ke: j.jam_ke, status_data: 'aktif', dibuka_sampai: '' };
      Object.keys(fields).forEach(function (k) { obj[k] = fields[k]; });
      createRow_('agenda_pembelajaran', obj, ctx, obj.agenda_id, '');
      out = obj;
    } else {
      out = changeRow_('agenda_pembelajaran', existing, fields, ctx, existing.agenda_id, cleanText_(p.alasan, 300), 'ubah');
    }
    return { ok: true, agenda: agendaView_(out), warnings: warnings };
  });
}

function agendaHistory_(p, ctx) {
  var gid = ctx.user.role === 'guru' ? ctx.user.guru_id : String(p.guru_id || '');
  var mapel = {};
  readAll_('mata_pelajaran').rows.forEach(function (m) { mapel[m.mapel_id] = m.nama; });
  var bulan = String(p.bulan || '');
  var rows = readAll_('agenda_pembelajaran').rows.filter(function (a) {
    return a.status_data === 'aktif' && a.guru_id === gid && (!bulan || String(a.tanggal).slice(0, 7) === bulan) &&
      (!p.kelas_id || a.kelas_id === p.kelas_id) && (!p.mapel_id || a.mapel_id === p.mapel_id);
  }).sort(function (a, b) { return a.tanggal < b.tanggal ? 1 : -1; }).slice(0, 400).map(function (a) {
    return { agenda_id: a.agenda_id, tanggal: a.tanggal, jam_ke: a.jam_ke, jadwal_id: a.jadwal_id, kelas: kelasName_(a.kelas_id),
      mapel: mapel[a.mapel_id] || a.mapel_id, topik: a.topik, ada_kendala: !!a.catatan_kendala, terkunci: agendaLocked_(a) };
  });
  return { rows: rows };
}

// ---------- Admin / Kepsek: pantau agenda ----------
function agendaAdminList_(p) {
  var dari = p.dari, sampai = p.sampai || p.dari;
  if (!dari) { var n = nowParts_().tanggal; dari = n.slice(0, 8) + '01'; sampai = n; }
  ymd_(dari); ymd_(sampai);
  if (diffDays_(dari, sampai) > 93) fail_('VALIDATION', 'Rentang maksimal 93 hari.');
  var mapel = {}, guru = {};
  readAll_('mata_pelajaran').rows.forEach(function (m) { mapel[m.mapel_id] = m.nama; });
  readAll_('gurus').rows.forEach(function (g) { guru[g.guru_id] = g.nama; });
  var sd = p.status_data || 'aktif';
  var rows = readAll_('agenda_pembelajaran').rows.filter(function (a) {
    return (sd === 'semua' || a.status_data === sd) && a.tanggal >= dari && a.tanggal <= sampai &&
      (!p.guru_id || a.guru_id === p.guru_id) && (!p.kelas_id || a.kelas_id === p.kelas_id) && (!p.mapel_id || a.mapel_id === p.mapel_id);
  }).sort(function (a, b) { return a.tanggal < b.tanggal ? 1 : -1; }).slice(0, 500).map(function (a) {
    return { agenda_id: a.agenda_id, tanggal: a.tanggal, jam_ke: a.jam_ke, guru: guru[a.guru_id] || a.guru_id, kelas: kelasName_(a.kelas_id),
      mapel: mapel[a.mapel_id] || a.mapel_id, topik: a.topik, catatan_kendala: a.catatan_kendala, status_data: a.status_data,
      terkunci: agendaLocked_(a), versi: a.versi };
  });
  return { rows: rows };
}

function agendaMissing_(p) {
  var now = nowParts_();
  var sampai = p.sampai || addDays_(now.tanggal, -1), dari = p.dari || addDays_(sampai, -6);
  ymd_(dari); ymd_(sampai);
  if (diffDays_(dari, sampai) > 31) fail_('VALIDATION', 'Rentang maksimal 31 hari.');
  if (diffDays_(sampai, now.tanggal) < 0) sampai = now.tanggal;
  var idx = agendaIndex_(), guru = {}, mapel = {}, out = [];
  readAll_('gurus').rows.forEach(function (g) { guru[g.guru_id] = g.nama; });
  readAll_('mata_pelajaran').rows.forEach(function (m) { mapel[m.mapel_id] = m.nama; });
  var jad = activeRows_('jadwal');
  for (var t = dari; diffDays_(t, sampai) >= 0; t = addDays_(t, 1)) {
    if (isLibur_(t)) continue;
    var h = hariOf_(t);
    jad.forEach(function (j) {
      if (j.hari !== h || (p.guru_id && j.guru_id !== p.guru_id)) return;
      if (!idx[t + '|' + j.jadwal_id]) out.push({ tanggal: t, jadwal_id: j.jadwal_id, jam_ke: j.jam_ke, guru: guru[j.guru_id] || j.guru_id,
        kelas: kelasName_(j.kelas_id), mapel: mapel[j.mapel_id] || j.mapel_id });
    });
  }
  out.sort(function (a, b) { return a.tanggal < b.tanggal ? -1 : 1; });
  return { rows: out.slice(0, 1000), total: out.length };
}

function agendaUnlock_(p, ctx) {
  var alasan = cleanText_(p.alasan, 300);
  if (alasan.length < 5) fail_('VALIDATION', 'Alasan pembukaan kunci wajib (minimal 5 karakter).');
  var jam = Number(p.jam || 24);
  if (!isFinite(jam) || jam < 1 || jam > 168) fail_('VALIDATION', 'Durasi 1-168 jam.');
  return withLock_(function () {
    var a = readAll_('agenda_pembelajaran').rows.filter(function (x) { return x.agenda_id === p.agenda_id; })[0];
    if (!a) fail_('NOT_FOUND', 'Agenda tidak ditemukan.');
    var until = Utilities.formatDate(new Date(new Date().getTime() + jam * 3600000), settings_().timezone, 'yyyy-MM-dd HH:mm:ss');
    changeRow_('agenda_pembelajaran', a, { dibuka_sampai: until }, ctx, a.agenda_id, alasan, 'buka_kunci');
    return { ok: true, dibuka_sampai: until };
  });
}
function agendaCancel_(p, ctx) {
  var alasan = cleanText_(p.alasan, 300);
  if (alasan.length < 5) fail_('VALIDATION', 'Alasan pembatalan wajib (minimal 5 karakter).');
  return withLock_(function () {
    var a = readAll_('agenda_pembelajaran').rows.filter(function (x) { return x.agenda_id === p.agenda_id; })[0];
    if (!a) fail_('NOT_FOUND', 'Agenda tidak ditemukan.');
    if (a.status_data !== 'aktif') fail_('VALIDATION', 'Agenda sudah dibatalkan.');
    changeRow_('agenda_pembelajaran', a, { status_data: 'dibatalkan' }, ctx, a.agenda_id, alasan, 'batal');
    return { ok: true };
  });
}

// =====================================================================
// LAPORAN
// =====================================================================
function monthRange_(dari, sampai) {
  var re = /^\d{4}-(0[1-9]|1[0-2])$/;
  if (!re.test(String(dari)) || !re.test(String(sampai))) fail_('VALIDATION', 'Format bulan harus YYYY-MM.');
  if (dari > sampai) fail_('VALIDATION', 'Bulan mulai tidak boleh setelah bulan akhir.');
  var a = dari.split('-').map(Number), b = sampai.split('-').map(Number);
  if ((b[0] - a[0]) * 12 + (b[1] - a[1]) + 1 > 12) fail_('VALIDATION', 'Rentang maksimal 12 bulan.');
  if (sampai > nowParts_().tanggal.slice(0, 7)) fail_('VALIDATION', 'Bulan akhir tidak boleh melewati bulan berjalan.');
  var last = new Date(Date.UTC(b[0], b[1], 0)).getUTCDate();
  return { start: dari + '-01', end: sampai + '-' + (last < 10 ? '0' : '') + last };
}
function reportMeta_() {
  var S = settings_();
  return { nama_sekolah: S.nama_sekolah, alamat_sekolah: S.alamat_sekolah, nama_kepsek: S.nama_kepsek, nip_kepsek: S.nip_kepsek };
}

function laporanAbsensi_(p) {
  var S = settings_(), R = monthRange_(String(p.dari || ''), String(p.sampai || ''));
  var kmap = kelasMap_();
  if (p.kelas_id && !kmap[p.kelas_id]) fail_('VALIDATION', 'Kelas tidak dikenal.');
  var libur = liburSet_();
  var cacheKey = 'lapabs:' + R.start + ':' + R.end + ':' + (p.kelas_id || '*');
  var cache = CacheService.getScriptCache(), hit = cache.get(cacheKey);
  if (hit) return JSON.parse(hit);

  var logs = readAll_('absensi_logs').rows.filter(function (l) {
    return l.status_data === 'aktif' && l.tanggal >= R.start && l.tanggal <= R.end && !libur[l.tanggal] && (!p.kelas_id || l.kelas_id === p.kelas_id);
  });
  var sMap = {}, siswa = readAll_('siswas').rows;
  siswa.forEach(function (s) { sMap[String(s.nis)] = s; });

  var groups = {};
  var ensure = function (kid) { return groups[kid] || (groups[kid] = { dates: {}, perNis: {} }); };
  Object.keys(kmap).forEach(function (id) {
    if (kmap[id].status_data === 'aktif' && (!p.kelas_id || id === p.kelas_id)) ensure(id);
  });
  logs.forEach(function (l) {
    var g = ensure(l.kelas_id);
    g.dates[l.tanggal] = 1;
    var s = g.perNis[l.nis] || (g.perNis[l.nis] = { Hadir: 0, Terlambat: 0, Izin: 0, Sakit: 0, Alpha: 0, dates: {} });
    if (!s.dates[l.tanggal]) { s.dates[l.tanggal] = 1; if (s[l.status] != null) s[l.status]++; }
  });
  siswa.forEach(function (s) {
    if (s.status_data === 'aktif' && groups[s.kelas_id] && !groups[s.kelas_id].perNis[String(s.nis)])
      groups[s.kelas_id].perNis[String(s.nis)] = { Hadir: 0, Terlambat: 0, Izin: 0, Sakit: 0, Alpha: 0, dates: {} };
  });

  var tot = { jumlah_siswa: 0, Hadir: 0, Terlambat: 0, Izin: 0, Sakit: 0, Alpha: 0, slot: 0, hadir_efektif: 0 };
  var kelasOut = Object.keys(groups).map(function (kid) {
    var g = groups[kid], hari = Object.keys(g.dates).length;
    var rows = Object.keys(g.perNis).map(function (nis) {
      var s = g.perNis[nis], tercatat = Object.keys(s.dates).length;
      var alpha = s.Alpha + (S.hitung_tanpa_log_sebagai_alpha ? Math.max(0, hari - tercatat) : 0);
      var he = s.Hadir + (S.hitung_terlambat_sebagai_hadir ? s.Terlambat : 0);
      return { nis: nis, nama: sMap[nis] ? sMap[nis].nama : nis, hadir: s.Hadir, terlambat: s.Terlambat, izin: s.Izin, sakit: s.Sakit,
        alpha: alpha, hari_efektif: hari, persen: hari > 0 ? round1_(he / hari * 100) : null, _he: he };
    }).sort(function (a, b) { return a.nama < b.nama ? -1 : 1; });
    var valid = rows.filter(function (r) { return r.persen != null; });
    var sum = valid.reduce(function (a, r) { return a + r.persen; }, 0);
    var hi = valid.slice().sort(function (a, b) { return b.persen - a.persen; })[0];
    var lo = valid.slice().sort(function (a, b) { return a.persen - b.persen; })[0];
    var sumStat = function (k) { return rows.reduce(function (a, r) { return a + r[k]; }, 0); };
    var rk = {
      jumlah_siswa: rows.length, hari_efektif: hari, hadir: sumStat('hadir'), terlambat: sumStat('terlambat'), izin: sumStat('izin'),
      sakit: sumStat('sakit'), alpha: sumStat('alpha'),
      rata_persen: valid.length ? round1_(sum / valid.length) : null,
      tertinggi: hi ? { nama: hi.nama, persen: hi.persen } : null, terendah: lo ? { nama: lo.nama, persen: lo.persen } : null,
      di_bawah_ambang: valid.filter(function (r) { return r.persen < S.ambang_kehadiran; }).length
    };
    tot.jumlah_siswa += rows.length; tot.Hadir += rk.hadir; tot.Terlambat += rk.terlambat; tot.Izin += rk.izin; tot.Sakit += rk.sakit; tot.Alpha += rk.alpha;
    tot.slot += rows.length * hari;
    tot.hadir_efektif += rows.reduce(function (a, r) { return a + r._he; }, 0);
    rows.forEach(function (r) { delete r._he; });
    return { kelas_id: kid, nama_kelas: kelasName_(kid), ringkasan: rk, baris: rows };
  }).sort(function (a, b) { return a.nama_kelas < b.nama_kelas ? -1 : 1; });

  var out = {
    periode: { dari: p.dari, sampai: p.sampai, tanggal_awal: R.start, tanggal_akhir: R.end },
    filter: { kelas_id: p.kelas_id || null }, meta: reportMeta_(),
    ringkasan_total: { jumlah_siswa: tot.jumlah_siswa, hadir: tot.Hadir, terlambat: tot.Terlambat, izin: tot.Izin, sakit: tot.Sakit, alpha: tot.Alpha,
      persen_kehadiran: tot.slot > 0 ? round1_(tot.hadir_efektif / tot.slot * 100) : null },
    kelas: kelasOut, dibuat_pada: ts_()
  };
  try { cache.put(cacheKey, JSON.stringify(out), 300); } catch (e) { /* terlalu besar: lewati */ }
  return out;
}

function laporanAgenda_(p) {
  var R = monthRange_(String(p.dari || ''), String(p.sampai || ''));
  var now = nowParts_();
  var end = diffDays_(R.end, now.tanggal) < 0 ? now.tanggal : R.end;
  var gmap = {}, mmap = {};
  readAll_('gurus').rows.forEach(function (g) { gmap[g.guru_id] = g.nama; });
  readAll_('mata_pelajaran').rows.forEach(function (m) { mmap[m.mapel_id] = m.nama; });
  var jad = activeRows_('jadwal').filter(function (j) {
    return (!p.kelas_id || j.kelas_id === p.kelas_id) && (!p.guru_id || j.guru_id === p.guru_id) && (!p.mapel_id || j.mapel_id === p.mapel_id);
  });
  var idx = agendaIndex_(), libur = liburSet_();
  var perGuru = {}, perMapel = {}, terjadwal = 0, terlaksana = 0;
  var bump = function (m, id, name, done) {
    var o = m[id] || (m[id] = { nama: name, terjadwal: 0, terlaksana: 0 });
    o.terjadwal++; if (done) o.terlaksana++;
  };
  for (var t = R.start; diffDays_(t, end) >= 0; t = addDays_(t, 1)) {
    if (libur[t]) continue;
    var h = hariOf_(t);
    for (var i = 0; i < jad.length; i++) {
      var j = jad[i];
      if (j.hari !== h) continue;
      var done = !!idx[t + '|' + j.jadwal_id];
      terjadwal++; if (done) terlaksana++;
      bump(perGuru, j.guru_id, gmap[j.guru_id] || j.guru_id, done);
      bump(perMapel, j.mapel_id, mmap[j.mapel_id] || j.mapel_id, done);
    }
  }
  var materi = [], kendala = [];
  Object.keys(idx).forEach(function (k) {
    var a = idx[k];
    if (a.tanggal < R.start || a.tanggal > R.end) return;
    if (p.kelas_id && a.kelas_id !== p.kelas_id) return;
    if (p.guru_id && a.guru_id !== p.guru_id) return;
    if (p.mapel_id && a.mapel_id !== p.mapel_id) return;
    var row = { agenda_id: a.agenda_id, tanggal: a.tanggal, jam_ke: a.jam_ke, guru: gmap[a.guru_id] || a.guru_id, kelas: kelasName_(a.kelas_id),
      mapel: mmap[a.mapel_id] || a.mapel_id, topik: a.topik, uraian_kegiatan: a.uraian_kegiatan };
    materi.push(row);
    if (a.catatan_kendala) kendala.push({ agenda_id: a.agenda_id, tanggal: a.tanggal, guru: row.guru, kelas: row.kelas, mapel: row.mapel, jam_ke: a.jam_ke, kendala: a.catatan_kendala });
  });
  var asc = function (a, b) { return a.tanggal + a.jam_ke < b.tanggal + b.jam_ke ? -1 : 1; };
  materi.sort(asc);
  kendala.sort(function (a, b) { return a.tanggal < b.tanggal ? 1 : -1; });
  var toArr = function (m) {
    return Object.keys(m).map(function (id) {
      var o = m[id]; o.persen = o.terjadwal > 0 ? round1_(o.terlaksana / o.terjadwal * 100) : null; return o;
    }).sort(function (a, b) { return (a.persen == null ? 101 : a.persen) - (b.persen == null ? 101 : b.persen); });
  };
  return {
    periode: { dari: p.dari, sampai: p.sampai, tanggal_awal: R.start, tanggal_akhir: R.end },
    filter: { kelas_id: p.kelas_id || null, guru_id: p.guru_id || null, mapel_id: p.mapel_id || null }, meta: reportMeta_(),
    ringkasan: { terjadwal: terjadwal, terlaksana: terlaksana, keterisian: terjadwal > 0 ? round1_(terlaksana / terjadwal * 100) : null, jumlah_kendala: kendala.length },
    per_guru: toArr(perGuru), per_mapel: toArr(perMapel), materi: materi, kendala: kendala, dibuat_pada: ts_()
  };
}

function dashboardExec_(p) {
  var bulan = String(p.bulan || nowParts_().tanggal.slice(0, 7));
  var abs = laporanAbsensi_({ dari: bulan, sampai: bulan }), ag = laporanAgenda_({ dari: bulan, sampai: bulan });
  var kelasRank = abs.kelas.filter(function (k) { return k.ringkasan.rata_persen != null; })
    .map(function (k) { return { kelas: k.nama_kelas, persen: k.ringkasan.rata_persen }; })
    .sort(function (a, b) { return a.persen - b.persen; });
  var aktif = activeRows_('siswas').length, libur = liburSet_(), perHari = {};
  readAll_('absensi_logs').rows.forEach(function (l) {
    if (l.status_data !== 'aktif' || l.tanggal < bulan + '-01' || l.tanggal > bulan + '-31' || libur[l.tanggal]) return;
    var o = perHari[l.tanggal] || (perHari[l.tanggal] = {});
    if (!o[l.nis]) o[l.nis] = l.status;
  });
  var tren = Object.keys(perHari).sort().map(function (t) {
    var n = 0;
    Object.keys(perHari[t]).forEach(function (nis) { if (perHari[t][nis] === 'Hadir' || perHari[t][nis] === 'Terlambat') n++; });
    return { tanggal: t, persen: aktif > 0 ? round1_(n / aktif * 100) : null };
  });
  var guruRendah = ag.per_guru.filter(function (g) { return g.persen != null; }).slice(0, 5);
  return {
    bulan: bulan, meta: abs.meta,
    kpi: { persen_kehadiran: abs.ringkasan_total.persen_kehadiran, terlambat: abs.ringkasan_total.terlambat, alpha: abs.ringkasan_total.alpha,
      keterisian_agenda: ag.ringkasan.keterisian, agenda_belum_terisi: ag.ringkasan.terjadwal - ag.ringkasan.terlaksana },
    tren_harian: tren, kelas_terendah: kelasRank.slice(0, 5), kelas_tertinggi: kelasRank.slice().reverse().slice(0, 5), guru_keterisian_rendah: guruRendah
  };
}
