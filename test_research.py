from slate_research import ResearchAgent, SearchResult, deduplicate_results


class FakeProvider:
    def search(self, query, *, count=10, freshness=None):
        return [SearchResult("Example", "https://example.com/a", "evidence", "example.com"), SearchResult("Duplicate", "https://example.com/a#fragment", "duplicate", "example.com")]


def main():
    assert len(deduplicate_results(FakeProvider().search("x"))) == 1
    agent = ResearchAgent(FakeProvider(), cache_dir=".test-slate-cache")
    assert len(agent.plan("latest Python release", "HIGH")) == 3
    assert agent.should_search("What happened this week?")
    assert not agent.should_search("What is a variable?")
    print("PASS research planning and deduplication")


if __name__ == "__main__": main()
