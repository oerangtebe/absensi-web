/**
 * 06_Api.gs — pintu masuk Web App.
 *
 * Semua permintaan: POST JSON  { secret, action, token?, payload?, device_id? }
 *  - secret   : PROXY_SECRET dari Script Properties (ditambahkan proxy Vercel, tidak pernah dari browser)
 *  - token    : token sesi dari auth.login (untuk aksi non-publik)
 * Respons selalu JSON: { ok:true, data:{...} } atau { ok:false, code, message }.
 * Khusus scan.submit, isi respons ada langsung di tingkat atas (lihat scanSubmit_).
 */

var A = 'admin', P = 'piket', G = 'guru', K = 'kepsek';
var ALL = [A, P, G, K];

var ROUTES = {
  // publik (tanpa token)
  'public.info':        { roles: null, fn: function () { return publicInfo_(); } },
  'scan.submit':        { roles: null, fn: scanSubmit_, raw: true },
  'auth.login':         { roles: null, fn: function (p) { return login_(p); } },
  // semua peran login
  'auth.me':            { roles: ALL, fn: function (p, c) { return { user: c.user }; } },
  'auth.logout':        { roles: ALL, fn: function (p, c) { CacheService.getScriptCache().remove('sess:' + c.token); return { ok: true }; } },
  'auth.password':      { roles: ALL, fn: changePassword_ },
  'kelas.options':      { roles: ALL, fn: kelasOptions_ },
  // piket & admin
  'piket.dashboard':    { roles: [P, A], fn: piketDashboard_ },
  'rekap.kelas':        { roles: [P, A], fn: rekapKelas_ },
  'siswa.search':       { roles: [P, A], fn: siswaSearch_ },
  'log.list':           { roles: [P, A], fn: logList_ },
  'log.create':         { roles: [P, A], fn: logCreate_ },
  'log.correct':        { roles: [P, A], fn: logCorrect_ },
  'log.cancel':         { roles: [P, A], fn: logCancel_ },
  'log.restore':        { roles: [A], fn: logRestore_ },
  // admin
  'master.list':        { roles: [A], fn: masterList_ },
  'master.save':        { roles: [A], fn: masterSave_ },
  'master.setStatus':   { roles: [A], fn: masterSetStatus_ },
  'settings.get':       { roles: [A], fn: settingsGet_ },
  'settings.set':       { roles: [A], fn: settingsSet_ },
  'audit.list':         { roles: [A], fn: auditList_ },
  'check.consistency':  { roles: [A], fn: consistencyCheck_ },
  'agenda.unlock':      { roles: [A], fn: agendaUnlock_ },
  'agenda.cancel':      { roles: [A], fn: agendaCancel_ },
  // guru mapel (admin boleh bertindak atas nama guru)
  'guru.dashboard':     { roles: [G, A], fn: guruDashboard_ },
  'guru.jadwal':        { roles: [G, A], fn: guruJadwal_ },
  'guru.kelas_log':     { roles: [G, A], fn: guruKelasLog_ },
  'agenda.resolve':     { roles: [G, A], fn: agendaResolve_ },
  'agenda.save':        { roles: [G, A], fn: agendaSave_ },
  'agenda.history':     { roles: [G, A], fn: agendaHistory_ },
  // pantau & laporan (baca saja untuk kepsek)
  'agenda.admin_list':  { roles: [A, K], fn: agendaAdminList_ },
  'agenda.missing':     { roles: [A, K], fn: agendaMissing_ },
  'laporan.absensi':    { roles: [A, K], fn: laporanAbsensi_ },
  'laporan.agenda':     { roles: [A, K], fn: laporanAgenda_ },
  'dashboard.exec':     { roles: [A, K], fn: dashboardExec_ }
};

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/** GET tidak mengembalikan data apa pun selain penanda hidup. */
function doGet() { return json_({ ok: true, service: 'absensi' }); }

function doPost(e) {
  MEMO_ = {};
  try {
    var req;
    try { req = JSON.parse(e.postData.contents); } catch (x) { fail_('BAD_REQUEST', 'Permintaan tidak valid.'); }

    var secret = PropertiesService.getScriptProperties().getProperty('PROXY_SECRET');
    if (!secret || !eq_(String(req.secret || ''), secret)) fail_('FORBIDDEN', 'Akses ditolak.');

    var route = ROUTES[String(req.action || '')];
    if (!route) fail_('NOT_FOUND', 'Aksi tidak dikenal.');

    var ctx = { user: null, token: String(req.token || ''), device: String(req.device_id || '').replace(/[^\w.-]/g, '').slice(0, 40) };
    if (route.roles) {
      ctx.user = session_(ctx.token);
      if (!ctx.user) fail_('UNAUTHENTICATED', 'Sesi berakhir. Silakan login kembali.');
      if (route.roles.indexOf(ctx.user.role) < 0) fail_('FORBIDDEN', 'Anda tidak berhak mengakses fitur ini.');
    }

    var payload = req.payload && typeof req.payload === 'object' ? req.payload : {};
    if (route.raw && req.device_id && !payload.device_id) payload.device_id = req.device_id;
    var result = route.fn(payload, ctx);
    return json_(route.raw ? result : { ok: true, data: result });
  } catch (err) {
    if (err && err.api) {
      var r = { ok: false, code: err.code, message: err.message };
      if (err.extra) r.extra = err.extra;
      return json_(r);
    }
    console.error(err && err.stack ? err.stack : err); // detail hanya di log server
    return json_({ ok: false, code: 'SERVER_ERROR', message: 'Terjadi gangguan. Hubungi petugas.' });
  }
}
