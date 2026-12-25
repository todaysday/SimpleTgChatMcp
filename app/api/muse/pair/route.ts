import { secureEquals } from '@/lib/bridge-config';
import { installPairing } from '@/lib/muse';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const reply = (status: number, message: string) => Response.json({ message }, { status, headers: { 'Cache-Control': 'no-store' } });

export async function POST(req: Request) {
  const key = process.env.MUSE_SETUP_KEY;
  if (!key || key.length < 32) return reply(404, 'Pairing import is disabled.');
  if (!secureEquals(req.headers.get('Authorization'), `Bearer ${key}`)) return reply(401, 'Invalid setup key.');
  // An explicit same-origin JSON POST with an independent secret, never a cookie or URL parameter.
  if (!req.headers.get('Content-Type')?.startsWith('application/json')) return reply(415, 'Expected JSON.');
  const limit = 24_000;
  if (Number(req.headers.get('Content-Length')) > limit || !req.body) return reply(413, 'Pairing file too large.');
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) { await reader.cancel(); return reply(413, 'Pairing file too large.'); }
      chunks.push(value);
    }
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const pairing = body?.pairing;
    if (!pairing || typeof pairing.node_id !== 'string' || !/^[a-z]+-[a-f0-9]{6}$/i.test(pairing.node_id) || typeof pairing.refresh_token !== 'string' || !pairing.refresh_token || pairing.refresh_token.length > 16_384) return reply(400, 'Invalid Gadget pairing file.');
    const result = await installPairing(pairing, body.replace === true);
    if (result === 'paired') return reply(200, 'Gadget refreshed and saved. Test it by sending a Telegram message.');
    if (result === 'exists') return reply(409, 'A pairing already exists. Explicitly confirm replacement to proceed.');
    if (result === 'busy') return reply(409, 'A delivery or pairing is in progress. Try again later.');
    return reply(422, 'Meta rejected the Gadget credential. Enroll a new dedicated Gadget.');
  } catch {
    // The refresh may have rotated even if an acknowledgement is lost.
    return reply(502, 'Could not verify/save the Gadget. Do not retry a possibly rotated key; enroll a fresh Gadget if needed.');
  }
}
