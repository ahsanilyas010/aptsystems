// Vercel Serverless Function: /api/product-image
// Stores one product picture in the public `product-images` bucket and returns its URL.
// The CRM then saves that URL on the product (products.image_url), which the rider app shows.
//
// Body: { image: "<base64 JPEG, PNG or WebP>" }. The browser shrinks the photo first
// (src/crm/product-picture.js); the checks here do not rely on that.
import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { authorizeCrmRequest } from "./_crm-auth.js";

export const BUCKET = "product-images";
export const MAX_BYTES = 2 * 1024 * 1024;

// Goes by the file's own first bytes, never by what the caller says it is.
export function sniffImage(buf) {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: "jpg", type: "image/jpeg" };
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { ext: "png", type: "image/png" };
  if (buf.toString("latin1", 0, 4) === "RIFF" && buf.toString("latin1", 8, 12) === "WEBP") return { ext: "webp", type: "image/webp" };
  return null;
}

function err(res, status, error) { return res.status(status).json({ success: false, error }); }

export default async function handler(req, res) {
  const caller = await authorizeCrmRequest(req, res);
  if (!caller) return;

  const image = req.body?.image;
  if (typeof image !== "string" || !image) return err(res, 400, "No picture was sent");
  if (image.length > Math.ceil(MAX_BYTES / 3) * 4) return err(res, 413, "The picture is too large (max 2 MB)");
  const buf = Buffer.from(image, "base64");
  const kind = sniffImage(buf);
  if (!kind) return err(res, 400, "Use a JPG, PNG or WebP picture");

  const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return err(res, 500, "Server is not configured");
  try {
    const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    // A new name every time: riders' phones keep a picture for days by its address, so a replaced
    // picture must have a new address to be seen.
    const path = `crm/${randomUUID()}.${kind.ext}`;
    const { error } = await db.storage.from(BUCKET).upload(path, buf, { contentType: kind.type, cacheControl: "31536000", upsert: false });
    if (error) throw error;
    return res.status(200).json({ success: true, data: { url: db.storage.from(BUCKET).getPublicUrl(path).data.publicUrl } });
  } catch (e) {
    console.error("[product-image]", e?.message || e);
    return err(res, 500, "Could not store the picture. Please try again.");
  }
}
