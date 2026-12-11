// Node test harness: extract data scripts + engine from public/index.html and validate.
const fs = require("fs");
const path = require("path");
const html = fs.readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");

const b64scripts = [...html.matchAll(/data:application\/javascript;base64,([A-Za-z0-9+/=]+)/g)]
  .map(m => Buffer.from(m[1], "base64").toString("utf8"));
const start = html.indexOf("// ================= 計算エンジン =================");
const endMarker = "// ================= 計算エンジン ここまで =================";
const end = html.indexOf(endMarker) + endMarker.length;
const engine = html.slice(start, end);

const code = b64scripts.join("\n") + "\n" + engine + `
;module.exports = { STATIONS, NAME_INDEX, routeBetween, rankStations, buildGraph, dijkstraFrom };
`;
const mod = { exports: {} };
new Function("module", "exports", code)(mod, mod.exports);
const { STATIONS, NAME_INDEX, routeBetween, rankStations } = mod.exports;

function station(name) {
  const cands = NAME_INDEX[name];
  if (!cands) throw new Error("not found: " + name);
  return cands.reduce((a, b) => (b.lines.length > a.lines.length ? b : a));
}

const cases = [
  ["武蔵小金井", "三鷹台", 349, null],
  ["西大井", "池袋", 341, 22],
  ["下北沢", "三鷹台", 210, null],
  ["保谷", "池袋", 284, 20],
  ["大宮", "東京", 616, null],
  ["大宮", "横浜", 925, null],
  ["横浜", "池袋", 518, null],
];
console.log("== leg validation (routeBetween, OVERRIDES優先) ==");
for (const [a, b, realFare, realTime] of cases) {
  const r = routeBetween(station(a), station(b));
  const err = ((r.fare - realFare) / realFare * 100).toFixed(1);
  console.log(`${a}→${b}: 推定${r.fare}円/${r.time}分/乗換${r.transfers}回 実${realFare}円 誤差${err}% ${r.line}`);
}

console.log("\n== 2人ケース ランキング (balance) ==");
for (const [a, b] of [["武蔵小金井", "下北沢"], ["西大井", "保谷"], ["大宮", "横浜"]]) {
  const t0 = Date.now();
  const ranking = rankStations([station(a), station(b)], "balance");
  const ms = Date.now() - t0;
  console.log(`${a} × ${b} (${ms}ms, 候補${ranking.length}駅)`);
  for (const r of ranking.slice(0, 5)) {
    console.log(`  ${r.station.name} 合計${r.totalFare}円 差${r.diff}円 合計${r.totalTime}分 ` +
      r.legs.map(l => `${l.fare}円/${l.time}分/${l.line}`).join(" | "));
  }
}

console.log("\n== 全モード動作 + 計算時間 ==");
for (const mode of ["balance", "cheap", "fair", "fast"]) {
  const t0 = Date.now();
  const ranking = rankStations([station("武蔵小金井"), station("下北沢")], mode);
  console.log(`${mode}: ベスト=${ranking[0].station.name} 合計${ranking[0].totalFare}円 合計${ranking[0].totalTime}分 (${Date.now() - t0}ms)`);
}
const t0 = Date.now();
rankStations([station("札幌"), station("博多"), station("東京"), station("大阪")], "balance");
console.log(`4人・全国規模: ${Date.now() - t0}ms`);
