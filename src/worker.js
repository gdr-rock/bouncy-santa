import qrcode from "qrcode-generator";
import HTML from "./page.html";

// All API responses are uncached because scores and gallery entries change during the event.
const json = (data, status = 200) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
const error = (message, status = 400) => json({ error: message }, status);

async function token(secret) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode("utn-organizer:" + secret),
  );
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function isOrganizer(request, env) {
  return Boolean(env.ADMIN_PASSWORD) &&
    request.headers.get("authorization") === "Bearer " + await token(env.ADMIN_PASSWORD);
}

function validScore(name, score) {
  return typeof name === "string" && name.trim().length > 0 &&
    name.trim().length <= 60 && String(score).trim() !== "" &&
    Number.isInteger(Number(score)) && Number(score) >= 0 && Number(score) <= 250;
}

// Validate the score and optional capture before storing anything. If the SQL insert
// fails after uploading media, remove the orphaned object.
async function addEntry(request, env) {
  if (Number(request.headers.get("content-length")) > 12_000_000) {
    return error("Capture too large", 413);
  }
  const form = await request.formData();
  const name = form.get("name");
  const score = form.get("score");
  const file = form.get("media");
  if (!validScore(name, score)) return error("Enter a name and a score from 0 to 250");

  const id = crypto.randomUUID();
  let key = null;
  let mime = null;
  if (file instanceof File) {
    if (file.size > 10_000_000 || !["image/jpeg", "video/webm", "video/mp4"].includes(file.type)) {
      return error("Unsupported capture or file too large");
    }
    key = crypto.randomUUID();
    mime = file.type;
    await env.MEDIA.put(key, file.stream(), { httpMetadata: { contentType: mime } });
  }

  try {
    await env.DB.prepare("INSERT INTO entries VALUES (?,?,?,?,?,?)")
      .bind(id, name.trim(), Number(score), key, mime, Date.now()).run();
  } catch (exception) {
    if (key) await env.MEDIA.delete(key);
    throw exception;
  }
  return json({ id, media: key });
}

// The gallery download QR encodes a single capture's URL, not its binary payload.
function downloadQr(url) {
  const qr = qrcode(0, "L");
  qr.addData(url);
  qr.make();
  const n = qr.getModuleCount();
  let path = "";
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (qr.isDark(y, x)) path += "M" + (x + 4) + " " + (y + 4) + "h1v1h-1z";
    }
  }
  return new Response(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + (n + 8) + ' ' + (n + 8) +
    '" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="white"/><path d="' + path + '"/></svg>',
    { headers: { "Content-Type": "image/svg+xml" } },
  );
}

async function getCapture(url, kind, key, env) {
  const row = await env.DB.prepare("SELECT mime FROM entries WHERE media=?").bind(key).first();
  if (!row) return error("Capture not found", 404);
  if (kind === "qr") return downloadQr(url.origin + "/download/" + key);

  const object = await env.MEDIA.get(key);
  if (!object) return error("Capture not found", 404);
  const headers = {
    "Content-Type": row.mime,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  };
  if (kind === "download") {
    const extension = row.mime === "image/jpeg" ? "jpg" : row.mime === "video/mp4" ? "mp4" : "webm";
    headers["Content-Disposition"] = 'attachment; filename="UTN-bouncy-santa.' + extension + '"';
  }
  return new Response(object.body, { headers });
}

// Route browser requests to the original game UI or to the matching API action.
export default {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);
      const path = url.pathname;
      const method = request.method;

      if (path === "/" && method === "GET") {
        return new Response(HTML, {
          headers: { "Content-Type": "text/html;charset=utf-8", "Cache-Control": "no-store" },
        });
      }
      if (path === "/api/login" && method === "POST") {
        const body = await request.json();
        if (!env.ADMIN_PASSWORD || body.username !== "organizer" || body.password !== env.ADMIN_PASSWORD) {
          return error("Incorrect login", 401);
        }
        return json({ token: await token(env.ADMIN_PASSWORD) });
      }
      if (path === "/api/entries" && method === "GET") {
        const rows = await env.DB.prepare("SELECT * FROM entries ORDER BY score DESC,created ASC,id ASC").all();
        return json(rows.results);
      }
      if (path === "/api/entries" && method === "POST") return await addEntry(request, env);

      // Organizer-only mutations keep scores and stored media in sync.
      if (/^\/api\/entries\/[a-f0-9-]{36}\/media$/.test(path) && method === "DELETE") {
        if (!(await isOrganizer(request, env))) return error("Organizer login required", 401);
        const id = path.split("/")[3];
        const row = await env.DB.prepare("SELECT media FROM entries WHERE id=?").bind(id).first();
        await env.DB.prepare("UPDATE entries SET media=NULL,mime=NULL WHERE id=?").bind(id).run();
        if (row?.media) await env.MEDIA.delete(row.media);
        return json({ ok: true });
      }
      if (path.startsWith("/api/entries/") && ["PATCH", "DELETE"].includes(method)) {
        if (!(await isOrganizer(request, env))) return error("Organizer login required", 401);
        const id = path.split("/").pop();
        if (method === "PATCH") {
          const body = await request.json();
          if (!validScore(body.name, body.score)) return error("Invalid name or score");
          await env.DB.prepare("UPDATE entries SET name=?,score=? WHERE id=?")
            .bind(body.name.trim(), Number(body.score), id).run();
        } else {
          const row = await env.DB.prepare("SELECT media FROM entries WHERE id=?").bind(id).first();
          await env.DB.prepare("DELETE FROM entries WHERE id=?").bind(id).run();
          if (row?.media) await env.MEDIA.delete(row.media);
        }
        return json({ ok: true });
      }

      const mediaRoute = /^\/(media|download|qr)\/([a-f0-9-]{36})$/.exec(path);
      if (mediaRoute && method === "GET") return await getCapture(url, mediaRoute[1], mediaRoute[2], env);
      return error("Not found", 404);
    } catch (exception) {
      console.error(exception);
      return error("Something went wrong. Please try again.", 500);
    }
  },
};
