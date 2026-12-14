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

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const value = newTodo.trim();
    if (!value) return;
    await onAdd(value);
    setNewTodo("");
  }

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
      </form>
      <div className={variant === "tray" ? "todo-tray-grid" : "todo-grid"}>
        {todos.map((fullName, index) => <div key={`${fullName}-${index}`}>{renderCard(fullName, index)}</div>)}
      </div>
    </section>
  );
}
