#!/usr/bin/env python3
"""Build rail graph from 国土数値情報 N02-23 GeoJSON + existing STATION_DATA.

Outputs data-src/graph.json:
  nodes: [{name, lat, lng}]           N02 station groups
  edges: [[a, b, km10, opIdx, lineIdx, kind]]  kind=N02_002 (2 rail,3 subway,4 tram,5 other)
  ops:   [operator names]
  lines: [line names]
  stationNode: [nodeIdx or -1 per existing station]
出典: 国土交通省 国土数値情報 鉄道データ (N02-23)
"""
import base64
import collections
import json
import math
import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / "data-src" / "UTF-8"


def hav_km(lat1, lng1, lat2, lng2):
    r = 6371.0
    dlat = math.radians(lat2 - lat1)
    dlng = math.radians(lng2 - lng1)
    h = math.sin(dlat / 2) ** 2 + math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) * math.sin(dlng / 2) ** 2
    return 2 * r * math.asin(math.sqrt(h))


def polyline_km(coords):
    return sum(hav_km(c[1], c[0], n[1], n[0]) for c, n in zip(coords, coords[1:]))


class Grid:
    """lat/lng grid index for nearest-neighbour lookup."""

    def __init__(self, cell=0.01):
        self.cell = cell
        self.map = collections.defaultdict(list)

    def add(self, idx, lat, lng):
        self.map[(int(lat / self.cell), int(lng / self.cell))].append((idx, lat, lng))

    def nearest(self, lat, lng, max_km):
        best, best_d = None, max_km
        ci, cj = int(lat / self.cell), int(lng / self.cell)
        span = int(max_km / 111 / self.cell) + 1
        for i in range(ci - span, ci + span + 1):
            for j in range(cj - span, cj + span + 1):
                for idx, la, ln in self.map.get((i, j), ()):
                    d = hav_km(lat, lng, la, ln)
                    if d < best_d:
                        best, best_d = idx, d
        return best, best_d


def load_existing_stations():
    html = (ROOT / "public/index.html").read_text(encoding="utf-8")
    m = re.search(r'data:application/javascript;base64,([A-Za-z0-9+/=]+)', html)
    js = base64.b64decode(m.group(1)).decode("utf-8")
    data = json.loads(js[js.index("{"):js.rindex("}") + 1])
    return data


