"""Prepare clean JSONL text for tokenizer training.

Each output row contains text plus provenance. The script is conservative and
reports every skip reason instead of silently dropping data.
"""
from pathlib import Path
import argparse, hashlib, json, re

SECRET_PATTERNS = [
    re.compile(r"(?i)(api[_-]?key|secret|token|password)\s*[:=]\s*[\"'][^\"']{12,}[\"']"),
    re.compile(r"-----BEGIN (?:RSA|OPENSSH|EC|DSA|PGP) PRIVATE KEY-----"),
]
DEFAULT_EXTENSIONS = ".py,.js,.ts,.tsx,.jsx,.c,.h,.cpp,.hpp,.rs,.java,.go,.md,.txt,.json,.yaml,.yml,.sql,.sh"


def has_secret(text):
    return any(pattern.search(text) for pattern in SECRET_PATTERNS)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", type=Path, default=Path("corpus"))
    ap.add_argument("--out", type=Path, default=Path("data/vocab_corpus.jsonl"))
    ap.add_argument("--extensions", default=DEFAULT_EXTENSIONS)
    ap.add_argument("--max-file-bytes", type=int, default=2_000_000)
    ap.add_argument("--min-chars", type=int, default=40)
    args = ap.parse_args()
    extensions = {x if x.startswith(".") else "." + x for x in args.extensions.split(",")}
    args.out.parent.mkdir(parents=True, exist_ok=True)
    stats = {"seen": 0, "written": 0, "duplicate": 0, "empty": 0, "too_large": 0, "binary": 0, "secret": 0, "read_error": 0}
    hashes = set()
    with args.out.open("w", encoding="utf-8") as dst:
        for path in sorted(args.src.rglob("*")):
            if not path.is_file() or path.suffix.lower() not in extensions: continue
            stats["seen"] += 1
            try:
                if path.stat().st_size > args.max_file_bytes:
                    stats["too_large"] += 1; continue
                raw = path.read_bytes()
                if b"\x00" in raw:
                    stats["binary"] += 1; continue
                text = raw.decode("utf-8", errors="strict").strip()
            except (OSError, UnicodeError):
                stats["read_error"] += 1; continue
            if len(text) < args.min_chars:
                stats["empty"] += 1; continue
            digest = hashlib.sha256(text.encode("utf-8")).hexdigest()
            if digest in hashes:
                stats["duplicate"] += 1; continue
            if has_secret(text):
                stats["secret"] += 1; continue
            hashes.add(digest)
            dst.write(json.dumps({"text": text, "sha256": digest, "source": str(path)}, ensure_ascii=False) + "\n")
            stats["written"] += 1
    report = args.out.with_suffix(".report.json")
    report.write_text(json.dumps(stats, indent=2), encoding="utf-8")
    print(json.dumps(stats, indent=2))
    print(f"corpus: {args.out}\nreport: {report}")


if __name__ == "__main__": main()
