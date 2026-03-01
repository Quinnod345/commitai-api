export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });

  const { diff } = req.body || {};
  if (!diff || typeof diff !== 'string') {
    return res.status(400).json({ error: 'Missing "diff" field. Send { "diff": "your git diff output" }' });
  }
  if (diff.length > 50000) {
    return res.status(400).json({ error: 'Diff too large. Max 50,000 characters.' });
  }

  // Rate limiting by IP (in-memory, resets on cold start)
  const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  const apiKey = (req.headers['authorization'] || '').replace('Bearer ', '');
  
  if (!apiKey) {
    if (!global._rl) global._rl = {};
    const now = Date.now();
    const e = global._rl[ip];
    if (!e || now - e.t > 86400000) global._rl[ip] = { t: now, c: 0 };
    global._rl[ip].c++;
    if (global._rl[ip].c > 10) {
      return res.status(429).json({ error: 'Free tier limit reached (10/day).' });
    }
    res.setHeader('X-RateLimit-Remaining', 10 - global._rl[ip].c);
  }

  try {
    const r = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${process.env.OPENAI_API_KEY}`
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        messages: [
          {
            role: 'system',
            content: `You are a git commit message expert. Given a diff, write a perfect conventional commit message.
Rules:
- Use conventional commits format: type(scope): description
- Types: feat, fix, refactor, docs, style, test, chore, perf, ci, build
- Keep the subject line under 72 characters
- Add a body only if the change is complex
- Be specific about what changed
- No period at the end of the subject line
Return ONLY the commit message, nothing else.`
          },
          { role: 'user', content: diff.slice(0, 15000) }
        ],
        max_tokens: 200,
        temperature: 0.3
      })
    });

    const data = await r.json();
    if (!r.ok) {
      return res.status(502).json({ error: 'OpenAI error', detail: data.error?.message || JSON.stringify(data) });
    }

    const message = data.choices[0].message.content.trim();
    return res.status(200).json({ message });
  } catch (err) {
    return res.status(500).json({ error: 'Generation failed.', detail: err.message });
  }
}
