#!/usr/bin/env python3
"""Merge batch graph files into a single assembled-graph.json."""
import json
import os
import sys
from pathlib import Path

PROJECT_ROOT = Path("/Users/elginlam/Development/aidlc-workflows-elginlam-fork")
INTERMEDIATE = PROJECT_ROOT / ".ua" / "intermediate"

def normalize_id(node_id: str) -> str:
    """Normalize node IDs to ensure consistent prefixes."""
    if not node_id:
        return node_id
    # Already has a valid prefix
    valid_prefixes = ('file:', 'function:', 'class:', 'module:', 'concept:',
                      'config:', 'document:', 'service:', 'table:', 'endpoint:',
                      'pipeline:', 'schema:', 'resource:')
    if any(node_id.startswith(p) for p in valid_prefixes):
        return node_id
    # Try to infer prefix from path
    if node_id.endswith('.py') or node_id.endswith('.sh'):
        return f"file:{node_id}"
    if node_id.endswith('.md'):
        return f"document:{node_id}"
    if node_id.endswith('.yml') or node_id.endswith('.yaml'):
        return f"config:{node_id}"
    return node_id

def normalize_complexity(val: str) -> str:
    """Normalize complexity values."""
    mapping = {
        'low': 'simple', 'medium': 'moderate', 'high': 'complex',
        'trivial': 'simple', 'minimal': 'simple',
    }
    return mapping.get(val.lower(), val.lower()) if val else 'simple'

def main():
    all_nodes = []
    all_edges = []
    warnings = []

    # Read all batch files
    batch_files = sorted(INTERMEDIATE.glob("batch-*.json"))
    print(f"Found {len(batch_files)} batch files", file=sys.stderr)

    for bf in batch_files:
        try:
            data = json.loads(bf.read_text())
            nodes = data.get("nodes", [])
            edges = data.get("edges", [])
            print(f"  {bf.name}: {len(nodes)} nodes, {len(edges)} edges", file=sys.stderr)
            all_nodes.extend(nodes)
            all_edges.extend(edges)
        except Exception as e:
            warnings.append(f"Error reading {bf.name}: {e}")
            print(f"  WARNING: {bf.name}: {e}", file=sys.stderr)

    # Normalize node IDs
    id_corrections = {}
    for node in all_nodes:
        old_id = node.get("id", "")
        new_id = normalize_id(old_id)
        if new_id != old_id:
            id_corrections[old_id] = new_id
            node["id"] = new_id
        # Normalize complexity
        if "complexity" in node:
            node["complexity"] = normalize_complexity(node["complexity"])
        # Ensure required fields
        if not node.get("tags"):
            node["tags"] = ["untagged"]
        if not node.get("summary"):
            node["summary"] = "No summary available"

    if id_corrections:
        print(f"Corrected {len(id_corrections)} node IDs", file=sys.stderr)

    # Rewrite edge references
    for edge in all_edges:
        if edge.get("source") in id_corrections:
            edge["source"] = id_corrections[edge["source"]]
        if edge.get("target") in id_corrections:
            edge["target"] = id_corrections[edge["target"]]

    # Deduplicate nodes by ID (keep last occurrence)
    seen_nodes = {}
    for node in all_nodes:
        nid = node.get("id")
        if nid:
            seen_nodes[nid] = node
    dedup_nodes = list(seen_nodes.values())
    if len(dedup_nodes) < len(all_nodes):
        print(f"Deduplicated nodes: {len(all_nodes)} -> {len(dedup_nodes)}", file=sys.stderr)

    # Deduplicate edges by (source, target, type)
    seen_edges = {}
    for edge in all_edges:
        key = (edge.get("source"), edge.get("target"), edge.get("type"))
        if key not in seen_edges:
            seen_edges[key] = edge
    dedup_edges = list(seen_edges.values())
    if len(dedup_edges) < len(all_edges):
        print(f"Deduplicated edges: {len(all_edges)} -> {len(dedup_edges)}", file=sys.stderr)

    # Drop dangling edges
    node_ids = set(n["id"] for n in dedup_nodes)
    valid_edges = []
    dangling = 0
    for edge in dedup_edges:
        if edge.get("source") in node_ids and edge.get("target") in node_ids:
            valid_edges.append(edge)
        else:
            dangling += 1
            if dangling <= 10:
                print(f"  Dropped dangling edge: {edge.get('source')} -> {edge.get('target')} ({edge.get('type')})", file=sys.stderr)
    if dangling:
        print(f"Dropped {dangling} dangling edges", file=sys.stderr)

    result = {
        "nodes": dedup_nodes,
        "edges": valid_edges
    }

    output_path = INTERMEDIATE / "assembled-graph.json"
    output_path.write_text(json.dumps(result, indent=2))
    print(f"\nAssembled graph: {len(dedup_nodes)} nodes, {len(valid_edges)} edges", file=sys.stderr)
    print(f"Written to: {output_path}", file=sys.stderr)

if __name__ == "__main__":
    main()
