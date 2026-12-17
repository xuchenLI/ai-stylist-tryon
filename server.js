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
  const out = await gemini(TEXT_MODEL, parts, { responseMimeType: 'application/json', temperature: 0.6, maxOutputTokens: 16000 });
  const t = out.map(p => p.text || '').join('').replace(/^```(?:json)?\s*|\s*```$/g, '');
  try { return JSON.parse(t); } catch { throw fail('AI返回格式有误，请重试', 502); }
}

const P = {
  analyze: (info) => `你们是一个三人顾问小组，为一位中国用户做完整的私人形象诊断：一位有15年经验的形象顾问（体型、比例、骨架、风格诊断），一位色彩诊断师（十二季型色彩体系），一位顶级时装设计师（版型、面料、细节）。根据附带的照片（同一个人，可能是视频截帧）和资料，像付费一对一诊断那样细致拆解。先从照片判断性别，按对应的男装或女装体系给建议。
资料：${info}
方法要求：
- 比例和尺寸从照片估算，结合身高推算，给出估计值并说明把握程度；看不清的写“照片看不清”，不要编造。
- 体型：男士用倒三角/梯形/矩形/三角形/椭圆形，女士用X/H/A/Y/O。
- 骨架诊断用直线型(Straight)/曲线型(Wave)/自然型(Natural)；量感分大/中/小；轮廓线条分曲/中/直；气质分动/静。
- 色彩用十二季型：先判断冷暖(底调)，再判断明度(深浅)、彩度(鲜浊)、对比度(肤色与发色、眼睛的反差)，得出季型；同时观察皮肤质感与光泽(哑光/自然/光泽/偏油)，它决定适合的面料光泽度。照片光线偏色要说明。
- 所有建议要具体到可以直接照着买和穿：颜色给色名和色值，版型说清楚肩线位置、衣长、裤型、裤长、领型、面料厚薄与光泽、图案大小、配饰尺寸、金属色。
- 语气客观友善，不评价颜值，简体中文。
只输出JSON：
{"summary":"三四句话的诊断结论：他/她是什么样的人，最该往哪个方向穿",
"gender":"男/女",
"photo":{"score":1到5的整数,"issues":"照片影响判断的问题","tips":"下次怎么拍更准"},
"measure":{"height":"身高(资料或估计)","headBody":"头身比，如约7.3头身","shoulder":"肩型与肩宽：平肩/溜肩/宽/窄，肩宽对比胯宽","ratio":"上下身比例与腰线位置(高/中/低)","neck":"脖子长短粗细","arms":"手臂长短","legs":"腿型与长度","torso":"胸背厚薄、腹部情况","posture":"体态问题：含胸/圆肩/骨盆前倾/探颈等，没有就写良好"},
"shape":{"type":"体型","notes":"这个体型的穿衣核心原则"},
"bone":{"type":"骨架类型","why":"依据"},
"volume":{"level":"量感大/中/小","why":"依据"},
"line":{"type":"曲/中/直","why":"依据"},
"vibe":{"type":"动/静","why":"依据"},
"styleType":{"name":"风格类型，如：自然型/古典型/少年型/前卫型/戏剧型/浪漫型/优雅型等","why":"依据"},
"color":{"season":"十二季型，如：冷夏、深秋、净冬","undertone":"冷/暖/中性","value":"明度 深/中/浅","chroma":"彩度 鲜/中/浊","contrast":"对比度 高/中/低","skin":"肤色描述","texture":"皮肤质感与光泽","hair":"发色","eyes":"眼睛颜色与神采","metal":"适合金色/银色/玫瑰金","why":"判断依据",
 "best":[{"name":"颜色名","hex":"#RRGGBB"}],"neutrals":[{"name":"基础色","hex":"#RRGGBB"}],"avoid":[{"name":"颜色名","hex":"#RRGGBB","why":"为什么不适合"}],"combos":["3条配色公式，如：藏青+浅灰+白，适合通勤"]},
"face":{"shape":"脸型","features":"五官量感与曲直","collar":"适合的领型和不适合的","glasses":"适合的镜框形状、粗细、颜色","hair":"发型建议(长度、蓬松度、分缝)","beard":"胡须建议，女士写无"},
"design":{"tops":"上装：版型、肩线、衣长、领口","bottoms":"下装：裤型/裙型、腰头高低、裤长、裤脚","outer":"外套：长度、廓形、肩部结构","shoes":"鞋：鞋型、鞋头、厚底与否","fabric":"面料：厚薄、软硬、光泽度、纹理","pattern":"图案：类型和大小，适合与避免","accessories":"配饰：表盘、包、腰带的尺寸和材质","lengths":"长度和比例技巧，如塞衣角、九分裤、高腰线"},
"dos":["5到8条必须做的"],"donts":["5到8条一定避免的"],
"styles":[{"name":"推荐风格","why":"为什么适合","items":["代表单品"]}],
"capsule":[{"item":"胶囊衣橱必备单品，具体到颜色版型面料","why":"作用"}],
"tips":["3到5条立刻能改的"]}
best给8个，neutrals给4个，avoid给4个，styles给2到3个，capsule给10件。`,
  tag: (cats) => `识别照片中的这件衣物（如果有多件，只描述最主要的一件）。用简体中文，只输出JSON：
{"name":"简短名称，如：藏青色牛津纺衬衫","category":"必须是以下之一：${cats}","color":"主色","colorHex":"#RRGGBB","pattern":"纯色/条纹/格纹/印花等","material":"推测面料","fit":"版型","style":"风格，如商务/休闲/街头/运动/工装","season":"适合季节","warmth":1到5的整数,"formality":1到5的整数,"desc":"一句话描述细节"}`,
  advise: (b) => `你是一位顶级私人造型师，懂中国市场，审美高级、干净、实穿，不追求夸张。按档案里的性别给对应的搭配，严格遵守档案里的色彩季型、骨架、量感、版型和面料规则，每套都要能说清楚用了哪条规则。
【外形档案】
${txt(b.profile, 3000) || '暂无（给通用但稳妥的建议）'}
【今天】场合：${txt(b.occ, 40)}；气温：${txt(b.temp, 10)}°C；天气：${txt(b.wx, 20)}${b.want ? '；想要的感觉：' + txt(b.want, 200) : ''}
【衣橱】
${txt(b.wardrobe, 12000) || '（空）'}
${b.focus ? '【必须用上的单品】' + txt(b.focus, 2000) + '\n每套都要以这些单品为核心来搭。' : ''}
【规则】${b.mode === 'mine' ? '只能使用衣橱里的单品（用id引用）。如果衣橱缺关键单品，在missing里说明。' : b.mode === 'mix' ? '优先用衣橱里的单品（用id引用）；每套最多加1件衣橱外的建议购买单品（id填null，buy填true）。' : '可以自由推荐，衣橱里有合适的就用id引用，其余id填null、buy填true。'}
- 给3套不同思路的搭配，每套包括上装、下装、鞋，按气温决定是否加外套和配饰。
- 解释为什么这样搭（结合他的比例、色彩季型、骨架量感），每套理由不超过80字；配色要符合他的季型。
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
