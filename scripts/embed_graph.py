#!/usr/bin/env python3
"""Embed GRAPH_DATA (from data-src/graph.json) and scripts/engine.js into public/index.html.

- GRAPH_DATA: edges/ops/lines/stationNode as base64 JS (same pattern as STATION_DATA)
- Engine section between markers is replaced by scripts/engine.js,
  preserving the existing OVERRIDES block.
- fineprint に国土数値情報の出典表記を追加する。
"""
import base64
import json
import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parent.parent
html_path = ROOT / "public/index.html"
html = html_path.read_text(encoding="utf-8")

graph = json.load(open(ROOT / "data-src/graph.json", encoding="utf-8"))
graph_data = {
    "edges": graph["edges"],
    "ops": graph["ops"],
    "lines": graph["lines"],
    "stationNode": graph["stationNode"],
}
js = "var GRAPH_DATA=" + json.dumps(graph_data, ensure_ascii=False, separators=(",", ":")) + ";"
b64 = base64.b64encode(js.encode("utf-8")).decode()
graph_script = f'    <script src="data:application/javascript;base64,{b64}"></script>\n'

# GRAPH_DATA script: 2番目のbase64スクリプトを置換、無ければSTATION_DATA直後に挿入
script_pat = r'    <script src="data:application/javascript;base64,[A-Za-z0-9+/=]+"></script>\n'
scripts = list(re.finditer(script_pat, html))
assert scripts, "STATION_DATA script not found"
if len(scripts) >= 2:
    m = scripts[1]
    html = html[:m.start()] + graph_script + html[m.end():]
else:
    m = scripts[0]
    html = html[:m.end()] + graph_script + html[m.end():]

# preserve OVERRIDES block
m = re.search(r'    var OVERRIDES = \{.*?\n    \};', html, re.S)
assert m, "OVERRIDES block not found"
overrides = m.group(0)

engine = (ROOT / "scripts/engine.js").read_text(encoding="utf-8")
assert "/*__OVERRIDES__*/" in engine
engine = engine.replace("/*__OVERRIDES__*/", overrides)

start_marker = "    // ================= 計算エンジン ================="
end_marker = "    // ================= 計算エンジン ここまで ================="
start = html.index(start_marker)
end = html.index(end_marker) + len(end_marker)
html = html[:start] + engine.rstrip("\n") + html[end:]

# fineprint: 出典表記と計算方式の説明を更新
old_fine = "運賃・所要時間・乗り換えは駅間の距離などから計算した目安です。実際の運賃・時刻表とは異なる場合があります。"
new_fine = ("運賃・所要時間・乗り換えは、実際の路線グラフ（国土交通省「国土数値情報」鉄道データを加工して作成）と"
            "事業者別運賃表から計算した目安です。実際の運賃・時刻表とは異なる場合があります。")
if old_fine in html:
    html = html.replace(old_fine, new_fine, 1)

html_path.write_text(html, encoding="utf-8")
print(f"index.html: {html_path.stat().st_size:,} bytes, graph js {len(js):,} bytes")
