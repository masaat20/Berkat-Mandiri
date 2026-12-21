// Cloudflare Pages Function: /api/sync
// Hubungkan D1 database binding bernama: DB

async function ensureSchema(db) {
  await db.prepare(
    `CREATE TABLE IF NOT EXISTS app_state (
      id TEXT PRIMARY KEY,
      data TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`
  ).run();
  await db.prepare(
    `CREATE TABLE IF NOT EXISTS backups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      day TEXT UNIQUE NOT NULL,
      data TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`
  ).run();
}

function jsonRes(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    }
  });
}

export async function onRequestGet({ request, env }) {
  try {
    if (!env || !env.DB) {
      return jsonRes({ ok: false, error: 'D1 binding DB belum dipasang di Cloudflare Pages Settings.' }, 500);
    }
    await ensureSchema(env.DB);
    const url = new URL(request.url);
    const action = url.searchParams.get('action') || '';

    if (action === 'ping') {
      return jsonRes({ ok: true, engine: 'cloudflare-d1' });
    }
    if (action === 'list') {
      const { results } = await env.DB
        .prepare('SELECT day AS id, day AS name, updated_at AS updated FROM backups ORDER BY day DESC LIMIT 30')
        .all();
      return jsonRes({
        ok: true,
        files: (results || []).map((r) => ({
          id: r.id,
          name: `berkat-mandiri-backup-${r.name}.json`,
          updated: String(r.updated || '').replace('T', ' ').slice(0, 16)
        }))
      });
    }
    if (action === 'get') {
      const day = url.searchParams.get('fileId') || '';
      const row = await env.DB.prepare('SELECT data FROM backups WHERE day = ?').bind(day).first();
      if (!row || !row.data) return jsonRes({ ok: false, error: 'Backup tidak ditemukan' }, 404);
      return new Response(row.data, {
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
      });
    }

    const row = await env.DB.prepare("SELECT data FROM app_state WHERE id = 'main'").first();
    if (!row || !row.data) return jsonRes({});
    return new Response(row.data, {
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
    });
  } catch (err) {
    return jsonRes({ ok: false, error: String(err && err.message || err) }, 500);
  }
}

export async function onRequestPost({ request, env }) {
  try {
    if (!env || !env.DB) {
      return jsonRes({ ok: false, error: 'D1 binding DB belum dipasang di Cloudflare Pages Settings.' }, 500);
    }
    await ensureSchema(env.DB);
    const bodyText = await request.text();
    if (!bodyText || bodyText.length < 5) {
      return jsonRes({ ok: false, error: 'Payload kosong' }, 400);
    }
    let parsed;
    try { parsed = JSON.parse(bodyText); } catch (e) {
      return jsonRes({ ok: false, error: 'Format JSON tidak valid' }, 400);
    }
    const now = new Date().toISOString();
    const day = now.slice(0, 10);

    await env.DB.prepare(
      `INSERT INTO app_state (id, data, updated_at) VALUES ('main', ?, ?)
       ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`
    ).bind(bodyText, now).run();

    await env.DB.prepare(
      `INSERT INTO backups (day, data, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(day) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`
    ).bind(day, bodyText, now).run();

    return jsonRes({ ok: true, engine: 'cloudflare-d1', updatedAt: now, day });
  } catch (err) {
    return jsonRes({ ok: false, error: String(err && err.message || err) }, 500);
  }
}
