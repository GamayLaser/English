"""Compile due, reviewed articles. Upload only with --publish, switching the index last."""
import argparse
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import tarfile
import tempfile

spec = importlib.util.spec_from_file_location("articles", Path(__file__).with_name("build-article-data.py"))
articles = importlib.util.module_from_spec(spec)
spec.loader.exec_module(articles)
KEYS = Path(__file__).resolve().parents[1] / "local-media/deploy"
REMOTE = "/home/u717336399/domains/riverains.top/english-media/articles"
SSH = ["ssh", "-p", "65002", "-o", "KexAlgorithms=curve25519-sha256",
       "-o", "StrictHostKeyChecking=yes", "-o", f"UserKnownHostsFile={KEYS / 'known_hosts'}",
       "-o", "ConnectTimeout=25", "-o", "IdentitiesOnly=yes", "-o", "BatchMode=yes",
       "-i", str(KEYS / "hostinger_ed25519"), "u717336399@145.223.108.123"]


def delta(rows, previous):
    existing = {row["id"]: row.get("revision") for row in previous["articles"]}
    missing = existing.keys() - {row["id"] for row in rows}
    if missing:
        raise ValueError(f"现有文章将丢失，取消发布 {sorted(missing)}")
    return [row for row in rows if existing.get(row["id"]) != row["revision"]]


def publish(rows):
    old = subprocess.check_output([*SSH, f"set -e; mkdir -p {REMOTE}; cd {REMOTE}; if test -f index.json; then cat index.json; fi"], timeout=60)
    changes = delta(rows, json.loads(old) if old else {"articles": []})
    if not changes:
        print("已是最新")
        return
    files = ["index.json"]
    for item in changes:
        files.extend([f"{item['revision']}/articles/{item['file']}", f"{item['revision']}/audio/{item['id']}.mp3"])
    # Compare the previous index under a lock to prevent concurrent releases dropping a batch.
    precondition = "test ! -e index.json" if not old else f"echo '{hashlib.sha256(old).hexdigest()}  index.json' | sha256sum -c -"
    with tempfile.TemporaryDirectory() as folder:
        temp = Path(folder)
        sums = temp / "checksums"
        sums.write_text("".join(f"{hashlib.sha256((articles.OUT / name).read_bytes()).hexdigest()}  {name}\n" for name in files),
                        encoding="ascii", newline="\n")
        archive = temp / "articles.tar"
        with tarfile.open(archive, "w") as tar:
            for name in files:
                tar.add(articles.OUT / name, arcname=name, recursive=False)
            tar.add(sums, arcname="checksums")
        script = f"""set -eu
cd {REMOTE}
mkdir .publish-lock
trap 'rmdir .publish-lock' EXIT
{precondition}
stage=$(mktemp -d .upload-XXXXXXXX)
tar -xf - -C "$stage"
(cd "$stage"; sha256sum -c checksums)
for revision in "$stage"/*/; do
    name=$(basename "$revision")
    if test -d "$name"; then
        diff -r "$revision" "$name"
    else
        mv "$stage/$name" "$name"
    fi
done
mv "$stage/index.json" index.json
unlink "$stage/checksums"
rmdir "$stage" 2>/dev/null || true
"""
        with archive.open("rb") as stream:
            subprocess.run([*SSH, script], stdin=stream, check=True, timeout=900)
    print(f"已发布 {len(changes)} 篇变更，目录共 {len(rows)} 篇")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--publish", action="store_true")
    args = parser.parse_args()
    records = articles.main()
    if args.publish and records:
        publish(records)
