"""User-created "Choose your fate" games, kept in Redis only (never written to the repo or to disk).

All games live in one hash, `fate:v1:games`, as id -> JSON. No expiry is set; Redis' own persistence (the compose file
enables appendonly) keeps them across restarts.
"""
import logging
import uuid
from typing import Any

from .models import FateGame, FateGameInput, FateSlot, cache_timestamp

logger = logging.getLogger(__name__)

GAMES_KEY = "fate:v1:games"
MAX_GAMES = 200


class FateStorageUnavailable(Exception):
    """Redis could not be reached or answered with an error."""


class FateLimitReached(Exception):
    pass


def clean_input(payload: FateGameInput) -> FateGameInput:
    """Collapse whitespace and reject blank titles/slot names that only look filled in."""
    title = " ".join(payload.title.split())
    slots = [FateSlot(name=" ".join(slot.name.split()), rank=slot.rank) for slot in payload.slots]
    if not title or any(not slot.name for slot in slots):
        raise ValueError("Title and slot names cannot be blank")
    return FateGameInput(title=title, description=payload.description.strip(), slots=slots)


def _text(raw: Any) -> str:
    return raw.decode("utf-8") if isinstance(raw, bytes) else raw


class FateStore:
    def __init__(self, redis: Any):
        self.redis = redis

    async def list_games(self) -> list[FateGame]:
        try:
            raw = await self.redis.hgetall(GAMES_KEY)
        except Exception as exc:
            logger.exception("fate_list_failed")
            raise FateStorageUnavailable from exc
        games: list[FateGame] = []
        for value in (raw or {}).values():
            try:
                games.append(FateGame.model_validate_json(_text(value)))
            except ValueError:
                logger.warning("fate_game_invalid_skipped")
        return sorted(games, key=lambda game: (game.created_at, game.id))

    async def get(self, game_id: str) -> FateGame | None:
        try:
            raw = await self.redis.hget(GAMES_KEY, game_id)
        except Exception as exc:
            logger.exception("fate_get_failed")
            raise FateStorageUnavailable from exc
        if raw is None:
            return None
        try:
            return FateGame.model_validate_json(_text(raw))
        except ValueError:
            return None

    async def create(self, payload: FateGameInput) -> FateGame:
        try:
            if await self.redis.hlen(GAMES_KEY) >= MAX_GAMES:
                raise FateLimitReached
            game = FateGame(id=uuid.uuid4().hex[:12], created_at=cache_timestamp(), **clean_input(payload).model_dump())
            await self.redis.hset(GAMES_KEY, game.id, game.model_dump_json())
        except FateLimitReached:
            raise
        except Exception as exc:
            logger.exception("fate_create_failed")
            raise FateStorageUnavailable from exc
        return game

    async def update(self, game_id: str, payload: FateGameInput) -> FateGame | None:
        existing = await self.get(game_id)
        if existing is None:
            return None
        game = FateGame(id=existing.id, created_at=existing.created_at, **clean_input(payload).model_dump())
        try:
            await self.redis.hset(GAMES_KEY, game.id, game.model_dump_json())
        except Exception as exc:
            logger.exception("fate_update_failed")
            raise FateStorageUnavailable from exc
        return game

    async def delete(self, game_id: str) -> bool:
        try:
            return bool(await self.redis.hdel(GAMES_KEY, game_id))
        except Exception as exc:
            logger.exception("fate_delete_failed")
            raise FateStorageUnavailable from exc
