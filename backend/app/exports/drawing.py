from __future__ import annotations

import math
from typing import Tuple


RGB = Tuple[int, int, int]


def _draw_square(
    pixels: bytearray,
    width: int,
    height: int,
    cx: float,
    cy: float,
    radius: int,
    color: RGB,
    alpha: float,
) -> None:
    center_x = int(round(cx))
    center_y = int(round(cy))
    for y in range(max(0, center_y - radius), min(height, center_y + radius + 1)):
        for x in range(max(0, center_x - radius), min(width, center_x + radius + 1)):
            _blend_pixel(pixels, width, x, y, color, alpha)


def _draw_cross(
    pixels: bytearray,
    width: int,
    height: int,
    cx: float,
    cy: float,
    size: int,
    color: RGB,
) -> None:
    center_x = int(round(cx))
    center_y = int(round(cy))
    for offset in range(-size, size + 1):
        x = center_x + offset
        y = center_y + offset
        if 0 <= x < width and 0 <= center_y < height:
            _blend_pixel(pixels, width, x, center_y, color, 0.95)
        if 0 <= center_x < width and 0 <= center_y + offset < height:
            _blend_pixel(pixels, width, center_x, center_y + offset, color, 0.95)


def _draw_line(
    pixels: bytearray,
    width: int,
    height: int,
    x0: float,
    y0: float,
    x1: float,
    y1: float,
    color: RGB,
) -> None:
    dx = int(round(abs(x1 - x0)))
    dy = int(round(abs(y1 - y0)))
    steps = max(dx, dy, 1)
    for step in range(steps + 1):
        t = step / steps
        x = int(round(x0 + (x1 - x0) * t))
        y = int(round(y0 + (y1 - y0) * t))
        if 0 <= x < width and 0 <= y < height:
            _blend_pixel(pixels, width, x, y, color, 0.92)


def _draw_circle_outline(
    pixels: bytearray,
    width: int,
    height: int,
    cx: float,
    cy: float,
    radius: float,
    color: RGB,
) -> None:
    segments = 256
    for index in range(segments):
        angle = (index / segments) * math.pi * 2.0
        x = int(round(cx + math.cos(angle) * radius))
        y = int(round(cy + math.sin(angle) * radius))
        if 0 <= x < width and 0 <= y < height:
            _blend_pixel(pixels, width, x, y, color, 0.75)


def _blend_pixel(pixels: bytearray, width: int, x: int, y: int, color: RGB, alpha: float) -> None:
    offset = (y * width + x) * 3
    for channel in range(3):
        current = pixels[offset + channel]
        blended = int(round(current * (1.0 - alpha) + color[channel] * alpha))
        pixels[offset + channel] = max(0, min(255, blended))
