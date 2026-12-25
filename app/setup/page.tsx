'use client';

import { useState, type FormEvent } from 'react';

export default function Setup() {
  const [key, setKey] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [fileVersion, setFileVersion] = useState(0);
  const [replace, setReplace] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || busy) return;
    if (file.size > 24_000) { setStatus('The pairing file is too large.'); return; }
    setBusy(true); setStatus('');
    try {
      const pairing = JSON.parse(await file.text());
      if (typeof pairing?.node_id !== 'string' || typeof pairing?.refresh_token !== 'string') throw new Error();
      const result = await fetch('/api/muse/pair', {
        method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        // Only device-scoped fields are submitted, even for an exported SDK file.
        body: JSON.stringify({ pairing: { node_id: pairing.node_id, refresh_token: pairing.refresh_token }, replace }),
      });
      const data = await result.json();
      setStatus(data.message || 'Unexpected response');
      if (result.ok) { setKey(''); setFile(null); setFileVersion(v => v + 1); setReplace(false); }
    } catch { setStatus('Unable to import. Check the Gadget JSON and network; if a refresh was attempted, the key may have rotated.'); }
    finally { setBusy(false); }
  }
  return <main className="container" style={{maxWidth: 640, paddingBlock: 40}}>
    <h1>Connect Muse Gadget</h1>
    <p className="section-sub">Import a dedicated Gadget credential. Never enter your Meta account password or login code here.</p>
    <form className="builder-card" onSubmit={submit}>
      <div className="field"><label htmlFor="setup-key">Render setup key</label>
        <input id="setup-key" type="password" value={key} onChange={e => setKey(e.target.value)} autoComplete="off" minLength={32} required /></div>
      <div className="field"><label htmlFor="pairing-file">Gadget pairing JSON</label>
        <input key={fileVersion} id="pairing-file" type="file" accept="application/json,.json" onChange={e => setFile(e.target.files?.[0] ?? null)} required />
        {file && <small>{file.name}</small>}</div>
      <label><input type="checkbox" checked={replace} onChange={e => setReplace(e.target.checked)} /> Replace an existing Gadget pairing</label>
      <button className="btn btn-primary" type="submit" disabled={busy || !file || key.length < 32}>{busy ? 'Connecting…' : 'Connect Gadget'}</button>
      {status && <p role="status">{status}</p>}
    </form>
    <p><a href="https://github.com/todaysday/SimpleTgChatMcp/blob/master/MUSE-SETUP.md">Enrollment and deployment instructions</a></p>
  </main>;
}
