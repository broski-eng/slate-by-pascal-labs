import argparse, json
from slate_research import BraveSearchProvider, ResearchAgent


def main():
    ap = argparse.ArgumentParser(description="Slate web research prototype")
    ap.add_argument("question")
    ap.add_argument("--mode", choices=["LOW", "MEDIUM", "HIGH", "ULTRA", "ULTRACODE"], default="MEDIUM")
    ap.add_argument("--freshness", choices=["pd", "pw", "pm", "py"], default=None)
    ap.add_argument("--cache-dir", default=".slate-cache")
    ap.add_argument("--json", action="store_true")
    args = ap.parse_args()
    try:
        provider = BraveSearchProvider()
        report = ResearchAgent(provider, cache_dir=args.cache_dir).research(args.question, mode=args.mode, freshness=args.freshness)
    except ValueError as exc:
        raise SystemExit(str(exc))
    output = {"question": report.question, "mode": report.mode, "queries": report.queries, "findings": report.findings, "citations": report.citations(), "unanswered": report.unanswered, "errors": report.errors}
    if args.json:
        print(json.dumps(output, indent=2, ensure_ascii=False)); return
    print(f"Slate research mode: {report.mode}\n")
    for item in report.findings:
        print(f"[{item['source_id']}] {item['title']} — {item['url']}\n{item['excerpt'][:500]}\n")
    if report.errors: print("Warnings:\n- " + "\n- ".join(report.errors))


if __name__ == "__main__": main()
