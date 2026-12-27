from __future__ import annotations

import math
from typing import Any, Mapping, Optional, Sequence, Tuple


def infer_projection(
    grid: Sequence[Sequence[float]],
    *,
    min_elevation_deg: float = 0.0,
    max_theta_deg: Optional[float] = None,
    reference_frame: Optional[str] = None,
) -> dict:
    height = len(grid)
    width = len(grid[0]) if height else 0

    valid_cells = [
        (x, y)
        for y, row in enumerate(grid)
        for x, value in enumerate(row)
        if value is not None and value >= 0
    ]

    if valid_cells:
        min_x = min(x for x, _ in valid_cells)
        max_x = max(x for x, _ in valid_cells)
        min_y = min(y for _, y in valid_cells)
        max_y = max(y for _, y in valid_cells)
        center_x = (min_x + max_x) / 2.0
        center_y = (min_y + max_y) / 2.0
        radius = max(
            math.hypot((x + 0.5) - center_x, (y + 0.5) - center_y)
            for x, y in valid_cells
        )
    else:
        center_x = (width - 1) / 2.0 if width else 0.0
        center_y = (height - 1) / 2.0 if height else 0.0
        radius = max(1.0, min(width, height) / 2.0 - 1.0)

    return {
        "width": width,
        "height": height,
        "center_x": round(center_x, 3),
        "center_y": round(center_y, 3),
        "radius": round(max(radius, 1.0), 3),
        "min_elevation_deg": round(float(min_elevation_deg or 0.0), 3),
        "max_theta_deg": None if max_theta_deg is None else round(float(max_theta_deg), 3),
        "reference_frame": reference_frame or "FRAME_EARTH",
    }


def _projection_defaults(width: int, height: int, projection: Optional[Mapping[str, Any]]) -> dict:
    if projection:
        return {
            "center_x": float(projection.get("center_x", (width - 1) / 2.0 if width else 0.0)),
            "center_y": float(projection.get("center_y", (height - 1) / 2.0 if height else 0.0)),
            "radius": max(1.0, float(projection.get("radius", min(width, height) / 2.0 - 1.0 if width and height else 1.0))),
            "min_elevation_deg": float(projection.get("min_elevation_deg", 0.0) or 0.0),
            "reference_frame": str(projection.get("reference_frame", "FRAME_EARTH")),
        }

    return {
        "center_x": (width - 1) / 2.0 if width else 0.0,
        "center_y": (height - 1) / 2.0 if height else 0.0,
        "radius": max(1.0, min(width, height) / 2.0 - 1.0 if width and height else 1.0),
        "min_elevation_deg": 0.0,
        "reference_frame": "FRAME_EARTH",
    }


def grid_to_sky(
    x: float,
    y: float,
    width: int,
    height: int,
    projection: Optional[Mapping[str, Any]] = None,
) -> Tuple[float, float]:
    meta = _projection_defaults(width, height, projection)
    dx = ((x + 0.5) - meta["center_x"]) / meta["radius"]
    dy = (meta["center_y"] - (y + 0.5)) / meta["radius"]
    radial = max(0.0, min(1.0, math.hypot(dx, dy)))
    azimuth = (math.degrees(math.atan2(dx, dy)) + 360.0) % 360.0
    minimum_elevation = meta["min_elevation_deg"]
    elevation = 90.0 - radial * max(1.0, 90.0 - minimum_elevation)
    return azimuth, max(minimum_elevation, min(90.0, elevation))


def sky_to_grid(
    azimuth: float,
    elevation: float,
    width: int,
    height: int,
    projection: Optional[Mapping[str, Any]] = None,
) -> Tuple[int, int]:
    meta = _projection_defaults(width, height, projection)
    minimum_elevation = meta["min_elevation_deg"]
    radial = (90.0 - elevation) / max(1.0, 90.0 - minimum_elevation)
    radial = max(0.0, min(1.0, radial))
    theta = math.radians(azimuth % 360.0)
    x = meta["center_x"] + math.sin(theta) * meta["radius"] * radial
    y = meta["center_y"] - math.cos(theta) * meta["radius"] * radial
    return min(width - 1, max(0, int(round(x - 0.5)))), min(height - 1, max(0, int(round(y - 0.5))))
