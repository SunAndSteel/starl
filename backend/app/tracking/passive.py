from __future__ import annotations

from collections import deque
from datetime import datetime
import math
from typing import Deque, List, Optional, Sequence, Tuple

from ..sky.projection import sky_to_grid
from .geometry import angular_distance_deg


def percentile(values: Sequence[float], p: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    if len(ordered) == 1:
        return ordered[0]
    rank = max(0.0, min(1.0, p)) * (len(ordered) - 1)
    lo = int(math.floor(rank))
    hi = int(math.ceil(rank))
    if lo == hi:
        return ordered[lo]
    fraction = rank - lo
    return ordered[lo] * (1.0 - fraction) + ordered[hi] * fraction


class PassiveTracker:
    def __init__(
        self,
        width: int,
        height: int,
        projection: Optional[dict] = None,
        initial_track_map: Optional[Sequence[Sequence[float]]] = None,
        total_events: int = 0,
        last_event_at: Optional[str] = None,
    ) -> None:
        self.width = width
        self.height = height
        self.projection = dict(projection or {})
        self.track_map = self._normalize_shape(initial_track_map) if initial_track_map else [
            [0.0] * width for _ in range(height)
        ]
        self.total_events = total_events
        self.last_event_at = last_event_at
        self.latency_history: Deque[float] = deque(maxlen=180)
        self.drop_history: Deque[float] = deque(maxlen=180)
        self.throughput_history: Deque[float] = deque(maxlen=180)
        self.last_good_point: Optional[Tuple[int, int, float, float, datetime]] = None
        self.last_thresholds = {
            "latency_ms": 60.0,
            "packet_loss": 0.02,
            "throughput_bps": 15_000_000.0,
        }

    def _normalize_shape(self, track_map: Sequence[Sequence[float]]) -> List[List[float]]:
        normalized = [[0.0] * self.width for _ in range(self.height)]
        for y in range(min(self.height, len(track_map))):
            row = track_map[y]
            for x in range(min(self.width, len(row))):
                normalized[y][x] = float(row[x])
        return normalized

    def reset(self) -> None:
        self.track_map = [[0.0] * self.width for _ in range(self.height)]
        self.total_events = 0
        self.last_event_at = None
        self.last_good_point = None
        self.latency_history.clear()
        self.drop_history.clear()
        self.throughput_history.clear()

    def set_projection(self, projection: Optional[dict]) -> None:
        self.projection = dict(projection or {})

    def normalized_map(self) -> List[List[float]]:
        peak = max((max(row) for row in self.track_map), default=0.0)
        if peak <= 0:
            return [[0.0] * self.width for _ in range(self.height)]
        return [[round(value / peak, 4) for value in row] for row in self.track_map]

    def thresholds(self) -> dict:
        return dict(self.last_thresholds)

    def process_sample(
        self,
        latency_ms: Optional[float],
        packet_loss: Optional[float],
        downlink_bps: Optional[float],
        uplink_bps: Optional[float],
        azimuth: Optional[float],
        elevation: Optional[float],
        timestamp: datetime,
    ) -> bool:
        if latency_ms is not None:
            self.latency_history.append(float(latency_ms))
        if packet_loss is not None:
            self.drop_history.append(max(0.0, float(packet_loss)))

        throughput_bps = float(max((downlink_bps or 0.0) + (uplink_bps or 0.0), downlink_bps or 0.0))
        if throughput_bps > 0:
            self.throughput_history.append(throughput_bps)

        latency_limit = 60.0
        if len(self.latency_history) >= 20:
            latency_limit = min(percentile(self.latency_history, 0.35) + 8.0, 60.0)

        packet_loss_limit = 0.02
        if len(self.drop_history) >= 20:
            packet_loss_limit = min(percentile(self.drop_history, 0.5) + 0.005, 0.03)

        throughput_limit = 15_000_000.0
        if len(self.throughput_history) >= 20:
            throughput_limit = max(percentile(self.throughput_history, 0.7), 15_000_000.0)

        self.last_thresholds = {
            "latency_ms": round(latency_limit, 2),
            "packet_loss": round(packet_loss_limit, 4),
            "throughput_bps": round(throughput_limit, 2),
        }

        good_event = (
            latency_ms is not None
            and packet_loss is not None
            and latency_ms <= latency_limit
            and packet_loss <= packet_loss_limit
            and throughput_bps >= throughput_limit
            and azimuth is not None
            and elevation is not None
            and elevation > 5.0
        )

        if not good_event:
            return False

        normalized_azimuth = float(azimuth) % 360.0
        x, y = sky_to_grid(normalized_azimuth, float(elevation), self.width, self.height, self.projection)
        self._stamp(x, y, value=1.0, radius=1)

        if self.last_good_point is not None:
            last_x, last_y, last_az, last_el, last_ts = self.last_good_point
            seconds_apart = abs((timestamp - last_ts).total_seconds())
            movement = angular_distance_deg(last_az, last_el, normalized_azimuth, float(elevation))
            if seconds_apart <= 20.0 and movement <= 35.0:
                self._draw_line(last_x, last_y, x, y, value=0.65)

        self.total_events += 1
        self.last_event_at = timestamp.isoformat()
        self.last_good_point = (x, y, normalized_azimuth, float(elevation), timestamp)
        return True

    def _stamp(self, x: int, y: int, value: float, radius: int) -> None:
        for ny in range(max(0, y - radius), min(self.height, y + radius + 1)):
            for nx in range(max(0, x - radius), min(self.width, x + radius + 1)):
                distance = abs(nx - x) + abs(ny - y)
                attenuation = max(0.25, 1.0 - 0.25 * distance)
                self.track_map[ny][nx] += value * attenuation

    def _draw_line(self, x0: int, y0: int, x1: int, y1: int, value: float) -> None:
        dx = abs(x1 - x0)
        dy = -abs(y1 - y0)
        step_x = 1 if x0 < x1 else -1
        step_y = 1 if y0 < y1 else -1
        error = dx + dy
        x = x0
        y = y0

        while True:
            self._stamp(x, y, value=value, radius=1)
            if x == x1 and y == y1:
                break
            error2 = 2 * error
            if error2 >= dy:
                error += dy
                x += step_x
            if error2 <= dx:
                error += dx
                y += step_y