def main():
    st = json.load(open(SRC / "N02-23_Station.geojson", encoding="utf-8"))["features"]
    sec = json.load(open(SRC / "N02-23_RailroadSection.geojson", encoding="utf-8"))["features"]

    # --- station groups -> nodes ---
    groups = {}
    for f in st:
        p = f["properties"]
        g = groups.setdefault(p["N02_005g"], {"name": p["N02_005"], "pts": []})
        g["pts"].extend(f["geometry"]["coordinates"])
    nodes = []
    node_index = {}
    for code in sorted(groups):
        g = groups[code]
        lat = sum(c[1] for c in g["pts"]) / len(g["pts"])
        lng = sum(c[0] for c in g["pts"]) / len(g["pts"])
        node_index[code] = len(nodes)
        nodes.append({"name": g["name"], "lat": round(lat, 5), "lng": round(lng, 5)})
    print(f"nodes: {len(nodes)}")

    grid = Grid()
    for i, n in enumerate(nodes):
        grid.add(i, n["lat"], n["lng"])

    # --- sections -> edges ---
    # N02の区間は細切れのため、路線ごとに線路ポリライン全体を頂点グラフ化し、
    # 駅を始点とする多始点Dijkstra(ボロノイ分割)で隣接駅と沿線距離を求める。
    import heapq

    ops, lines = [], []
    op_idx, line_idx = {}, {}

    def intern(lst, d, v):
        if v not in d:
            d[v] = len(lst)
            lst.append(v)
        return d[v]

    # (operator, line) -> {nodeIdx: (lat, lng)}
    line_stations = collections.defaultdict(dict)
    for f in st:
        p = f["properties"]
        pts = f["geometry"]["coordinates"]
        lat = sum(c[1] for c in pts) / len(pts)
        lng = sum(c[0] for c in pts) / len(pts)
        line_stations[(p["N02_004"], p["N02_003"])][node_index[p["N02_005g"]]] = (lat, lng)

    line_sections = collections.defaultdict(list)
    for f in sec:
        p = f["properties"]
        if p["N02_002"] == "1":  # 新幹線は対象外
            continue
        line_sections[(p["N02_004"], p["N02_003"], p["N02_002"])].append(f["geometry"]["coordinates"])

    edge_map = {}
    stats = collections.Counter()
    for (op_name, line_name, kind), polylines in line_sections.items():
        # track vertex graph
        vidx = {}
        verts = []  # (lat, lng)
        adj = collections.defaultdict(list)

        def vertex(lng, lat):
            key = (round(lng, 5), round(lat, 5))
            i = vidx.get(key)
            if i is None:
                i = len(verts)
                vidx[key] = i
                verts.append((lat, lng))
            return i

        track_edges = set()
        for coords in polylines:
            prev = None
            for lng, lat in coords:
                v = vertex(lng, lat)
                if prev is not None and prev != v:
                    km = hav_km(verts[prev][0], verts[prev][1], lat, lng)
                    if km > 0.001:
                        adj[prev].append((v, km))
                        adj[v].append((prev, km))
                        track_edges.add((min(prev, v), max(prev, v), round(km, 4)))
                prev = v
        # 複線・断片の近接接続(80m以内)
        cell = 0.001
        vgrid = collections.defaultdict(list)
        for i, (lat, lng) in enumerate(verts):
            vgrid[(int(lat / cell), int(lng / cell))].append(i)
        for i, (lat, lng) in enumerate(verts):
            ci, cj = int(lat / cell), int(lng / cell)
            for di in (-1, 0, 1):
                for dj in (-1, 0, 1):
                    for j in vgrid.get((ci + di, cj + dj), ()):
                        if j <= i:
                            continue
                        d = hav_km(lat, lng, verts[j][0], verts[j][1])
                        if 0.001 < d <= 0.08:
                            adj[i].append((j, d))
                            adj[j].append((i, d))
                            track_edges.add((i, j, round(d, 4)))
        # station snap
        cands = line_stations.get((op_name, line_name), {})
        if len(cands) < 2:
            stats["line_lt2_stations"] += 1
            continue
        sgrid = Grid(cell=0.005)
        for i, (lat, lng) in enumerate(verts):
            sgrid.add(i, lat, lng)
        heap = []
        snap = {}
        for node_i, (lat, lng) in cands.items():
            v, d = sgrid.nearest(lat, lng, 0.6)
            if v is None:
                stats["station_snap_fail"] += 1
                continue
            snap[node_i] = d
            heapq.heappush(heap, (d, v, node_i))
        label = {}  # vertex -> (stationNode, dist incl. snap offset)
        while heap:
            d, v, node_i = heapq.heappop(heap)
            if v in label:
                continue
            label[v] = (node_i, d)
            for to, w in adj[v]:
                if to not in label:
                    heapq.heappush(heap, (d + w, to, node_i))
        oi = intern(ops, op_idx, op_name)
        li = intern(lines, line_idx, line_name)
        for a_v, b_v, w in track_edges:
            if a_v not in label or b_v not in label:
                continue
            na, da = label[a_v]
            nb, db = label[b_v]
            if na == nb:
                continue
            km = da + db + w - snap.get(na, 0) - snap.get(nb, 0)
            if km < 0.05:
                continue
            key = (min(na, nb), max(na, nb), oi, li)
            if key not in edge_map or km < edge_map[key][0]:
                edge_map[key] = (km, int(kind))
            stats["edge_pairs"] += 1
    edges = [[a, b, max(1, round(km * 10)), oi, li, kind]
             for (a, b, oi, li), (km, kind) in sorted(edge_map.items())]
    print("section stats:", dict(stats))
    print(f"edges: {len(edges)}, ops: {len(ops)}, lines: {len(lines)}")

    # --- walk transfer edges (<=500m, different nodes) ---
    wgrid = Grid(cell=0.005)
    for i, n in enumerate(nodes):
        wgrid.add(i, n["lat"], n["lng"])
    walk_oi = intern(ops, op_idx, "徒歩")
    walk_li = intern(lines, line_idx, "徒歩連絡")
    walk_count = 0
    seen_pairs = set()
    for i, n in enumerate(nodes):
        ci, cj = int(n["lat"] / 0.005), int(n["lng"] / 0.005)
        for di in (-1, 0, 1):
            for dj in (-1, 0, 1):
                for j, la, ln in wgrid.map.get((ci + di, cj + dj), ()):
                    if j <= i or (i, j) in seen_pairs:
                        continue
                    d = hav_km(n["lat"], n["lng"], la, ln)
                    if d <= 0.5:
                        seen_pairs.add((i, j))
                        edges.append([i, j, max(1, round(d * 10)), walk_oi, walk_li, 9])
                        walk_count += 1
    print(f"walk edges: {walk_count}")

    # --- repair: 同一路線内で断片化した成分を近接駅同士で接続 ---
    # (線路ポリラインの隙間等で隣接エッジが欠けた箇所の補修。距離は直線×1.15)
    line_edges = collections.defaultdict(list)
    for e in edges:
        if e[5] != 9:
            line_edges[(e[3], e[4])].append(e)
    repairs = 0
    for (op_name, line_name), stations in line_stations.items():
        oi = op_idx.get(op_name)
        li = line_idx.get(line_name)
        if oi is None or li is None or len(stations) < 2:
            continue
        parent = {n: n for n in stations}

        def find(x):
            while parent[x] != x:
                parent[x] = parent[parent[x]]
                x = parent[x]
            return x

        for a, b, *_ in line_edges.get((oi, li), []):
            if a in parent and b in parent:
                parent[find(a)] = find(b)
        while True:
            comps = collections.defaultdict(list)
            for n in stations:
                comps[find(n)].append(n)
            if len(comps) <= 1:
                break
            comp_list = list(comps.values())
            best = None
            for ci in range(len(comp_list)):
                for cj in range(ci + 1, len(comp_list)):
                    for a in comp_list[ci]:
                        for b in comp_list[cj]:
                            d = hav_km(nodes[a]["lat"], nodes[a]["lng"],
                                       nodes[b]["lat"], nodes[b]["lng"])
                            if best is None or d < best[0]:
                                best = (d, a, b)
            if best is None or best[0] > 20:
                break
            d, a, b = best
            kind = next((e[5] for e in line_edges.get((oi, li), [])), 4)
            edges.append([a, b, max(5, round(d * 1.15 * 10)), oi, li, kind])
            parent[find(a)] = find(b)
            repairs += 1
    print(f"repair edges: {repairs}")

    # connectivity check
    adj = collections.defaultdict(set)
    for a, b, *_ in edges:
        adj[a].add(b)
        adj[b].add(a)
    isolated = [i for i in range(len(nodes)) if i not in adj]
    print(f"isolated nodes: {len(isolated)}", [nodes[i]["name"] for i in isolated[:10]])
    seen, comps = set(), []
    for i in range(len(nodes)):
        if i in seen or i not in adj:
            continue
        stack, comp = [i], 0
        while stack:
            x = stack.pop()
            if x in seen:
                continue
            seen.add(x)
            comp += 1
            stack.extend(adj[x])
        comps.append(comp)
    print(f"components: {len(comps)}, largest: {sorted(comps, reverse=True)[:8]}")

    # --- map existing stations to nodes (name + proximity) ---
    data = load_existing_stations()
    stations = data["stations"]
    by_name = collections.defaultdict(list)
    for i, n in enumerate(nodes):
        by_name[n["name"]].append(i)
    station_node = []
    mstats = collections.Counter()
    for r in stations:
        name, lat, lng = r[0], r[2], r[3]
        cand = by_name.get(name, [])
        best, best_d = None, 2.0
        for i in cand:
            d = hav_km(lat, lng, nodes[i]["lat"], nodes[i]["lng"])
            if d < best_d:
                best, best_d = i, d
        if best is None:
            # name mismatch: nearest node within 300m regardless of name
            best, best_d = grid.nearest(lat, lng, 0.3)
            mstats["by_proximity" if best is not None else "unmatched"] += 1
        else:
            mstats["by_name"] += 1
        station_node.append(-1 if best is None else best)
    print(f"existing stations: {len(stations)}, mapping: {dict(mstats)}")
    unmatched = [stations[i][0] for i, v in enumerate(station_node) if v < 0]
    print("unmatched sample:", unmatched[:20])

    out = {
        "nodes": nodes,
        "edges": edges,
        "ops": ops,
        "lines": lines,
        "stationNode": station_node,
    }
    dest = ROOT / "data-src" / "graph.json"
    dest.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"wrote {dest} ({dest.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
