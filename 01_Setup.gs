/**
 * 01_Setup.gs — Skema database Spreadsheet + inisialisasi.
 *
 * CARA PAKAI
 * 1. Buat Google Spreadsheet kosong, buka Extensions > Apps Script (script terikat).
 * 2. Salin semua file .gs ini ke proyek, lalu jalankan fungsi setup() satu kali.
 * 3. Buka View > Logs: catat password admin awal dan PROXY_SECRET.
 * 4. Deploy > New deployment > Web app (Execute as: Me, Who has access: Anyone).
 *    Salin URL-nya ke environment Vercel (APPS_SCRIPT_URL).
 *
 * setup() aman dijalankan ulang: tidak menghapus data, hanya melengkapi
 * sheet/kolom/pengaturan yang belum ada.
 */

var STD = ['dibuat_oleh', 'dibuat_pada', 'diubah_oleh', 'diubah_pada', 'versi'];

var SCHEMA = {
  siswas: ['nis', 'nama', 'kelas_id', 'barcode_code', 'status_data'].concat(STD),
  gurus: ['guru_id', 'nama', 'nip', 'status_data'].concat(STD),
  kelas: ['kelas_id', 'nama_kelas', 'tahun_ajaran', 'kapasitas', 'wali_guru_id', 'status_data'].concat(STD),
  mata_pelajaran: ['mapel_id', 'kode', 'nama', 'status_data'].concat(STD),
  users: ['user_id', 'username', 'password_hash', 'salt', 'role', 'guru_id', 'nama', 'status_data'].concat(STD),
  jadwal: ['jadwal_id', 'tahun_ajaran', 'hari', 'jam_ke', 'jam_mulai', 'jam_selesai', 'kelas_id', 'mapel_id', 'guru_id', 'status_data'].concat(STD),
  pengaturan: ['key', 'value', 'tipe', 'deskripsi'],
  absensi_logs: ['log_id', 'tanggal', 'waktu', 'nis', 'kelas_id', 'barcode_code', 'sesi', 'status', 'keterangan', 'sumber_input', 'device_id', 'status_data'].concat(STD),
  agenda_pembelajaran: ['agenda_id', 'kunci_unik', 'tanggal', 'jadwal_id', 'kelas_id', 'mapel_id', 'guru_id', 'jam_ke',
    'topik', 'uraian_kegiatan', 'catatan_kendala', 'jml_hadir', 'jml_terlambat', 'jml_izin', 'jml_sakit', 'jml_alpha',
    'catatan_kehadiran', 'status_data', 'dibuka_sampai'].concat(STD),
  audit_logs: ['audit_id', 'waktu', 'user_id', 'peran', 'aksi', 'sheet', 'kunci_baris', 'field', 'nilai_lama', 'nilai_baru', 'alasan', 'device_id'],
  scan_rejects: ['waktu', 'kode_terpotong', 'alasan', 'device_id'],
  barcode_terblokir: ['barcode_code', 'nis', 'waktu', 'alasan'],
  kalender_libur: ['tanggal', 'keterangan']
};

// Kolom yang dipaksa berformat teks agar Sheets tidak mengubah "07:00", "0123", dll.
var TEXT_COLS = ['nis', 'barcode_code', 'tanggal', 'waktu', 'jam_mulai', 'jam_selesai', 'kunci_unik', 'tahun_ajaran',
  'nip', 'kode', 'key', 'value', 'dibuka_sampai', 'dibuat_pada', 'diubah_pada', 'kode_terpotong', 'sesi', 'guru_id',
  'kelas_id', 'mapel_id', 'jadwal_id', 'username', 'nilai_lama', 'nilai_baru', 'nama', 'nama_kelas', 'topik',
  'uraian_kegiatan', 'catatan_kendala', 'catatan_kehadiran', 'keterangan', 'deskripsi', 'alasan'];

