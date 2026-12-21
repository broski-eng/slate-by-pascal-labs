"""Validate and normalize instruction examples.

Input JSONL accepts either:
{"instruction":"...", "input":"...", "output":"..."}
or:
{"messages":[{"role":"user","content":"..."},{"role":"assistant","content":"..."}]}
"""
from pathlib import Path
import argparse, json


def render(item):
    if "messages" in item:
        parts = []
        for message in item["messages"]:
            role, content = message["role"], message["content"]
            parts.append(f"<|{role}|>\n{content.strip()}\n")
        return "".join(parts)
    instruction = item.get("instruction", "").strip()
    extra = item.get("input", "").strip()
    output = item.get("output", "").strip()
    if not instruction or not output:
        raise ValueError("each example needs instruction and output")
    user = instruction + (f"\n\nInput:\n{extra}" if extra else "")
    return f"<|user|>\n{user}\n<|assistant|>\n{output}\n"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("input", type=Path)
    ap.add_argument("--output", type=Path, default=Path("data/instructions.jsonl"))
    args = ap.parse_args()
    count = 0
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.input.open(encoding="utf-8") as src, args.output.open("w", encoding="utf-8") as dst:
        for line_no, line in enumerate(src, 1):
            if not line.strip(): continue
            try:
                rendered = render(json.loads(line))
            except Exception as exc:
                raise SystemExit(f"line {line_no}: {exc}")
            dst.write(json.dumps({"text": rendered}, ensure_ascii=False) + "\n")
            count += 1
    print(f"wrote {count:,} instruction examples to {args.output}")


if __name__ == "__main__": main()
