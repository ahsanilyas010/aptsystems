// Product pictures in the CRM: how a stored picture is shown, and how a photo from a phone or a
// computer is made small enough to upload.

// Older products hold a path such as /products/KRK-001.jpg, a file inside the rider app.
const RIDER_APP = "https://rider.assorted.group";
export const pictureSrc = url => (url && url.startsWith("/") ? RIDER_APP + url : url || "");

const MAX_SIDE = 1000;
const TARGET_BYTES = 400 * 1024;

/** The size that fits inside max x max with the same shape. Never enlarges. */
export function fitWithin(w, h, max = MAX_SIDE) {
  const scale = Math.min(1, max / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)) };
}

function readImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("This photo could not be read. Use a JPG, PNG or WebP picture.")); };
    img.src = url;
  });
}

/**
 * Shrinks a photo and re-saves it as a JPEG, as a data: URL. Every picture goes through this, also
 * a small one, because it drops what the phone wrote into the file, such as where it was taken, and
 * the pictures are public.
 */
export async function preparePicture(file) {
  const img = await readImage(file);
  const { w, h } = fitWithin(img.naturalWidth, img.naturalHeight);
  const canvas = document.createElement("canvas");
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser cannot prepare the picture. Try another one.");
  ctx.fillStyle = "#ffffff"; // see-through areas become white, not black
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  let dataUrl = "";
  for (const quality of [0.85, 0.7, 0.55]) {
    dataUrl = canvas.toDataURL("image/jpeg", quality);
    if (dataUrl.length * 0.75 <= TARGET_BYTES) break;
  }
  if (!dataUrl.startsWith("data:image/jpeg")) throw new Error("This browser cannot prepare the picture. Try another one.");
  return dataUrl;
}

/** Only a new product has to have a picture, and only when riders would see it. */
export const pictureMissing = ({ isNew, active, hasPicture }) => Boolean(isNew && active && !hasPicture);
