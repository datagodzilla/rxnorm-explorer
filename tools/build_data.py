"""Write data/graph.json for the path-to-ingredient app.

Term types, relationships and counts come from the RxNorm release (SAB = 'RXNORM' rows
only); default paths come from NLM's RxNav Views page; each term type also gets one real
example concept walked along its default path.

Usage (from the 00_RxNORM folder):
    .venv/bin/python knowledge_graph/app/tools/build_data.py
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

APP = Path(__file__).resolve().parents[1]
KG = APP.parent
sys.path.insert(0, str(KG))

import build_term_type_graph as kg  # noqa: E402
from tutlib import load_graph  # noqa: E402

# One well-known concept per term type, by exact name, to illustrate its path.
EXAMPLES = {
    "IN": "metformin",
    "PIN": "metformin hydrochloride",
    "MIN": "empagliflozin / metformin",
    "BN": "Jardiance",
    "SCDC": "metformin hydrochloride 500 MG",
    "SBDC": "empagliflozin 10 MG [Jardiance]",
    "SCDF": "metformin Oral Tablet",
    "SBDF": "empagliflozin Oral Tablet [Jardiance]",
    "SCDG": "metformin Pill",
    "SBDG": "Jardiance Pill",
    "SCD": "metformin hydrochloride 500 MG Oral Tablet",
    "SBD": "empagliflozin 10 MG Oral Tablet [Jardiance]",
    "GPCK": "{21 (methylprednisolone 4 MG Oral Tablet) } Pack",
    "BPCK": "{21 (methylprednisolone 4 MG Oral Tablet [Medrol]) } Pack [Medrol Dosepak]",
    "SCDFP": "metformin hydrochloride Oral Tablet",
    "SBDFP": "empagliflozin / metformin hydrochloride Oral Tablet [Synjardy]",
    "SCDGP": "metformin hydrochloride Pill",
    "DF": "Oral Tablet",
    "DFG": "Pill",
}


def main() -> None:
    nodes, edges, info, release = kg.collect()
    graph = load_graph(kg.WORK)
    examples: dict[str, list[dict]] = {}
    for tty, name in EXAMPLES.items():
        start = graph.find(tty, name)
        chain = [{"tty": tty, "rxcui": start, "name": name}]
        path = info["paths"].get(f"{tty}>IN")
        current = start
        for nxt in (path or [tty])[1:]:
            found = graph.neighbours(current, nxt)
            if not found:
                sys.exit(f"Example for {tty}: no {nxt} reached from {current}")
            # Prefer metformin where a combination offers a choice, to keep the examples familiar.
            found.sort(key=lambda pair: "metformin" not in graph.name[pair[1]])
            rela, current = found[0]
            chain.append({"tty": nxt, "rxcui": current, "name": graph.name[current], "via": rela})
        examples[tty] = chain
    # Between two different term types there is exactly one relationship, so a hop can be
    # named by its term types alone. The app relies on this; stop if a release breaks it.
    seen: dict[tuple[str, str], str] = {}
    for e in edges:
        pair = (e["subject"], e["object"])
        if pair[0] != pair[1] and seen.setdefault(pair, e["relationship"]) != e["relationship"]:
            sys.exit(f"Two relationships link {pair[0]} to {pair[1]}")
    data = {
        "release": release,
        "paths_source": info["paths_source"],
        "paths_fetched": info["paths_fetched"],
        "nodes": [{k: n[k] for k in ("tty", "short", "meaning", "concepts", "active", "omop_class", "colour")} for n in nodes],
        "edges": [{"subject": e["subject"], "relationship": e["relationship"], "object": e["object"],
                   "rows": e["rows"], "inverse": e["inverse"], "meaning": e["meaning"]} for e in edges],
        "default_paths": {key.split(">")[0]: path for key, path in info["paths"].items() if key.endswith(">IN")},
        "all_paths": info["paths"],
        "examples": examples,
    }
    target = APP / "data" / "graph.json"
    target.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"Wrote {target.relative_to(KG.parent)}: {len(data['nodes'])} term types, {len(data['edges'])} relationships, "
          f"{len(data['default_paths'])} default paths to IN, {len(examples)} examples")


if __name__ == "__main__":
    main()
