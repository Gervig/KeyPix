import { useState } from "react";

type TodoSectionProps = {
  todos: string[];
  images?: Record<string, unknown>;
  overrides?: Record<string, unknown>;
  selected?: number[];
  onOpen?: (name: string) => void;
  onAdd: (name: string) => void | Promise<void>;
  onRoll: () => void;
  variant?: "page" | "tray";
  renderCard: (fullName: string, index: number) => React.ReactNode;
};

export function TodoSection({
  todos,
  selected = [],
  onAdd,
  onRoll,
  variant = "page",
  renderCard,
}: TodoSectionProps) {
  const [newTodo, setNewTodo] = useState("");
  const [todoQuery, setTodoQuery] = useState("");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const value = newTodo.trim();
    if (!value) return;
    await onAdd(value);
    setNewTodo("");
  }

  const visibleTodos = variant === "page" && todoQuery.trim()
    ? todos.filter((name) => name.toLowerCase().includes(todoQuery.trim().toLowerCase()))
    : todos;

  return (
    <section className={variant === "tray" ? "todo-section todo-tray" : "todo-section"}>
      {variant === "page" ? (
        <div className="section-heading">
          <div>
            <p className="eyebrow">YOUR TODO LIST</p>
            <h2>Keep adding to the board.</h2>
          </div>
          <button onClick={onRoll}>Roll todos ↗</button>
        </div>
      ) : (
        <div className="todo-tray-heading">
          <p className="eyebrow">TODO</p>
          <strong>{todos.length} cards</strong>
        </div>
      )}
      <form className="todo-form" onSubmit={submit}>
        <input
          value={newTodo}
          onChange={(event) => setNewTodo(event.target.value)}
          placeholder="Add a new character, project, or idea..."
        />
        <button>Add todo</button>
        {variant === "page" && (
          <input
            className="todo-filter-input"
            value={todoQuery}
            onChange={(event) => setTodoQuery(event.target.value)}
            placeholder="Filter TODOs..."
            aria-label="Filter TODO cards"
          />
        )}
      </form>
      <div className={variant === "tray" ? "todo-tray-grid" : "todo-grid"}>
        {visibleTodos.map((fullName, index) =>
          variant === "tray"
            ? <div key={`${fullName}-${index}`}>{renderCard(fullName, index)}</div>
            : renderCard(fullName, index)
        )}
      </div>
    </section>
  );
}
