"""Upload Let's Learn English (L1E/L2E) MP4 + poster to english-media/shows (resumable)."""
import hashlib
import json
import re
import shlex
import subprocess
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
LOCAL = ROOT / "local-media" / "shows"
STAGED = ROOT / "local-media" / "voa-encode" / "out"
PUBLIC = ROOT / "public" / "shows"
WORK = ROOT / "local-media" / "voa-upload"


def local_video(stem: str) -> Path:
    staged = STAGED / f"{stem}.mp4"
    if staged.exists():
        return staged
    return LOCAL / f"{stem}.mp4"
HOST = "u717336399@145.223.108.123"
REMOTE = "/home/u717336399/domains/riverains.top/english-media/shows/"
OPTIONS = [
    "-o", "KexAlgorithms=curve25519-sha256",
    "-o", "StrictHostKeyChecking=yes",
    "-o", f"UserKnownHostsFile={ROOT / 'local-media/deploy/known_hosts'}",
    "-o", "ConnectTimeout=30",
    "-o", "ServerAliveInterval=15",
    "-o", "ServerAliveCountMax=3",
    "-o", "IdentitiesOnly=yes",
    "-o", "BatchMode=yes",
    "-i", str(ROOT / "local-media/deploy/hostinger_ed25519"),
]


def ssh(command: str) -> str:
    return subprocess.check_output(["ssh", "-p", "65002", *OPTIONS, HOST, command], text=True, timeout=180).strip()


def sha256(path: Path) -> str:
    return hashlib.file_digest(path.open("rb"), "sha256").hexdigest()


def voa_jobs():
    index = json.loads((ROOT / "public/shows/index.json").read_text(encoding="utf-8"))
    jobs = []
    for entry in index["videos"]:
        if not re.match(r"^L[12]E", entry["id"]):
            continue
        name = entry["videoUrl"].split("/shows/", 1)[1]
        stem = __import__("urllib.parse").parse.unquote(name).replace(".mp4", "")
        video = local_video(stem)
        if not video.exists():
            raise FileNotFoundError(video)
        poster = PUBLIC / f"{stem}.webp"
        jobs.append({"id": entry["id"], "stem": stem, "video": str(video), "poster": str(poster) if poster.exists() else None})
    return jobs


def upload_file(local: Path, remote_name: str):
    final = REMOTE + remote_name
    partial = final + ".upload-voa.part"
    digest = sha256(local)
    existing = ssh(f"if test -f {shlex.quote(final)}; then sha256sum -- {shlex.quote(final)}; fi")
    if existing:
        if existing.split()[0] == digest:
            print("SKIP (same) " + remote_name, flush=True)
            return
        print("REPLACE " + remote_name + " (re-encoded)", flush=True)
    ssh("rm -f -- " + shlex.quote(partial))
    WORK.mkdir(parents=True, exist_ok=True)
    safe = re.sub(r"[^A-Za-z0-9._-]+", "_", remote_name)[:120]
    batch = WORK / f"upload-{safe}.sftp"
    batch.write_text(f'put "{local.as_posix()}" "{partial}"\n', encoding="utf-8")
    try:
        with (WORK / "upload.log").open("a", encoding="utf-8") as log:
            subprocess.run(["sftp", "-P", "65002", *OPTIONS, "-b", str(batch), HOST], stdout=log, stderr=log, check=True, timeout=7200)
    finally:
        batch.unlink(missing_ok=True)
    actual = ssh("sha256sum -- " + shlex.quote(partial)).split()[0]
    assert actual == digest, remote_name
    ssh("mv -- " + shlex.quote(partial) + " " + shlex.quote(final))
    (WORK / "uploaded").mkdir(parents=True, exist_ok=True)
    (WORK / "uploaded" / local.name).write_text(json.dumps({"sha256": digest}) + "\n", encoding="utf-8")
    print("DONE " + remote_name, flush=True)


def main():
    jobs = voa_jobs()
    print(f"VOA upload queue: {len(jobs)}", flush=True)
    for job in jobs:
        stem = job["stem"]
        try:
            upload_file(Path(job["video"]), f"{stem}.mp4")
            if job["poster"]:
                upload_file(Path(job["poster"]), f"{stem}.webp")
        except Exception as error:
            print(f"ERROR {stem}: {error}", flush=True)
            time.sleep(30)


if __name__ == "__main__":
    main()