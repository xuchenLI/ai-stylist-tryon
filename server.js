// Private try-on service: photo + outfit description -> edited photo via Gemini image model.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const KEY = process.env.GEMINI_API_KEY || '';
const MODEL = process.env.GEMINI_MODEL || 'gemini-nano-banana-2.1';
const CODE = process.env.ACCESS_CODE || '';
const DAILY = parseInt(process.env.DAILY_LIMIT || '40', 10);
const BASE = process.env.GEMINI_BASE || 'https://generativelanguage.googleapis.com';
const page = fs.readFileSync(path.join(__dirname, 'index.html'));

let day = '', used = 0;
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const send = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
const img = s => { const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(s || ''); return m ? { inline_data: { mime_type: m[1], data: m[2] } } : null; };

function prompt(outfit, nRefs) {
  return `Edit the FIRST image (a photo of a real person). Keep the same person exactly: identical face, facial features, skin tone, hairstyle, body shape, proportions, pose, background and lighting. Change ONLY the clothing so they wear this outfit:
${outfit}
${nRefs ? `The following ${nRefs} image(s) show actual garments from their wardrobe: reproduce those garments faithfully (color, fabric, details) where they fit the outfit.` : ''}
Make it look like a natural, realistic photo with correct fit and natural wrinkles. Do not beautify, slim, or change the face or body. Output one image.`;
}

async function tryon(body) {
  const photo = img(body.photo);
  if (!photo) throw Object.assign(new Error('缺少照片'), { status: 400 });
  const outfit = String(body.outfit || '').slice(0, 2000).trim();
  if (!outfit) throw Object.assign(new Error('缺少搭配描述'), { status: 400 });
  const refs = (Array.isArray(body.refs) ? body.refs : []).slice(0, 4).map(img).filter(Boolean);
  const r = await fetch(`${BASE}/v1beta/models/${encodeURIComponent(MODEL)}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': KEY },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [photo, ...refs, { text: prompt(outfit, refs.length) }] }],
      generationConfig: { responseModalities: ['TEXT', 'IMAGE'] }
    })
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error((j.error && j.error.message) || `图像服务错误 ${r.status}`), { status: 502 });
  const parts = (j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || [];
  const out = parts.find(p => p.inlineData || p.inline_data);
  if (!out) {
    const why = (j.candidates && j.candidates[0] && j.candidates[0].finishReason) || (j.promptFeedback && j.promptFeedback.blockReason) || '';
    const txt = parts.map(p => p.text).filter(Boolean).join(' ').slice(0, 300);
    throw Object.assign(new Error(`没有生成图片 ${why} ${txt}`.trim()), { status: 502 });
  }
  const d = out.inlineData || out.inline_data;
  return { image: `data:${d.mimeType || d.mime_type || 'image/png'};base64,${d.data}` };
}

http.createServer((req, res) => {
  if (req.method === 'GET' && (req.url === '/' || req.url.startsWith('/?'))) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' });
    return res.end(page);
  }
  if (req.method === 'GET' && req.url === '/healthz') return send(res, 200, { ok: true });
  if (req.method === 'POST' && req.url === '/api/tryon') {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > 15e6) { send(res, 413, { error: '图片太大' }); req.destroy(); } else chunks.push(c); });
    req.on('end', async () => {
      if (res.writableEnded) return;
      let body; try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return send(res, 400, { error: '请求格式错误' }); }
      if (!CODE || !same(body.code || '', CODE)) return send(res, 401, { error: '访问密码不对' });
      if (!KEY) return send(res, 500, { error: '服务器还没配置 GEMINI_API_KEY' });
      const today = new Date().toISOString().slice(0, 10);
      if (today !== day) { day = today; used = 0; }
      if (used >= DAILY) return send(res, 429, { error: `今天已经生成 ${DAILY} 张，明天再来` });
      used++;
      try { send(res, 200, await tryon(body)); }
      catch (e) { used--; send(res, e.status || 500, { error: e.message }); }
    });
    return;
  }
  send(res, 404, { error: 'not found' });
}).listen(PORT, () => console.log('try-on listening on', PORT, 'model', MODEL));