var DEFAULT_SETTINGS = [
  ['nama_sekolah', 'Nama Sekolah', 'text', 'Nama sekolah (portal dan kop laporan)'],
  ['alamat_sekolah', 'Alamat sekolah', 'text', 'Alamat untuk kop laporan'],
  ['nama_kepsek', '', 'text', 'Nama Kepala Sekolah (tanda tangan laporan)'],
  ['nip_kepsek', '', 'text', 'NIP Kepala Sekolah'],
  ['timezone', 'Asia/Jakarta', 'text', 'Zona waktu IANA'],
  ['jam_masuk', '07:00', 'time', 'Batas jam masuk (HH:MM)'],
  ['toleransi_menit', '0', 'number', 'Toleransi keterlambatan (menit)'],
  ['jeda_antiscan_detik', '5', 'number', 'Jeda minimal scan kode yang sama (detik)'],
  ['mode_absen', 'harian', 'text', 'harian atau per_sesi'],
  ['sesi_list', 'Pagi|00:00|23:59', 'text', 'Hanya mode per_sesi. Format: Nama|HH:MM|HH:MM;Nama2|HH:MM|HH:MM'],
  ['scan_dibuka', 'TRUE', 'bool', 'Saklar scan publik'],
  ['jam_scan_mulai', '04:00', 'time', 'Scan dibuka mulai jam'],
  ['jam_scan_selesai', '17:00', 'time', 'Scan ditutup jam'],
  ['batas_koreksi_piket_hari', '1', 'number', 'Piket boleh mengoreksi sampai N hari ke belakang'],
  ['batas_edit_agenda_hari', '3', 'number', 'Guru boleh mengisi/mengedit agenda sampai N hari setelah tanggal'],
  ['hitung_tanpa_log_sebagai_alpha', 'TRUE', 'bool', 'Hari efektif tanpa log dihitung Alpha di laporan'],
  ['hitung_terlambat_sebagai_hadir', 'TRUE', 'bool', 'Terlambat ikut dihitung hadir pada persentase'],
  ['ambang_kehadiran', '75', 'number', 'Ambang persentase kehadiran minimum di laporan'],
  ['awalan_barcode', 'SMK', 'text', 'Awalan kode barcode otomatis']
];

function setup() {
  var ss = ss_();
  Object.keys(SCHEMA).forEach(function (name) {
    var sh = ss.getSheetByName(name) || ss.insertSheet(name);
    var want = SCHEMA[name];
    if (sh.getLastRow() === 0) {
      sh.getRange(1, 1, 1, want.length).setValues([want]);
    } else {
      var cur = sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0];
      want.forEach(function (c) {
        if (cur.indexOf(c) < 0) {
          sh.getRange(1, sh.getLastColumn() + 1).setValue(c);
          cur.push(c);
        }
      });
    }
    var headers = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
    headers.forEach(function (h, i) {
      if (TEXT_COLS.indexOf(h) >= 0) sh.getRange(1, i + 1, sh.getMaxRows(), 1).setNumberFormat('@');
    });
    sh.getRange(1, 1, 1, headers.length).setFontWeight('bold').setBackground('#1d4ed8').setFontColor('#ffffff');
    sh.setFrozenRows(1);
  });

  var blank = ss.getSheetByName('Sheet1') || ss.getSheetByName('Sheet 1') || ss.getSheetByName('Lembar1');
  if (blank && blank.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(blank);

  seedSettings_();
  seedAdmin_();

  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('PROXY_SECRET')) {
    var secret = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
    props.setProperty('PROXY_SECRET', secret);
    Logger.log('PROXY_SECRET (isi ke Vercel env APPS_SCRIPT_SECRET): ' + secret);
  } else {
    Logger.log('PROXY_SECRET sudah ada (lihat Project Settings > Script properties).');
  }
  Logger.log('Setup selesai.');
}

function seedSettings_() {
  var sh = sheet_('pengaturan');
  var have = {};
  readAll_('pengaturan').rows.forEach(function (r) { have[r.key] = true; });
  DEFAULT_SETTINGS.forEach(function (d) {
    if (!have[d[0]]) appendObj_('pengaturan', { key: d[0], value: d[1], tipe: d[2], deskripsi: d[3] });
  });
  CacheService.getScriptCache().remove('settings');
}

function seedAdmin_() {
  var has = readAll_('users').rows.some(function (u) { return u.role === 'admin' && u.status_data === 'aktif'; });
  if (has) return;
  var pw = Utilities.getUuid().replace(/-/g, '').slice(0, 12);
  var salt = Utilities.getUuid();
  var t = ts_();
  appendObj_('users', {
    user_id: 'U-ADMIN', username: 'admin', password_hash: hashPw_(pw, salt), salt: salt, role: 'admin',
    guru_id: '', nama: 'Administrator', status_data: 'aktif',
    dibuat_oleh: 'setup', dibuat_pada: t, diubah_oleh: 'setup', diubah_pada: t, versi: 1
  });
  Logger.log('ADMIN BARU -> username: admin | password: ' + pw + '  (segera ganti setelah login)');
}

/** Darurat: jalankan manual dari editor bila lupa kata sandi admin. */
function resetAdminPassword() {
  var r = readAll_('users').rows.filter(function (u) { return u.username === 'admin'; })[0];
  if (!r) { seedAdmin_(); return; }
  var pw = Utilities.getUuid().replace(/-/g, '').slice(0, 12);
  var salt = Utilities.getUuid();
  updateObj_('users', r._row, { password_hash: hashPw_(pw, salt), salt: salt, status_data: 'aktif', diubah_oleh: 'reset', diubah_pada: ts_(), versi: Number(r.versi || 1) + 1 });
  Logger.log('Password admin baru: ' + pw);
}
