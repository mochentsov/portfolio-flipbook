"""Build WebP reading assets for docs/portfolio.pdf (PyMuPDF and Pillow)."""

import hashlib
import json
from pathlib import Path

import pymupdf
from PIL import Image


SITE = Path(__file__).resolve().parents[1] / "docs"
PDF = SITE / "portfolio.pdf"
SAMPLE = 65536
SIZES = {"": (1280, 87), "-detail": (2560, 92), "-zoom": (4096, 94)}


def build():
    length = PDF.stat().st_size
    with PDF.open("rb") as source:
        first = source.read(SAMPLE)
        source.seek(max(0, length - SAMPLE))
        last = source.read(SAMPLE)
    sample_hash = hashlib.sha256(first + last).hexdigest()
    folder = SITE / "preview" / sample_hash[:16]
    folder.mkdir(parents=True, exist_ok=True)
    sizes = []
    with pymupdf.open(PDF) as document:
        for page in document:
            width, height = page.rect.width, page.rect.height
            sizes.append([round(width, 3), round(height, 3)])
            for suffix, (edge, quality) in SIZES.items():
                output = folder / f"{page.number + 1}{suffix}.webp"
                if output.exists():
                    continue
                scale = edge / max(width, height)
                pixmap = page.get_pixmap(matrix=pymupdf.Matrix(scale, scale), alpha=False)
                image = Image.frombytes("RGB", (pixmap.width, pixmap.height), pixmap.samples)
                image.save(output, quality=quality, method=5)
        print(f"{document.page_count} pages prepared in {folder.name}")
    manifest = {
        "bytes": length,
        "sample": SAMPLE,
        "sampleHash": sample_hash,
        "edges": [edge for edge, _ in SIZES.values()],
        "pages": sizes,
    }
    (SITE / "preview" / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")


if __name__ == "__main__":
    build()
