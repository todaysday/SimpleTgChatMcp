import { secureEquals } from '@/lib/bridge-config';
import { installPairing } from '@/lib/muse';
import { redis, prefix } from '@/lib/redis';
import { enrollDevice } from '../../../../scripts/muse-enroll.mjs';
import { createWebEnrollment } from '../../../../lib/web-enrollment.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const session = createWebEnrollment({ enroll: enrollDevice, install: installPairing });
const reply = (body: object, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export async function POST(req: Request) {
  if (process.env.MUSE_WEB_ENROLL_ENABLED !== '1') return reply({error:'Web enrollment is disabled.'}, 404);
  const key = process.env.MUSE_SETUP_KEY || '';
  const temporary = process.env.MUSE_ENROLL_KEY || '';
  const auth = req.headers.get('Authorization');
  const permanentAllowed = key.length >= 32 && secureEquals(auth, `Bearer ${key}`);
  const temporaryAllowed = temporary.length >= 32 && Date.now() < Number(process.env.MUSE_ENROLL_KEY_EXPIRES_AT) && secureEquals(auth, `Bearer ${temporary}`);
  if (!permanentAllowed && !temporaryAllowed) return reply({error:'Invalid setup key.'}, 401);
  if (!req.headers.get('Content-Type')?.startsWith('application/json')) return reply({error:'Expected JSON.'}, 415);
  let body;
  try { const raw = await req.text(); if (raw.length > 2048) return reply({error:'Request too large.'}, 413); body = JSON.parse(raw); } catch { return reply({error:'Invalid JSON.'}, 400); }
  if (body?.action === 'start') {
    if (typeof body.contact !== 'string' || body.contact.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.contact)) return reply({error:'Enter your Muse account email.'}, 400);
    const sdk = process.env.MUSE_SDK_TOKEN || '';
    if (!sdk.startsWith('mgst_')) return reply({error:'Configure MUSE_SDK_TOKEN first.'}, 503);
    try {
      if (!/^[0-9a-f]{64}$/i.test(process.env.CREDENTIAL_ENCRYPTION_KEY || '')) throw new Error();
      if (await redis('GET', prefix + 'pairing') || process.env.MUSE_PAIRING_JSON) return reply({error:'A Gadget is already configured. Use the explicit JSON replacement workflow if necessary.'}, 409);
    } catch { return reply({error:'Configure a working Upstash Redis database before enrollment.'}, 503); }
    const state = session.start(body.contact, sdk);
    return reply(state, "conflict" in state && state.conflict ? 409 : 202);
  }
  if (typeof body?.id !== 'string') return reply({error:'Enrollment ID required.'}, 400);
  if (body.action === 'status') return reply(session.status(body.id));
  if (body.action === 'answer') {
    const result = session.answer(body.id, body.value);
    return result ? reply(result, 202) : reply({error:'Invalid or expired enrollment step.'}, 409);
  }
  return reply({error:'Invalid action.'}, 400);
}
