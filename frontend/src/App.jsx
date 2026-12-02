import { useState } from 'react';

const API_URL = (import.meta.env.VITE_API_URL || 'http://localhost:3000').replace(/\/$/, '');

function App() {
  const [longUrl, setLongUrl] = useState('');
  const [shortLink, setShortLink] = useState('');
  const [testLink, setTestLink] = useState('');
  const [copyStatus, setCopyStatus] = useState('Copy');
  const [destination, setDestination] = useState('');
  const [latency, setLatency] = useState(null);
  const [writeLatency, setWriteLatency] = useState(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [isWriting, setIsWriting] = useState(false);
  const [isReading, setIsReading] = useState(false);

  function clearMessage() { setError(''); setStatus(''); }

  async function handleShorten(event) {
    event.preventDefault();
    clearMessage();
    const url = longUrl.trim();
    if (!url) return setError('Paste a URL before shortening it.');
    try {
      const parsedUrl = new URL(url);
      if (!['http:', 'https:'].includes(parsedUrl.protocol)) throw new Error();
    } catch { return setError('Please enter a complete http:// or https:// URL.'); }

    setIsWriting(true);
    const startedAt = performance.now();
    try {
      const response = await fetch(`${API_URL}/write`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || `Write failed (${response.status}).`);
      if (!data.short_url) throw new Error('The backend did not return a short URL.');
      setShortLink(data.short_url);
      setTestLink(data.short_url);
      setDestination(url);
      setWriteLatency(Math.round(performance.now() - startedAt));
      setLatency(null);
      setStatus('Short link created. Click it or test the read path below.');
    } catch (requestError) { setError(requestError.message || 'Could not reach the backend.'); }
    finally { setIsWriting(false); }
  }

  async function handleRead() {
    clearMessage();
    setIsReading(true);
    const startedAt = performance.now();
    try {
      const response = await fetch(`${API_URL}/read`);
      const data = await response.json().catch(() => ({}));
      const elapsed = performance.now() - startedAt;
      if (!response.ok) throw new Error(data.error || `Read failed (${response.status}).`);
      setLatency(Math.round(elapsed));
      setDestination(data.long_url || data.value || 'The backend returned no destination.');
      setStatus('Read completed successfully.');
    } catch (requestError) { setError(requestError.message || 'Could not reach the backend.'); setLatency(null); }
    finally { setIsReading(false); }
  }

  async function handleTestPastedLink() {
    clearMessage();
    const candidate = testLink.trim();
    if (!candidate) {
      setError('Paste a short link to test it.');
      return;
    }

    let parsed;
    try {
      parsed = new URL(candidate);
      if (!parsed.pathname.startsWith('/r/')) throw new Error();
    } catch {
      setError('Paste a valid short link such as http://localhost/r/abc123.');
      return;
    }

    setIsReading(true);
    const startedAt = performance.now();
    try {
      const response = await fetch(parsed.toString(), { redirect: 'manual' });
      const elapsed = performance.now() - startedAt;
      if (response.status !== 301 && response.status !== 302) {
        throw new Error(`Short link returned HTTP ${response.status}.`);
      }

      setLatency(Math.round(elapsed));
      setDestination(response.headers.get('Location') || 'Redirect response received.');
      setStatus('Pasted short link tested successfully.');
    } catch (requestError) {
      setError(requestError.message || 'Could not test the pasted short link.');
      setLatency(null);
    } finally {
      setIsReading(false);
    }
  }

  async function handleCopy() {
    if (!shortLink) return;
    try {
      await navigator.clipboard.writeText(shortLink);
      setCopyStatus('Copied');
      window.setTimeout(() => setCopyStatus('Copy'), 1600);
    } catch {
      setError('Could not copy automatically. Select the link and copy it manually.');
    }
  }

  return (
    <main className="page-shell">
      <header className="hero">
        <div className="eyebrow"><span className="pulse-dot" /> Scalability Architecture Workshop</div>
        <h1>URL <span>Shortener</span></h1>
        <p className="hero-copy">A small, observable front door for the Express backend.</p>
        <div className="api-badge"><span>API</span> {API_URL}</div>
      </header>
      <section className="grid" aria-label="URL shortener controls">
        <article className="card">
          <div className="card-heading"><div className="step-number">01</div><div><h2>Create Short Link</h2><p>Generate a real six-character short code.</p></div></div>
          <form onSubmit={handleShorten}><label htmlFor="long-url">Long URL</label><div className="input-row"><input id="long-url" type="url" value={longUrl} onChange={(event) => setLongUrl(event.target.value)} placeholder="https://example.com/a-long-destination" /><button className="primary-button" type="submit" disabled={isWriting}>{isWriting ? 'Saving…' : 'Shorten'}</button></div></form>
          {shortLink && <div className="result-box"><span className="result-label">YOUR SHORT LINK</span><div className="short-link-row"><a href={shortLink} target="_blank" rel="noreferrer">{shortLink}</a><button className="copy-button" type="button" onClick={handleCopy}>{copyStatus}</button></div><div className="write-result-meta"><span>WRITE LATENCY</span><strong>{writeLatency} ms</strong></div><span className="result-note">Click to redirect or copy the link for testing</span></div>}
        </article>
        <article className="card read-card">
          <div className="card-heading"><div className="step-number">02</div><div><h2>Test Read / Redirect</h2><p>Measure the backend read path from this browser.</p></div></div>
          <button className="read-button" type="button" onClick={handleRead} disabled={isReading}>{isReading ? 'Testing…' : 'Test Read Path'}</button>
          <label htmlFor="test-link">Paste a short link</label>
          <div className="test-link-row"><input id="test-link" type="url" value={testLink} onChange={(event) => setTestLink(event.target.value)} placeholder="http://localhost/r/abc123" /><button className="secondary-button" type="button" onClick={handleTestPastedLink} disabled={isReading}>{isReading ? 'Testing…' : 'Test Link'}</button></div>
          <div className="metrics" aria-live="polite"><div className="latency"><span className="metric-label">LATENCY</span><strong>{latency === null ? '—' : latency}</strong><span className="unit">ms</span></div><div className="destination"><span className="metric-label">FINAL DESTINATION</span><span title={destination}>{destination || 'Run a test to see the destination'}</span></div></div>
        </article>
      </section>
      {(error || status) && <div className={`message ${error ? 'error' : 'success'}`} role={error ? 'alert' : 'status'}>{error || status}</div>}
      <footer>Requests go to <code>{API_URL}</code> · Open DevTools to inspect the network timing</footer>
    </main>
  );
}

export default App;
