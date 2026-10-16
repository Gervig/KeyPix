import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";

type Result = {
  provider: string;
  title?: string;
  image_url?: string;
  thumbnail_url?: string;
  source_url?: string;
  local_path?: string;
  width?: number;
  height?: number;
};
type Comparison = { provider: string; results: Result[]; error?: string };
const API = import.meta.env.VITE_API_BASE_URL || "http://localhost:8000";
const labels: Record<string, string> = {
  ddgs: "DDGS",
  icrawler_google: "icrawler · Google",
  icrawler_bing: "icrawler · Bing",
};

function App() {
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(10);
  const [groups, setGroups] = useState<Comparison[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function compare(event: React.FormEvent) {
    event.preventDefault();
    if (!query.trim()) return;
    setLoading(true);
    setError("");
    setGroups([]);
    try {
      const response = await fetch(
        `${API}/api/v1/compare?q=${encodeURIComponent(query)}&limit=${limit}`,
      );
      if (!response.ok) throw new Error("Comparison request failed");
      setGroups(await response.json());
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Something went wrong");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main>
      <header><span className="mark">K</span><span className="wordmark">KeyPix</span><span className="tag">SEARCH LAB</span></header>
      <section className="hero">
        <p className="eyebrow">PROVIDER COMPARISON</p>
        <h1>Find the best image<br /><em>for any idea.</em></h1>
        <p className="intro">Run the same query through DDGS, Google Images, and Bing Images side by side.</p>
        <form onSubmit={compare}>
          <input value={query} onChange={(event) => setQuery(event.target.value)} maxLength={500} placeholder="Try “Elden Ring Malenia concept art”..." aria-label="Image search query" />
          <select value={limit} onChange={(event) => setLimit(Number(event.target.value))} aria-label="Result limit">
            {[5, 10, 20].map((value) => <option key={value} value={value}>{value} results</option>)}
          </select>
          <button disabled={loading || !query.trim()}>{loading ? "Searching..." : "Compare"} <span>→</span></button>
        </form>
        {error && <p className="error">{error}</p>}
      </section>
      <section className="comparison" aria-live="polite">
        {!groups.length && !loading && <div className="empty"><span>✦</span><p>Enter a query to compare providers</p><small>Results are not cached and icrawler files stay local</small></div>}
        {loading && <div className="empty"><span className="spin">◌</span><p>Running providers concurrently...</p></div>}
        {groups.map((group) => <ProviderColumn key={group.provider} group={group} />)}
      </section>
      <footer><span>DDGS returns remote URLs · icrawler downloads locally</span><span>KeyPix / comparison lab</span></footer>
    </main>
  );
}

function ProviderColumn({ group }: { group: Comparison }) {
  return <article className="provider">
    <div className="provider-head"><div><p className="provider-name">{labels[group.provider] || group.provider}</p><span className="count">{group.error ? "Unavailable" : `${group.results.length} results`}</span></div><span className="dot" /></div>
    {group.error && <p className="provider-error">{group.error}</p>}
    <div className="grid">{group.results.map((result, index) => <ResultCard key={`${result.local_path || result.image_url}-${index}`} result={result} />)}</div>
  </article>;
}

function ResultCard({ result }: { result: Result }) {
  const image = result.local_path ? `${API}${result.local_path}` : result.thumbnail_url || result.image_url;
  return <div className="card">
    {image ? <img src={image} alt={result.title || "Search result"} loading="lazy" /> : <div className="no-image">No preview</div>}
    <div className="card-body"><p title={result.title}>{result.title || "Untitled result"}</p>
      {result.local_path ? <small>Local: {result.local_path}</small> : result.image_url && <a href={result.image_url} target="_blank" rel="noreferrer">Original image ↗</a>}
      {result.source_url && <a href={result.source_url} target="_blank" rel="noreferrer">Source page ↗</a>}
    </div>
  </div>;
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
