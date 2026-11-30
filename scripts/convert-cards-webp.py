"""
Convert card images in ../卡片/images/cards/ to compressed WebP in local-media/cards-webp/.
Skips files whose target .webp is already up to date unless --force is passed.
"""
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
import sys
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SRC_DIR = ROOT.parent / "卡片" / "images" / "cards"
OUT_DIR = ROOT / "local-media" / "cards-webp"
MAX_WIDTH = 768
QUALITY = 82
FORCE = "--force" in sys.argv[1:]
IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp"}


def convert_one(src_path: Path) -> str:
    dst_path = OUT_DIR / f"{src_path.stem}.webp"
    if not FORCE and dst_path.exists() and dst_path.stat().st_mtime >= src_path.stat().st_mtime:
        return "skipped"

    with Image.open(src_path) as img:
        if img.mode in ("P", "LA"):
            img = img.convert("RGBA")
        elif img.mode not in ("RGB", "RGBA"):
            img = img.convert("RGB")

        w, h = img.size
        if w > MAX_WIDTH:
            new_h = max(1, round(h * MAX_WIDTH / w))
            img = img.resize((MAX_WIDTH, new_h), Image.Resampling.LANCZOS)

        img.save(dst_path, format="WEBP", quality=QUALITY, method=4)
    return "converted"


def main() -> None:
    if not SRC_DIR.exists():
        print(f"Source directory not found: {SRC_DIR}", file=sys.stderr)
        sys.exit(1)

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    files = sorted(p for p in SRC_DIR.iterdir() if p.is_file() and p.suffix.lower() in IMAGE_EXTS)
    converted = 0
    skipped = 0
    failed: list[str] = []

    with ThreadPoolExecutor(max_workers=8) as pool:
        futures = {pool.submit(convert_one, f): f for f in files}
        for fut in as_completed(futures):
            src = futures[fut]
            try:
                status = fut.result()
                if status == "converted":
                    converted += 1
                else:
                    skipped += 1
            except Exception as exc:
                failed.append(f"{src.name}: {exc}")

    print(
        f"Cards WebP sync complete: total={len(files)}, converted={converted}, skipped={skipped}, failed={len(failed)}"
    )
    if failed:
        print("Sample errors:", failed[:5], file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
