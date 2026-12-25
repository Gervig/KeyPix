import asyncio
import json
import logging
import os
import re
import shutil
from pathlib import Path
from typing import Callable

logger = logging.getLogger(__name__)


class BoardStateCorrupt(Exception):
    pass


_CONTEXT_AT_END = re.compile(r"\(([^()]*)\)\s*$")


def card_context(name: str) -> str:
    """The context of "Name (Context)": the last bracketed part, without nested brackets. "" if there is none."""
    match = _CONTEXT_AT_END.search(name)
    return match.group(1).strip() if match else ""


def clean_context(text: str) -> str:
    """A typed context: spaces collapsed, one pair of wrapping brackets accepted ("(Zelda)" -> "Zelda")."""
    cleaned = " ".join(text.split())
    if cleaned.startswith("(") and cleaned.endswith(")"):
        cleaned = cleaned[1:-1].strip()
    return cleaned


def with_context(name: str, context: str) -> str:
    """"Link (Zelda)" + "TLoZ" -> "Link (TLoZ)"; the part before the context is kept as it is."""
    match = _CONTEXT_AT_END.search(name)
    base = name[: match.start()].rstrip() if match else name.rstrip()
    return f"{base} ({context})" if base else f"({context})"


class BoardStore:
    def __init__(
        self,
        path: Path,
        seed_loader: Callable[[], tuple[list[list[str]], list[str]]],
    ) -> None:
        self.path = path
        self.seed_loader = seed_loader
        self._lock = asyncio.Lock()

    def _validate(self, state: object) -> dict:
        if not isinstance(state, dict):
            raise BoardStateCorrupt("Board state must be a JSON object")
        if state.get("version") != 1:
            raise BoardStateCorrupt("Unsupported board state version")
        revision = state.get("revision")
        grid = state.get("grid")
        todos = state.get("todos")
        if not isinstance(revision, int) or isinstance(revision, bool) or revision < 1:
            raise BoardStateCorrupt("Board state has an invalid revision")
        if not isinstance(grid, list) or not grid or not all(isinstance(row, list) for row in grid):
            raise BoardStateCorrupt("Board state has an invalid grid")
        size = len(grid)
        if len(grid) != size or any(len(row) != size for row in grid):
            raise BoardStateCorrupt("Board state grid must be square")
        if any(not isinstance(name, str) for row in grid for name in row):
            raise BoardStateCorrupt("Board state grid names must be strings")
        if not isinstance(todos, list) or any(not isinstance(name, str) for name in todos):
            raise BoardStateCorrupt("Board state TODOs must be a string list")
        return state

    async def read(self) -> dict:
        async with self._lock:
            return self._read_unlocked()

    def _read_unlocked(self) -> dict:
        if not self.path.exists():
            try:
                grid, todos = self.seed_loader()
            except Exception as exc:
                logger.exception("Could not seed board state")
                raise exc
            state = {"version": 1, "revision": 1, "grid": grid, "todos": todos}
            self._validate(state)
            self.path.parent.mkdir(parents=True, exist_ok=True)
            self._write_unlocked(state)
            return state
        try:
            state = json.loads(self.path.read_text(encoding="utf-8"))
            return self._validate(state)
        except (OSError, json.JSONDecodeError) as exc:
            logger.exception("Could not read board state file: %s", self.path)
            raise BoardStateCorrupt("Board state file is corrupt") from exc

    def _write_unlocked(self, state: dict) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        temp_path = self.path.with_name(f".{self.path.name}.{os.getpid()}.tmp")
        backup_path = self.path.with_name(f"{self.path.name}.bak")
        temp_path.write_text(
            json.dumps(state, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        if self.path.exists():
            backup_temp = self.path.with_name(f".{backup_path.name}.{os.getpid()}.tmp")
            shutil.copy2(self.path, backup_temp)
            os.replace(backup_temp, backup_path)
        os.replace(temp_path, self.path)

    async def mutate_layout(self, grid: list[list[str]], todos: list[str], base_revision: int):
        async with self._lock:
            state = self._read_unlocked()
            return self._mutate_layout_unlocked(state, grid, todos, base_revision)

    def _mutate_layout_unlocked(self, state: dict, grid: list[list[str]], todos: list[str], base_revision: int):
        if base_revision != state["revision"]:
            return None, "stale", state
        size = len(state["grid"])
        if not isinstance(grid, list) or len(grid) != size or any(not isinstance(row, list) or len(row) != size for row in grid):
            return None, "shape", state
        if any(not isinstance(name, str) for row in grid for name in row):
            return None, "shape", state
        if not isinstance(todos, list) or any(not isinstance(name, str) for name in todos):
            return None, "cards", state

        def names(values):
            return [name for name in values if name]

        old_names = names([name for row in state["grid"] for name in row]) + names(state["todos"])
        new_names = names([name for row in grid for name in row]) + names(todos)
        def multiset(values):
            return {name: values.count(name) for name in set(values)}
        if multiset(old_names) != multiset(new_names):
            return None, "cards", state

        next_state = {
            "version": 1,
            "revision": state["revision"] + 1,
            "grid": [row[:] for row in grid],
            "todos": todos[:],
        }
        self._validate(next_state)
        self._write_unlocked(next_state)
        return next_state, None, None

    async def add_todo(self, name: str):
        async with self._lock:
            state = self._read_unlocked()
            trimmed = name.strip()
            if not trimmed:
                return None, "blank", state
            folded = trimmed.casefold()
            existing = [item for row in state["grid"] for item in row if item] + state["todos"]
            if any(item.casefold() == folded for item in existing):
                return None, "duplicate", state
            next_state = {
                "version": 1,
                "revision": state["revision"] + 1,
                "grid": [row[:] for row in state["grid"]],
                "todos": [trimmed, *state["todos"]],
            }
            self._write_unlocked(next_state)
            return next_state, None, None

    async def delete_todo(self, name: str):
        async with self._lock:
            state = self._read_unlocked()
            index = next((i for i, item in enumerate(state["todos"]) if item == name), None)
            if index is None:
                on_board = any(name in row for row in state["grid"])
                if on_board:
                    return None, "board", state
                return None, "unknown", state
            next_todos = state["todos"][:]
            next_todos.pop(index)
            next_state = {
                "version": 1,
                "revision": state["revision"] + 1,
                "grid": [row[:] for row in state["grid"]],
                "todos": next_todos,
            }
            self._write_unlocked(next_state)
            return next_state, None, None

    async def rename_card(self, name: str, new_name: str):
        """Rename one card in place (board slot or TODO list), keeping its position."""
        async with self._lock:
            state = self._read_unlocked()
            trimmed = " ".join(new_name.split())
            if not trimmed:
                return None, "blank", state
            grid = [row[:] for row in state["grid"]]
            todos = state["todos"][:]
            spot = None
            for r, row in enumerate(grid):
                for c, item in enumerate(row):
                    if item == name:
                        spot = ("grid", r, c)
            if spot is None:
                for i, item in enumerate(todos):
                    if item == name:
                        spot = ("todo", i, 0)
            if spot is None:
                return None, "unknown", state
            if trimmed == name:
                return state, None, None
            folded = trimmed.casefold()
            others = [item for row in grid for item in row if item and item != name] + [item for item in todos if item != name]
            if any(item.casefold() == folded for item in others):
                return None, "duplicate", state
            if spot[0] == "grid":
                grid[spot[1]][spot[2]] = trimmed
            else:
                todos[spot[1]] = trimmed
            next_state = {
                "version": 1,
                "revision": state["revision"] + 1,
                "grid": grid,
                "todos": todos,
            }
            self._write_unlocked(next_state)
            return next_state, None, None

    async def rename_context(self, old_context: str, new_context: str):
        """Give every card of one context group (board slots and TODOs) a new context, keeping positions.

        Returns (state, None, renames) with renames = [(old name, new name), ...] on success, otherwise
        (None, reason, details) where reason is "blank", "brackets", "unknown" or "duplicate"."""
        async with self._lock:
            state = self._read_unlocked()
            old = " ".join(old_context.split())
            new = clean_context(new_context)
            if not old or not new:
                return None, "blank", state
            if "(" in new or ")" in new:
                return None, "brackets", state
            grid = [row[:] for row in state["grid"]]
            todos = state["todos"][:]
            members = [name for name in [item for row in grid for item in row] + todos if name and card_context(name) == old]
            if not members:
                return None, "unknown", state
            if new == old:
                return state, None, []
            renames = {name: with_context(name, new) for name in members}
            moving = set(renames)
            others = [item.casefold() for item in [i for row in grid for i in row] + todos if item and item not in moving]
            targets = [value.casefold() for value in renames.values()]
            clashes = sorted({value for value in renames.values() if value.casefold() in others or targets.count(value.casefold()) > 1})
            if clashes:
                return None, "duplicate", clashes
            next_state = {
                "version": 1,
                "revision": state["revision"] + 1,
                "grid": [[renames.get(item, item) for item in row] for row in grid],
                "todos": [renames.get(item, item) for item in todos],
            }
            self._write_unlocked(next_state)
            return next_state, None, list(renames.items())
