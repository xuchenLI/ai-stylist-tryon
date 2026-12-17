// AI stylist: single-page app + small API that calls Google Gemini (vision/text + image editing).
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const KEY = process.env.GEMINI_API_KEY || '';
const IMG_MODEL = process.env.GEMINI_MODEL || 'gemini-nano-banana-2.1';
const TEXT_MODEL = process.env.GEMINI_TEXT_MODEL || 'gemini-3.5-flash';
const CODE = process.env.ACCESS_CODE || '';
const LIMITS = { image: parseInt(process.env.DAILY_LIMIT || '40', 10), text: parseInt(process.env.DAILY_TEXT_LIMIT || '300', 10) };
const BASE = process.env.GEMINI_BASE || 'https://generativelanguage.googleapis.com';
const page = () => fs.readFileSync(path.join(__dirname, 'index.html'));

let day = '', used = { image: 0, text: 0 };
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const send = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
const img = s => { const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(s || ''); return m ? { inline_data: { mime_type: m[1], data: m[2] } } : null; };
const fail = (msg, status = 400) => Object.assign(new Error(msg), { status });
const txt = (s, n) => String(s || '').slice(0, n);

async function gemini(model, parts, config) {
  const r = await fetch(`${BASE}/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': KEY },
    body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig: config })
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw fail((j.error && j.error.message) || `AI服务错误 ${r.status}`, 502);
  const c = j.candidates && j.candidates[0];
  const out = (c && c.content && c.content.parts) || [];
  if (!out.length) throw fail(`AI没有返回内容 ${(c && c.finishReason) || (j.promptFeedback && j.promptFeedback.blockReason) || ''}`.trim(), 502);
  return out;
}
async function json(parts) {
  const out = await gemini(TEXT_MODEL, parts, { responseMimeType: 'application/json', temperature: 0.7 });
  const t = out.map(p => p.text || '').join('').replace(/^```(?:json)?\s*|\s*```$/g, '');
  try { return JSON.parse(t); } catch { throw fail('AI返回格式有误，请重试', 502); }
}

const P = {
  analyze: (info) => `你是一位经验丰富、说话直接的形象顾问，服务中国用户。根据附带的照片（同一个人，可能是视频截帧）和资料，分析这个人的外形特点，给出穿搭方向。先从照片判断性别，按对应的男装或女装给建议。
资料：${info}
要求：只根据看得到的特征判断，看不清的写“照片看不清”，不要编造；语气客观友善，不评价颜值；简体中文，具体可执行。
只输出JSON：
{"summary":"两三句话总结适合的整体方向","gender":"男/女",
"body":{"type":"体型类型","proportion":"上下身比例、肩宽、腿长等观察","notes":"扬长避短要点"},
"skin":{"tone":"肤色深浅","undertone":"冷调/暖调/中性","notes":"依据"},
"face":{"shape":"脸型","notes":"对领型、眼镜、发型的建议"},
"hair":"发型观察与建议","current":"目前的穿着风格和主要问题",
"colors":{"best":[{"name":"颜色名","hex":"#RRGGBB"}],"avoid":[{"name":"颜色名","hex":"#RRGGBB"}]},
"fits":{"good":["适合的版型/单品，具体"],"avoid":["要避开的版型"]},
"styles":[{"name":"推荐风格","why":"为什么适合"}],
"tips":["3到5条最值得马上做的改变"]}
best给6个颜色，avoid给3个，styles给2到3个。`,
  tag: (cats) => `识别照片中的这件衣物（如果有多件，只描述最主要的一件）。用简体中文，只输出JSON：
{"name":"简短名称，如：藏青色牛津纺衬衫","category":"必须是以下之一：${cats}","color":"主色","colorHex":"#RRGGBB","pattern":"纯色/条纹/格纹/印花等","material":"推测面料","fit":"版型","style":"风格，如商务/休闲/街头/运动/工装","season":"适合季节","warmth":1到5的整数,"formality":1到5的整数,"desc":"一句话描述细节"}`,
  advise: (b) => `你是一位懂中国市场的造型师，审美干净、实穿，不追求夸张。按档案里的性别给对应的搭配。
【外形档案】
${txt(b.profile, 3000) || '暂无（给通用但稳妥的建议）'}
【今天】场合：${txt(b.occ, 40)}；气温：${txt(b.temp, 10)}°C；天气：${txt(b.wx, 20)}${b.want ? '；想要的感觉：' + txt(b.want, 200) : ''}
【衣橱】
${txt(b.wardrobe, 12000) || '（空）'}
${b.focus ? '【必须用上的单品】' + txt(b.focus, 2000) + '\n每套都要以这些单品为核心来搭。' : ''}
【规则】${b.mode === 'mine' ? '只能使用衣橱里的单品（用id引用）。如果衣橱缺关键单品，在missing里说明。' : b.mode === 'mix' ? '优先用衣橱里的单品（用id引用）；每套最多加1件衣橱外的建议购买单品（id填null，buy填true）。' : '可以自由推荐，衣橱里有合适的就用id引用，其余id填null、buy填true。'}
- 给3套不同思路的搭配，每套包括上装、下装、鞋，按气温决定是否加外套和配饰。
- 结合体型、肤色和适合颜色解释为什么这样搭，每套理由不超过60字。
- 每套写一段英文visual描述（颜色、款式、面料、怎么穿），用来生成效果图。
只输出JSON：
{"outfits":[{"title":"一句话名字","items":[{"id":"衣橱id或null","name":"单品名称","buy":false,"role":"上装/下装/外套/鞋/配饰"}],"why":"为什么适合","tip":"穿着小技巧","visual":"English description of the full outfit"}],
"missing":[{"name":"建议添置的单品","why":"能多出哪些搭配","price":"大致价位"}]}
missing最多3条。`,
  tryon: (outfit, n) => `Edit the FIRST image (a photo of a real person). Keep the same person exactly: identical face, facial features, skin tone, hairstyle, body shape, proportions, pose, background and lighting. Change ONLY the clothing so they wear this outfit:
${outfit}
${n ? `The following ${n} image(s) show actual garments from their wardrobe: reproduce those garments faithfully (color, fabric, details).` : ''}
Make it look like a natural, realistic full-body photo with correct fit and natural wrinkles. Do not beautify, slim, or change the face or body. Output one image.`
};

const routes = {
  async analyze(b) {
    const photos = (b.photos || []).slice(0, 6).map(img).filter(Boolean);
    if (!photos.length) throw fail('缺少照片');
    return json([...photos, { text: P.analyze(txt(b.info, 500) || '未填写') }]);
  },
  async tag(b) {
    const p = img(b.photo); if (!p) throw fail('缺少照片');
    return json([p, { text: P.tag(txt(b.cats, 100)) }]);
  },
  async advise(b) { return json([{ text: P.advise(b) }]); },
  async tryon(b) {
    const photo = img(b.photo); if (!photo) throw fail('这个人还没有主照片');
    const outfit = txt(b.outfit, 2000).trim(); if (!outfit) throw fail('缺少搭配描述');
    const refs = (Array.isArray(b.refs) ? b.refs : []).slice(0, 4).map(img).filter(Boolean);
    const out = await gemini(IMG_MODEL, [photo, ...refs, { text: P.tryon(outfit, refs.length) }], { responseModalities: ['TEXT', 'IMAGE'] });
    const d = out.map(p => p.inlineData || p.inline_data).find(Boolean);
    if (!d) throw fail('没有生成图片：' + out.map(p => p.text).filter(Boolean).join(' ').slice(0, 200), 502);
    return { image: `data:${d.mimeType || d.mime_type || 'image/png'};base64,${d.data}` };
  }
};

http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (req.method === 'GET' && url === '/') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' });
    return res.end(page());
  }
  if (req.method === 'GET' && url === '/healthz') return send(res, 200, { ok: true });
  const m = /^\/api\/(analyze|tag|advise|tryon)$/.exec(url);
  if (req.method === 'POST' && m) {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > 20e6) { send(res, 413, { error: '图片太大' }); req.destroy(); } else chunks.push(c); });
    req.on('end', async () => {
      if (res.writableEnded) return;
      let body; try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return send(res, 400, { error: '请求格式错误' }); }
      if (!CODE || !same(body.code || '', CODE)) return send(res, 401, { error: '访问密码不对' });
      if (!KEY) return send(res, 500, { error: '服务器还没配置 GEMINI_API_KEY' });
      const kind = m[1] === 'tryon' ? 'image' : 'text';
      const today = new Date().toISOString().slice(0, 10);
      if (today !== day) { day = today; used = { image: 0, text: 0 }; }
      if (used[kind] >= LIMITS[kind]) return send(res, 429, { error: `今天的${kind === 'image' ? '效果图' : 'AI分析'}次数用完了，明天再来` });
      used[kind]++;
      try { send(res, 200, await routes[m[1]](body)); }
      catch (e) { used[kind]--; send(res, e.status || 500, { error: e.message }); }
    });
    return;
  }
  send(res, 404, { error: 'not found' });
}).listen(PORT, () => console.log('ai-stylist listening on', PORT, TEXT_MODEL, IMG_MODEL));
