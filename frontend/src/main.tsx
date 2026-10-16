import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";

type ImageResponse = {
  query: string; image_url: string; source_url?: string; title?: string;
  width?: number; height?: number; cached: boolean;
};
const API = import.meta.env.VITE_API_BASE_URL || "http://localhost:8000";

function App() {
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<ImageResponse | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  async function search(event: React.FormEvent) {
    event.preventDefault(); if (!query.trim()) return;
    setLoading(true); setError(""); setResult(null); setCopied(false);
    try {
      const response = await fetch(`${API}/api/v1/image?q=${encodeURIComponent(query)}`);
      if (!response.ok) { const body = await response.json().catch(() => ({})); throw new Error(body.detail || "Lookup failed"); }
      setResult(await response.json());
    } catch (err) { setError(err instanceof Error ? err.message : "Something went wrong"); }
    finally { setLoading(false); }
  }
  return <main>
    <header><span className="mark">K</span><span className="wordmark">KeyPix</span><span className="tag">IMAGE LOOKUP</span></header>
    <section className="hero"><p className="eyebrow">TEXT TO IMAGE</p><h1>Find the right image<br /><em>in a few words.</em></h1>
      <form onSubmit={search}><input value={query} onChange={e => setQuery(e.target.value)} maxLength={500} placeholder="Try “orange cat”..." aria-label="Image search query" /><button disabled={loading || !query.trim()}>{loading ? "Searching..." : "Search"} <span>→</span></button></form>
      {error && <p className="error">{error}</p>}
    </section>
    <section className="result" aria-live="polite">
      {!result && !loading && !error && <div className="empty"><span>✦</span><p>Your image will appear here</p><small>Search for anything to get started</small></div>}
      {loading && <div className="empty"><span className="spin">◌</span><p>Searching for your image...</p></div>}
      {result && <><div className="image-wrap"><img src={result.image_url} alt={result.title || result.query} onError={e => { e.currentTarget.style.display = "none"; setError("This image could not be loaded. Try another search."); }} /></div><div className="meta"><div><p className="title">{result.title || result.query}</p>{result.source_url && <a href={result.source_url} target="_blank" rel="noreferrer">View source ↗</a>}</div><div className="actions"><span className="badge">{result.cached ? "● CACHED" : "○ FRESH"}</span><button className="copy" onClick={() => { navigator.clipboard.writeText(result.image_url); setCopied(true); }}>{copied ? "Copied" : "Copy URL"}</button></div></div></>}
    </section>
    <footer><span>Powered by Redis cache</span><span>KeyPix / v1</span></footer>
  </main>
}
createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
