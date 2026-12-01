"""Hospital map loading, walkability grid and A* pathfinding.

The map lives in ``shared/hospital_map.json`` so the backend (which owns movement timing)
and the Phaser renderer (which only animates) always agree on geometry.
"""
from __future__ import annotations

import heapq
import json
from functools import lru_cache
from pathlib import Path
from typing import Iterable

from .config import settings

Tile = tuple[int, int]

# Furniture kinds that block walking. Beds, chairs and mats are passable (patients use them).
BLOCKING_FURNITURE = {"counter", "desk", "shelf", "bench", "scanner", "table", "sofa", "seats", "server"}


class HospitalMap:
    def __init__(self, data: dict):
        self.data = data
        self.cols: int = data["cols"]
        self.rows: int = data["rows"]
        self.rooms: dict[str, dict] = {room["id"]: room for room in data["rooms"]}
        self.spawn: Tile = tuple(data["spawn"])  # type: ignore[assignment]
        self.walkable = self._build_grid()

    # ---------- grid ----------
    def _build_grid(self) -> list[list[bool]]:
        grid = [[False] * self.cols for _ in range(self.rows)]

        def fill(x0: int, y0: int, x1: int, y1: int, value: bool) -> None:
            for y in range(max(0, y0), min(self.rows - 1, y1) + 1):
                for x in range(max(0, x0), min(self.cols - 1, x1) + 1):
                    grid[y][x] = value

        c = self.data["corridor"]
        fill(c["x0"], c["y0"], c["x1"], c["y1"], True)
        o = self.data["outside"]
        fill(o["x0"], o["y0"], o["x1"], o["y1"], True)
        for room in self.rooms.values():
            fill(room["x0"] + 1, room["y0"] + 1, room["x1"] - 1, room["y1"] - 1, True)
        for room in self.rooms.values():
            for f in room.get("furniture", []):
                if f["kind"] in BLOCKING_FURNITURE:
                    fill(f["x"], f["y"], f["x"] + f["w"] - 1, f["y"] + f["h"] - 1, False)
            for dx, dy in room.get("doors", []):
                grid[dy][dx] = True
        return grid

    def is_walkable(self, tile: Tile) -> bool:
        x, y = tile
        return 0 <= x < self.cols and 0 <= y < self.rows and self.walkable[y][x]

    # ---------- named spots ----------
    def spot(self, room_id: str, kind: str = "desk") -> Tile:
        room = self.rooms[room_id]
        return tuple(room["spots"][kind])  # type: ignore[return-value]

    def seat(self, room_id: str, index: int) -> Tile:
        room = self.rooms[room_id]
        seats = room.get("seats") or room.get("beds") or [room["spots"]["patient"]]
        return tuple(seats[index % len(seats)])  # type: ignore[return-value]

    def room_at(self, tile: Tile) -> str | None:
        x, y = tile
        for room in self.rooms.values():
            if room["x0"] < x < room["x1"] and room["y0"] < y < room["y1"]:
                return room["id"]
        c = self.data["corridor"]
        if c["x0"] <= x <= c["x1"] and c["y0"] <= y <= c["y1"]:
            return "corridor"
        return "outside"

    # ---------- A* ----------
    def find_path(self, start: Tile, goal: Tile, occupied: Iterable[Tile] = ()) -> list[Tile]:
        """Return the tile path from start to goal (inclusive). Tiles in ``occupied`` are avoided
        (collision handling) unless they are the start or goal. Raises ValueError if unreachable."""
        if start == goal:
            return [start]
        if not self.is_walkable(goal):
            raise ValueError(f"Destination {goal} is not walkable")
        blocked = set(occupied) - {start, goal}
        open_heap: list[tuple[float, int, Tile]] = []
        counter = 0
        heapq.heappush(open_heap, (0.0, counter, start))
        came_from: dict[Tile, Tile] = {}
        g_score: dict[Tile, float] = {start: 0.0}

        def h(t: Tile) -> float:
            return abs(t[0] - goal[0]) + abs(t[1] - goal[1])

        while open_heap:
            _, _, current = heapq.heappop(open_heap)
            if current == goal:
                path = [current]
                while current in came_from:
                    current = came_from[current]
                    path.append(current)
                return list(reversed(path))
            cx, cy = current
            for nx, ny in ((cx + 1, cy), (cx - 1, cy), (cx, cy + 1), (cx, cy - 1)):
                nxt = (nx, ny)
                if not self.is_walkable(nxt) or nxt in blocked:
                    continue
                tentative = g_score[current] + 1
                if tentative < g_score.get(nxt, float("inf")):
                    came_from[nxt] = current
                    g_score[nxt] = tentative
                    counter += 1
                    heapq.heappush(open_heap, (tentative + h(nxt), counter, nxt))
        if blocked:  # fall back to ignoring other agents rather than deadlocking
            return self.find_path(start, goal)
        raise ValueError(f"No path from {start} to {goal}")

    @staticmethod
    def compress(path: list[Tile]) -> list[Tile]:
        """Keep only the corner points so the renderer tweens straight segments."""
        if len(path) <= 2:
            return path
        out = [path[0]]
        for prev, cur, nxt in zip(path, path[1:], path[2:]):
            if (cur[0] - prev[0], cur[1] - prev[1]) != (nxt[0] - cur[0], nxt[1] - cur[1]):
                out.append(cur)
        out.append(path[-1])
        return out


@lru_cache(maxsize=1)
def get_map() -> HospitalMap:
    path = Path(settings.map_path)
    return HospitalMap(json.loads(path.read_text(encoding="utf-8")))
