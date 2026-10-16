import { StrictMode, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";

type ImageResult = { image_url: string; thumbnail_url?: string; title?: string };
type BoardData = { grid: string[][]; todos: string[] };
type Result = { provider: string; title?: string; image_url?: string; thumbnail_url?: string; source_url?: string; local_path?: string };
type Comparison = { provider: string; results: Result[]; error?: string };
const API = import.meta.env.VITE_API_BASE_URL || "http://localhost:8000";

function App() {
  const [page, setPage] = useState<"board" | "compare">("board");
  return <main>
    <header><button className="brand" onClick={() => setPage("board")}><span className="mark">K</span><span className="wordmark">KeyPix</span></button><nav><button className={page === "board" ? "active" : ""} onClick={() => setPage("board")}>Grid board</button><button className={page === "compare" ? "active" : ""} onClick={() => setPage("compare")}>Search lab</button></nav></header>
    {page === "board" ? <Board /> : <Comparison />}
  </main>;
}

function Board() {
  const [board, setBoard] = useState<BoardData | null>(null);
  const [images, setImages] = useState<Record<string, ImageResult | null>>({});
  const [randomCount, setRandomCount] = useState(12);
  const [selected, setSelected] = useState<number[]>([]);
  const [todoSelected, setTodoSelected] = useState<number[]>([]);
  const [newTodo, setNewTodo] = useState("");
  const [loading, setLoading] = useState(true);
  const todos = useMemo(() => {
    const saved = localStorage.getItem("keypix-todos");
    return board ? [...board.todos, ...(saved ? JSON.parse(saved) : [])] : [];
  }, [board]);

  useEffect(() => {
    fetch(`${API}/api/v1/board`).then((response) => response.json()).then(setBoard).catch(() => setLoading(false));
  }, []);
  useEffect(() => {
    if (!board) return;
    const queries = [...board.grid.flat(), ...todos].filter(Boolean);
    fetch(`${API}/api/v1/images`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ queries }) })
      .then((response) => response.json()).then((body) => setImages(body.results || {})).finally(() => setLoading(false));
  }, [board, todos.length]);

  function choose(count: number, total: number) {
    const indexes = Array.from({ length: total }, (_, index) => index);
    for (let index = indexes.length - 1; index > 0; index -= 1) {
      const swap = Math.floor(Math.random() * (index + 1));
      [indexes[index], indexes[swap]] = [indexes[swap], indexes[index]];
    }
    return indexes.slice(0, Math.min(count, total)).sort((a, b) => a - b);
  }
  function addTodo(event: React.FormEvent) {
    event.preventDefault();
    const value = newTodo.trim();
    if (!value) return;
    const saved = JSON.parse(localStorage.getItem("keypix-todos") || "[]");
    localStorage.setItem("keypix-todos", JSON.stringify([...saved, value]));
    setNewTodo("");
    setBoard((current) => current ? { ...current } : current);
  }
  function diamondRows(grid: string[][]) {
    const rows: string[][] = [];
    for (let diagonal = 0; diagonal < 20; diagonal += 1) {
      const row: string[] = [];
      for (let sourceRow = 19; sourceRow >= 19 - diagonal; sourceRow -= 1) {
        const sourceColumn = 19 - (diagonal - (19 - sourceRow));
        row.push(grid[sourceRow][sourceColumn]);
      }
      rows.push(row);
    }
    for (let diagonal = 18; diagonal >= 0; diagonal -= 1) {
      const row: string[] = [];
      for (let sourceRow = 19; sourceRow >= 19 - diagonal; sourceRow -= 1) {
        const sourceColumn = 19 - (diagonal - (19 - sourceRow));
        row.push(grid[sourceRow][sourceColumn]);
      }
      rows.push(row);
    }
    return rows;
  }
  if (!board) return <section className="board-page"><p>{loading ? "Loading board..." : "Could not load the board."}</p></section>;
  const cells = board.grid.flat();
  const mainRows = diamondRows(board.grid);
  const selectedNames = selected.map((index) => cells[index]);
  return <section className="board-page">
    <div className="page-heading"><div><p className="eyebrow">DIAMOND BOARD</p><h1>Pick your <em>next obsession.</em></h1><p className="intro">A 20 × 20 board seeded from the tier-list workbook. T20 is the top corner.</p></div><div className="controls"><label>Random cells <input type="number" min="1" max={cells.length} value={randomCount} onChange={(event) => setRandomCount(Number(event.target.value))} /></label><button onClick={() => setSelected(choose(randomCount, cells.length))}>Roll selection ↗</button></div></div>
    {selected.length > 0 && <section className="selection-section"><div className="section-heading"><div><p className="eyebrow">RANDOM SELECTION</p><h2>{selected.length} cells copied to their own list.</h2></div><button onClick={() => setSelected(choose(randomCount, cells.length))}>Roll again ↗</button></div><div className="selection-list">{selectedNames.map((name, index) => <div className="selection-item" key={`${name}-${index}`}><span className="selection-number">RANDOM #{index + 1}</span><Cell name={name} image={images[name]} selected /></div>)}</div></section>}
    <div className="board-label"><span>FULL BOARD · 400 CELLS</span><span>TOP CORNER = T20</span></div>
    <DiamondGrid rows={mainRows} images={images} highlighted={selectedNames} />
    <section className="todo-section"><div className="section-heading"><div><p className="eyebrow">YOUR TODO LIST</p><h2>Keep adding to the board.</h2></div><button onClick={() => setTodoSelected(choose(randomCount, todos.length))}>Roll todos ↗</button></div><form className="todo-form" onSubmit={addTodo}><input value={newTodo} onChange={(event) => setNewTodo(event.target.value)} placeholder="Add a new character, project, or idea..." /><button>Add todo</button></form><div className="todo-grid">{todos.map((name, index) => <Cell key={`${name}-${index}`} name={name} image={images[name]} selected={todoSelected.includes(index)} />)}</div></section>
  </section>;
}

function DiamondGrid({ rows, images, highlighted }: { rows: string[][]; images: Record<string, ImageResult | null>; highlighted: string[] }) {
  let cellIndex = 0;
  return <div className="diamond-stage"><div className="diamond-grid">{rows.map((row, rowIndex) => <div className="diamond-row" key={rowIndex}>{row.map((name) => { const index = cellIndex; cellIndex += 1; return <Cell key={`${name}-${index}`} name={name} image={images[name]} selected={Boolean(name) && highlighted.includes(name)} />; })}</div>)}</div></div>;
}

function Cell({ name, image, selected }: { name: string; image?: ImageResult | null; selected: boolean }) {
  return <div className={`cell ${selected ? "selected" : ""}`} title={name}>{(image?.thumbnail_url || image?.image_url) && <img src={image.thumbnail_url || image.image_url} alt="" loading="lazy" />}<span>{name}</span>{selected && <b>★</b>}</div>;
}

function Comparison() {
  const [query, setQuery] = useState(""); const [limit, setLimit] = useState(10); const [groups, setGroups] = useState<Comparison[]>([]); const [loading, setLoading] = useState(false);
  async function compare(event: React.FormEvent) { event.preventDefault(); if (!query.trim()) return; setLoading(true); setGroups([]); try { const response = await fetch(`${API}/api/v1/compare?q=${encodeURIComponent(query)}&limit=${limit}`); setGroups(await response.json()); } finally { setLoading(false); } }
  return <section className="compare-page"><p className="eyebrow">PROVIDER COMPARISON</p><h1>Search lab <em>side by side.</em></h1><form onSubmit={compare} className="compare-form"><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Try “orange cat”..." /><select value={limit} onChange={(event) => setLimit(Number(event.target.value))}>{[5, 10, 20].map((value) => <option key={value}>{value}</option>)}</select><button>{loading ? "Searching..." : "Compare"} →</button></form><div className="comparison">{groups.map((group) => <article className="provider" key={group.provider}><h2>{group.provider}</h2><p>{group.error || `${group.results.length} results`}</p><div className="result-grid">{group.results.map((result, index) => <img key={index} src={result.local_path ? `${API}${result.local_path}` : result.thumbnail_url || result.image_url} alt={result.title || ""} />)}</div></article>)}</div></section>;
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
