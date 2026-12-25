'use client';

import { useState, useEffect, type FormEvent } from 'react';

type Enrollment = { id?: string; stage?: string; prompt?: string; methods?: string[]; error?: string };
function WebEnrollment() {
  const [key, setKey] = useState('');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [method, setMethod] = useState('0');
  const [state, setState] = useState<Enrollment>({stage:'idle'});
  const [busy, setBusy] = useState(false);
  async function request(body: object): Promise<Enrollment> {
    const res = await fetch('/api/muse/enroll', {method:'POST', headers:{Authorization:`Bearer ${key}`, 'Content-Type':'application/json'}, body:JSON.stringify(body)});
    return await res.json();
  }
  useEffect(() => {
    if (state.stage !== 'working' || !state.id) return;
    const controller = new AbortController();
    const timer = setInterval(async () => {
      try {
        const res = await fetch('/api/muse/enroll', {method:'POST', headers:{Authorization:`Bearer ${key}`, 'Content-Type':'application/json'}, body:JSON.stringify({action:'status',id:state.id}), signal:controller.signal});
        const next = await res.json() as Enrollment;
        if (!controller.signal.aborted) setState(next);
      } catch { if (!controller.signal.aborted) setState({stage:'failed',error:'Connection lost. Try again.'}); }
    }, 1500);
    return () => {clearInterval(timer);controller.abort();};
  }, [state.stage,state.id,key]);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); if (busy) return; setBusy(true);
    try {
      const next = await request(state.stage === 'code' || state.stage === 'method' ? {action:'answer',id:state.id,value:state.stage === 'code' ? code : Number(method)} : {action:'start',contact:email});
      setState(next); setCode('');
    } catch { setState({stage:'failed',error:'Unable to reach enrollment service.'}); }
    finally {setBusy(false);}
  }
  const waiting = state.stage === 'working' || state.stage === 'code' || state.stage === 'method';
  return <section style={{marginBlock:24}}><h2>Pair with Muse (experimental)</h2>
    <p>Optional OTP-only enrollment on your own Render service. Requires the administrator to enable it; no password is requested. Account tokens are not stored. Use only your own Muse account.</p>
    <form className="builder-card" onSubmit={submit}>
      <div className="field"><label htmlFor="enroll-key">Render setup key</label><input id="enroll-key" type="password" value={key} onChange={e=>setKey(e.target.value)} disabled={waiting} minLength={32} required autoComplete="off" /></div>
      <div className="field"><label htmlFor="enroll-email">Muse account email</label><input id="enroll-email" type="email" value={email} onChange={e=>setEmail(e.target.value)} disabled={waiting} required autoComplete="email" /></div>
      {state.stage === 'code' && <div className="field"><label htmlFor="enroll-code">{state.prompt || 'Verification code'}</label><input id="enroll-code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={e=>setCode(e.target.value)} required /></div>}
      {state.stage === 'method' && <div className="field"><label htmlFor="enroll-method">Second factor</label><select id="enroll-method" value={method} onChange={e=>setMethod(e.target.value)}>{state.methods?.map((m,i)=><option key={i} value={i}>{m}</option>)}</select></div>}
      <button type="submit" className="btn btn-primary" disabled={busy || state.stage==='working' || state.stage==='paired' || key.length<32}>{state.stage==='code'||state.stage==='method'?'Confirm':state.stage==='working'?'Connecting…':state.stage==='paired'?'Connected':'Connect Muse'}</button>
      {state.error && <p role="alert">{state.error}</p>}{state.stage==='paired' && <p role="status">Gadget paired and saved in Redis.</p>}
    </form></section>;
}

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
    <WebEnrollment />
    <h2>Import existing Gadget JSON</h2>
    <p className="section-sub">Import only a dedicated Gadget credential. Never enter your account password.</p>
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

