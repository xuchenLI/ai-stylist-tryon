# 我的AI穿搭 (ai-stylist)

Personal AI outfit app: per-person profiles (photos, info, AI analysis), wardrobe tagging, outfit advice, and try-on images generated on the person's own photo. Data lives in the phone browser (IndexedDB) with JSON backup export/import.

Server: `server.js` (no dependencies) serves `index.html` and proxies 4 endpoints to Google Gemini:
`/api/analyze`, `/api/tag`, `/api/advise` (text/vision model) and `/api/tryon` (image model).

Env vars (set in Render):
- `GEMINI_API_KEY` (required)
- `ACCESS_CODE` (required) – password typed in the app's settings
- `GEMINI_TEXT_MODEL` (default `gemini-3.5-flash`), `GEMINI_MODEL` (image, default `gemini-nano-banana-2.1`)
- `DAILY_LIMIT` (images/day, default 40), `DAILY_TEXT_LIMIT` (default 300)
