from __future__ import annotations

import struct
import zlib


def _encode_png(width: int, height: int, pixels: bytearray) -> bytes:
    header = b"\x89PNG\r\n\x1a\n"
    ihdr = struct.pack("!IIBBBBB", width, height, 8, 2, 0, 0, 0)

    raw_rows = bytearray()
    row_bytes = width * 3
    for y in range(height):
        raw_rows.append(0)
        start = y * row_bytes
        raw_rows.extend(pixels[start:start + row_bytes])

    compressed = zlib.compress(bytes(raw_rows), level=9)
    return b"".join(
        [
            header,
            _png_chunk(b"IHDR", ihdr),
            _png_chunk(b"IDAT", compressed),
            _png_chunk(b"IEND", b""),
        ]
    )


def _png_chunk(chunk_type: bytes, data: bytes) -> bytes:
    return (
        struct.pack("!I", len(data))
        + chunk_type
        + data
        + struct.pack("!I", zlib.crc32(chunk_type + data) & 0xFFFFFFFF)
    )
