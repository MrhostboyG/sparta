// Vercel Function: Sparta AI try-on
// Env: MAGIC_HOUR_API_KEY, KV_REST_API_URL, KV_REST_API_TOKEN (Upstash sets the KV ones)
const API = 'https://api.magichour.ai/v1';
const PER_PERSON = 3;   // try-ons per visitor per day
const SITE_TOTAL = 50;  // try-ons for the whole site per day
const send = (body, status = 200) => Response.json(body, { status });
const fail = err => { console.error(err.message); return send({ error: 'Try-on hocche na, ektu pore abar try korun.' }, 502); };

async function mh(path, body) {
  const r = await fetch(API + path, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${process.env.MAGIC_HOUR_API_KEY}`, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`Magic Hour ${r.status}: ${await r.text()}`);
  return r.json();
}

async function redis(...cmd) {
  const r = await fetch(process.env.KV_REST_API_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.KV_REST_API_TOKEN}` },
    body: JSON.stringify(cmd),
  });
  if (!r.ok) throw new Error(`Redis ${r.status}`);
  return (await r.json()).result;
}

async function count(key) {
  const n = await redis('INCR', key);
  if (n === 1) await redis('EXPIRE', key, 172800);
  return n;
}

export async function GET(req) {
  const id = new URL(req.url).searchParams.get('id') || '';
  if (!/^[\w-]+$/.test(id)) return send({ error: 'Bad id' }, 400);
  try {
    const p = await mh(`/image-projects/${id}`);
    return send({ status: p.status, image: p.downloads?.[0]?.url });
  } catch (err) { return fail(err); }
}

export async function POST(req) {
  const origin = req.headers.get('origin');
  if (!origin || new URL(origin).host !== req.headers.get('host')) return send({ error: 'Not allowed' }, 403);
  try {
    const form = await req.formData();
    const files = [form.get('person'), form.get('garment')];
    if (files.some(f => !f || typeof f === 'string' || f.type !== 'image/jpeg' || f.size > 2 * 1024 * 1024))
      return send({ error: 'Photo thik nai' }, 400);
    const type = form.get('type') === 'lower_body' ? 'lower_body' : 'upper_body';

    const day = new Date().toISOString().slice(0, 10);
    const ip = req.headers.get('x-real-ip') || 'unknown';
    if (await count(`${day}:${ip}`) > PER_PERSON || await count(`${day}:all`) > SITE_TOTAL)
      return send({ error: 'Ajker try-on limit shesh. Kal abar try korun.' }, 429);

    const { items } = await mh('/files/upload-urls', { items: files.map(() => ({ type: 'image', extension: 'jpg' })) });
    await Promise.all(items.map(async (it, i) => {
      const r = await fetch(it.upload_url, { method: 'PUT', body: await files[i].arrayBuffer() });
      if (!r.ok) throw new Error(`Upload ${r.status}`);
    }));
    const project = await mh('/ai-clothes-changer', {
      name: 'Sparta try-on',
      assets: { person_file_path: items[0].file_path, garment_file_path: items[1].file_path, garment_type: type },
    });
    return send({ id: project.id });
  } catch (err) { return fail(err); }
}
