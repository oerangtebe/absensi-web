/**
 * Vercel serverless function: POST /api/rpc
 * Browser -> /api/rpc -> Apps Script Web App.
 *
 * Environment variables (Vercel > Project > Settings > Environment Variables):
 *   APPS_SCRIPT_URL     URL Web App Apps Script (.../exec)
 *   APPS_SCRIPT_SECRET  sama dengan Script Property PROXY_SECRET
 *
 * Browser TIDAK pernah melihat URL Apps Script maupun secret.
 * Body dari browser:  { action, payload?, device_id? }
 * Token sesi dikirim lewat header:  Authorization: Bearer <token>
 */

const PUBLIC_ACTIONS = new Set(['public.info', 'scan.submit', 'auth.login']);

// Batas laju sederhana per IP (best effort: memori per instance serverless).
const hits = new Map();
function limited(ip, action) {
  const max = action === 'scan.submit' ? 60 : action === 'auth.login' ? 10 : 240; // per menit
  const key = ip + '|' + action;
  const now = Date.now();
  const rec = hits.get(key);
  if (!rec || now - rec.t > 60000) { hits.set(key, { t: now, n: 1 }); return false; }
  rec.n += 1;
  if (hits.size > 5000) hits.clear();
  return rec.n > max;
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.status(405).json({ ok: false, code: 'METHOD_NOT_ALLOWED', message: 'Gunakan POST.' }); return; }

  const url = process.env.APPS_SCRIPT_URL;
  const secret = process.env.APPS_SCRIPT_SECRET;
  if (!url || !secret) { res.status(500).json({ ok: false, code: 'SERVER_ERROR', message: 'Konfigurasi server belum lengkap.' }); return; }

  const body = typeof req.body === 'string' ? safeParse(req.body) : (req.body || {});
  const action = String(body.action || '');
  if (!/^[a-z_]+\.[a-zA-Z_]+$/.test(action)) { res.status(400).json({ ok: false, code: 'BAD_REQUEST', message: 'Permintaan tidak valid.' }); return; }

  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  if (limited(ip, action)) { res.status(429).json({ ok: false, code: 'RATE_LIMITED', message: 'Terlalu banyak permintaan. Tunggu sebentar.' }); return; }

  const auth = String(req.headers.authorization || '');
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!PUBLIC_ACTIONS.has(action) && !token) { res.status(401).json({ ok: false, code: 'UNAUTHENTICATED', message: 'Silakan login.' }); return; }

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 25000);
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // hindari preflight CORS di Apps Script
      body: JSON.stringify({
        secret,
        action,
        token,
        device_id: String(body.device_id || '').slice(0, 40),
        payload: body.payload && typeof body.payload === 'object' ? body.payload : {},
      }),
      redirect: 'follow',
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    const text = await r.text();
    const data = safeParse(text);
    if (!data || typeof data !== 'object') { res.status(502).json({ ok: false, code: 'SERVER_ERROR', message: 'Terjadi gangguan. Hubungi petugas.' }); return; }
    res.status(200).json(data);
  } catch (e) {
    res.status(502).json({ ok: false, code: 'SERVER_ERROR', message: 'Server tidak dapat dihubungi. Coba lagi.' });
  }
};

function safeParse(s) { try { return JSON.parse(s); } catch (e) { return null; } }
