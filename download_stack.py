"""Stream compliant source code from BigCode The Stack v2.

Requirements:
  pip install datasets huggingface_hub boto3 smart_open[s3]
  huggingface-cli login

The Stack v2 content is stored in Software Heritage S3. Bulk content access
requires the Software Heritage/Inria agreement and AWS credentials supplied by
the authorized user. This script does not bypass that requirement.
"""
from pathlib import Path
import argparse, hashlib, json, os, re

SECRET_PATTERNS = [
    re.compile(r"(?i)(api[_-]?key|secret|token|password)\s*[:=]\s*[\"'][^\"']{12,}[\"']"),
    re.compile(r"-----BEGIN (?:RSA|OPENSSH|EC|DSA|PGP) PRIVATE KEY-----"),
]


def looks_sensitive(text: str) -> bool:
    return any(pattern.search(text) for pattern in SECRET_PATTERNS)


def main():
    ap = argparse.ArgumentParser(description="Download licensed The Stack v2 content")
    ap.add_argument("--language", default="Python", help="Stack v2 config, e.g. Python or JavaScript")
    ap.add_argument("--out", type=Path, default=Path("corpus/stack-v2"))
    ap.add_argument("--max-files", type=int, default=100_000)
    ap.add_argument("--max-bytes", type=int, default=20 * 1024**3)
    ap.add_argument("--min-chars", type=int, default=80)
    ap.add_argument("--max-file-bytes", type=int, default=1_000_000)
    args = ap.parse_args()

    if not os.getenv("AWS_ACCESS_KEY_ID") or not os.getenv("AWS_SECRET_ACCESS_KEY"):
        raise SystemExit(
            "The Stack v2 bulk content requires authorized Software Heritage/Inria "
            "access plus AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY. "
            "The script will not bypass that requirement."
        )
    try:
        import boto3
        from datasets import load_dataset
        from smart_open import open as smart_open
    except ImportError:
        raise SystemExit("Install dependencies: pip install datasets huggingface_hub boto3 'smart_open[s3]'")

    s3 = boto3.Session().client("s3")
    ds = load_dataset("bigcode/the-stack-v2", args.language, split="train", streaming=True)
    args.out.mkdir(parents=True, exist_ok=True)
    manifest_path = args.out / "manifest.jsonl"
    written = skipped = total_bytes = 0
    with manifest_path.open("a", encoding="utf-8") as manifest:
        for row in ds:
            if row.get("license_type") != "permissive" or row.get("is_vendor") or row.get("is_generated"):
                skipped += 1; continue
            if int(row.get("length_bytes") or 0) > args.max_file_bytes:
                skipped += 1; continue
            try:
                with smart_open(f"s3://softwareheritage/content/{row['blob_id']}", "rb", compression=".gz", transport_params={"client": s3}) as source:
                    text = source.read().decode(row.get("src_encoding") or "utf-8", errors="ignore")
            except Exception as exc:
                skipped += 1
                if skipped <= 5: print(f"warning: unable to read {row.get('blob_id')}: {exc}")
                continue
            if len(text) < args.min_chars or looks_sensitive(text):
                skipped += 1; continue
            encoded = text.encode("utf-8", errors="ignore")
            if total_bytes + len(encoded) > args.max_bytes or written >= args.max_files:
                break
            digest = hashlib.sha256(encoded).hexdigest()
            path = args.out / f"{digest}.txt"
            if not path.exists(): path.write_bytes(encoded)
            manifest.write(json.dumps({
                "file": path.name,
                "sha256": digest,
                "language": row.get("language", args.language),
                "licenses": row.get("detected_licenses", []),
                "license_type": row.get("license_type"),
                "repository": row.get("repo_name", ""),
                "blob_id": row.get("blob_id"),
                "revision_id": row.get("revision_id"),
                "source": "bigcode/the-stack-v2 / Software Heritage",
            }, ensure_ascii=False) + "\n")
            written += 1; total_bytes += len(encoded)
            if written % 1000 == 0: print(f"saved {written:,} files / {total_bytes / 1024**3:.2f} GiB", flush=True)
    print(f"done: saved {written:,} files, skipped {skipped:,}, {total_bytes / 1024**3:.2f} GiB")
    print(f"manifest: {manifest_path}")


if __name__ == "__main__": main()
