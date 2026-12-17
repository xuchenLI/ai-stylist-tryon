# ai-stylist-tryon

Private try-on page for the "我的AI穿搭" app. Upload a photo + outfit description, get an edited photo from Google's Gemini image model.

Env vars (set in Render):
- `GEMINI_API_KEY` (required) – from Google AI Studio, billing enabled
- `ACCESS_CODE` (required) – password typed on the page
- `GEMINI_MODEL` (optional, default `gemini-nano-banana-2.1`)
- `DAILY_LIMIT` (optional, default 40 images/day)

Run locally: `PORT=3000 GEMINI_API_KEY=... ACCESS_CODE=... npm start`
