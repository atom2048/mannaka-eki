#!/usr/bin/env python3
"""Prototype: single-label Dijkstra per (node, operator-group), generalized cost.
Mirrors planned JS engine."""
import collections
import heapq
import json
import pathlib
import sys
import time

sys.path.insert(0, str(pathlib.Path(__file__).parent))
from fare_tables import fare_for, op_group, table_for_op

ROOT = pathlib.Path(__file__).resolve().parent.parent
g = json.load(open(ROOT / "data-src/graph.json", encoding="utf-8"))
nodes, edges, ops, lines = g["nodes"], g["edges"], g["ops"], g["lines"]

group_ids, op_group_id, op_table = {}, [], []
for op in ops:
    grp = op_group(op)
    if grp not in group_ids:
        group_ids[grp] = len(group_ids)
    op_group_id.append(group_ids[grp])
    op_table.append(table_for_op(op))


def speed_kmh(oi, kind):
    # kind: 2=JR, 3=公営地下鉄, 4=私鉄, 5=新交通等
    if op_table[oi] in ("metro", "toei", "subway"):
        return 34
    if op_table[oi] == "jr":
        return 65
    if kind == 5:
        return 38
    if op_table[oi] == "private":
        return 42
    return 50


WALK_OP = ops.index("徒歩") if "徒歩" in ops else -1
adj = collections.defaultdict(list)
for a, b, km10, oi, li, kind in edges:
    km = km10 / 10
    if oi == WALK_OP:
        t = km / 4.8 * 60 + 3
    else:
        t = km / speed_kmh(oi, kind) * 60 + 0.35
    adj[a].append((b, km, oi, li, t))
    adj[b].append((a, km, oi, li, t))

byname = collections.defaultdict(list)
for i, n in enumerate(nodes):
    byname[n["name"]].append(i)

LAMBDA_TIME = 8
TRANSFER_PENALTY_MIN = 4


def dijkstra(src_nodes, time_optimal=False, t_max=1e9):
    # state (node, group) -> [cost, fare, seg_km, time, transfers, prev_state, line_idx]
    best = {}
    heap = []
    for s in src_nodes:
        st = (s, -1)
        best[st] = [0, 0, 0, 0, 0, None, -1]
        heapq.heappush(heap, (0, st))
    while heap:
        cost, st = heapq.heappop(heap)
        cur = best.get(st)
        if cur is None or cost > cur[0] + 1e-9:
            continue
        node, group = st
        _, fare, seg_km, t, transfers, _, _ = cur
        if t > t_max:
            continue
        for to, km, oi, eli, et in adj[node]:
            if oi == WALK_OP:
                nst = (to, -2)
                ncost = (t + et) if time_optimal else fare + LAMBDA_TIME * (t + et)
                old = best.get(nst)
                if old is None or ncost < old[0] - 1e-9:
                    best[nst] = [ncost, fare, 0, t + et, transfers, st, eli]
                    heapq.heappush(heap, (ncost, nst))
                continue
            ng = op_group_id[oi]
            if ng == group:
                nseg = seg_km + km
                nfare = fare - fare_for(op_table[oi], seg_km) + fare_for(op_table[oi], nseg)
                nt, ntr = t + et, transfers
            else:
                nseg = km
                nfare = fare + fare_for(op_table[oi], km)
                nt = t + et + (TRANSFER_PENALTY_MIN if group not in (-1, -2) else 0)
                ntr = transfers + (1 if (group not in (-1, -2) or fare > 0) else 0)
            ncost = nt if time_optimal else nfare + LAMBDA_TIME * nt
            nst = (to, ng)
            old = best.get(nst)
            if old is None or ncost < old[0] - 1e-9:
                best[nst] = [ncost, nfare, nseg, nt, ntr, st, eli]
                heapq.heappush(heap, (ncost, nst))
    # best per node
    per_node = {}
    for (node, group), v in best.items():
        if node not in per_node or v[0] < per_node[node][1][0]:
            per_node[node] = ((node, group), v)
    return best, per_node


def leg(a_name, b_name, time_optimal=False):
    best, per_node = dijkstra(byname[a_name], time_optimal)
    cand = [per_node[d] for d in byname[b_name] if d in per_node]
    if not cand:
        return None
    st, v = min(cand, key=lambda x: x[1][0])
    seq, x = [], st
    while x is not None:
        li = best[x][6]
        if li != -1:
            seq.append(lines[li])
        x = best[x][5]
    seq.reverse()
    uniq = []
    for s in seq:
        if not uniq or uniq[-1] != s:
            uniq.append(s)
    return {"fare": v[1], "time": round(v[3]), "transfers": v[4], "lines": uniq}


if __name__ == "__main__":
    cases = [
        ("武蔵小金井", "三鷹台", 349, None),
        ("西大井", "池袋", 341, 22),
        ("下北沢", "三鷹台", 210, None),
        ("保谷", "池袋", 284, 20),
        ("大宮", "東京", 616, None),
        ("大宮", "横浜", 925, None),
        ("横浜", "池袋", 518, None),
    ]
    t0 = time.time()
    for a, b, real_fare, real_time in cases:
        r = leg(a, b)
        err = (r["fare"] - real_fare) / real_fare * 100
        print(f"{a}→{b}: 推定{r['fare']}円/{r['time']}分/乗換{r['transfers']}回 "
              f"実{real_fare}円 誤差{err:+.1f}% {'・'.join(r['lines'])}")
    print(f"elapsed {time.time()-t0:.2f}s for {len(cases)} full Dijkstras")
