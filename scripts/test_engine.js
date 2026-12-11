// Node test harness: extract data scripts + engine from public/index.html and validate.
// 検証セットの実運賃はIC運賃。出典は各行コメント参照(2026-12-11確認)。
const fs = require("fs");
const path = require("path");
const html = fs.readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");

const b64scripts = [...html.matchAll(/data:application\/javascript;base64,([A-Za-z0-9+/=]+)/g)]
  .map(m => Buffer.from(m[1], "base64").toString("utf8"));
const start = html.indexOf("// ================= 計算エンジン =================");
const endMarker = "// ================= 計算エンジン ここまで =================";
const end = html.indexOf(endMarker) + endMarker.length;
const engine = html.slice(start, end);

const code = b64scripts.join("\n") + "\n" + engine +
  `\n;module.exports = { STATIONS, NAME_INDEX, routeBetween, rankStations, buildGraph, dijkstraFrom };\n`;
const mod = { exports: {} };
new Function("module", "exports", code)(mod, mod.exports);
const { NAME_INDEX, routeBetween, rankStations } = mod.exports;

function station(name) {
  const cands = NAME_INDEX[name];
  if (!cands) throw new Error("not found: " + name);
  return cands.reduce((a, b) => (b.lines.length > a.lines.length ? b : a));
}

// [出発, 到着, 実運賃(IC), 実所要分(null=未確認), 実乗換回数(null=未確認), 出典]
const cases = [
  // 本人指摘の実例(2026-12-11)
  ["国分寺", "落合", 519, 33, 1, "本人提示(JR341+メトロ178)"],
  ["押上〈スカイツリー前〉", "落合", 252, 38, 1, "駅探 2026/12/04検索"],
  ["牛田", "落合", 410, 52, 2, "駅探 最安(他に420円/50分/2回)"],
  ["武蔵小金井", "三鷹台", 349, null, 1, "本人提示"],
  ["西大井", "池袋", 341, 22, 0, "本人提示"],
  ["下北沢", "三鷹台", 210, null, 0, "本人提示(約)"],
  ["保谷", "池袋", 284, null, 0, "本人提示"],
  ["大宮", "東京", 616, null, 0, "本人提示/OVERRIDES"],
  ["大宮", "横浜", 925, null, 0, "本人提示/OVERRIDES"],
  ["横浜", "池袋", 518, null, 0, "本人提示/OVERRIDES"],
  ["東京", "大阪", 8910, null, 0, "本人提示(約)"],
  // 追加検証(事業者跨ぎ・直通・私鉄・JR)
  ["新宿", "町田", 387, null, 0, "NAVITIME 2026/12/02検索(小田急)"],
  ["品川", "羽田空港第1・第2ターミナル", 327, null, 0, "NAVITIME(京急直通)"],
  ["池袋", "大宮", 440, 25, 0, "乗換案内 2026/11/30検索(湘南新宿ライン)"],
  ["渋谷", "横浜", 309, 31, 0, "駅探(東急東横線)"],
  ["北千住", "大手町", 209, 16, 0, "駅探(千代田線)"],
  ["吉祥寺", "新宿", 253, 16, 0, "駅探 2026/12/10検索(JR中央線快速)"],
  ["立川", "八王子", 209, 11, 0, "駅探 2026/12検索(JR中央線)"],
  ["船橋", "東京", 440, 26, 0, "NAVITIME 2026/11/27検索(総武線快速)"],
  ["川崎", "品川", 253, 9, 0, "駅探 2026/10/13検索(JR東海道線)"],
  ["東京", "成田空港（第１旅客ターミナル）", 1408, 88, 0, "NAVITIME 2026/05/09検索(総武快速+成田線直通)"],
  ["浅草", "羽田空港第1・第2ターミナル", 635, null, 0, "NAVITIME(都営272+京急363直通)"],
  ["和光市", "渋谷", 293, null, 0, "NAVITIME 2026/12/02検索(副都心線直通)"],
  ["新宿", "橋本", 409, null, 0, "駅探 2026/12/04検索(京王+相模原線直通)"],
  ["横浜", "元町・中華街", 224, 9, 0, "駅探 2026/11/17検索(みなとみらい線)"],
  ["渋谷", "元町・中華街", 540, null, 0, "2026年記事(東急310+みなとみらい230直通)"],
];
console.log("== leg validation (routeBetween, OVERRIDES優先) ==");
let over5 = 0, trMismatch = 0;
for (const [a, b, realFare, realTime, realTr, src] of cases) {
  let r;
  try { r = routeBetween(station(a), station(b)); }
  catch (e) { console.log(`${a}→${b}: ERROR ${e.message}`); continue; }
  const err = (r.fare - realFare) / realFare * 100;
  if (Math.abs(err) > 5) over5++;
  const trOk = realTr === null || r.transfers === realTr;
  if (!trOk) trMismatch++;
  console.log(`${a}→${b}: 推定${r.fare}円/${r.time}分/乗換${r.transfers}回 実${realFare}円` +
    `${realTime ? "/" + realTime + "分" : ""}${realTr !== null ? "/乗換" + realTr + "回" : ""}` +
    ` 誤差${err >= 0 ? "+" : ""}${err.toFixed(1)}%${trOk ? "" : " [乗換不一致]"} ${r.line} (${src})`);
}
console.log(`\n運賃誤差±5%超: ${over5}/${cases.length}区間, 乗換不一致: ${trMismatch}区間`);

console.log("\n== 2人ケース ランキング (balance) ==");
for (const [a, b] of [["武蔵小金井", "下北沢"], ["西大井", "保谷"], ["大宮", "横浜"], ["国分寺", "牛田"]]) {
  const t0 = Date.now();
  const ranking = rankStations([station(a), station(b)], "balance");
  const ms = Date.now() - t0;
  console.log(`${a} × ${b} (${ms}ms, 候補${ranking.length}駅)`);
  for (const r of ranking.slice(0, 5)) {
    console.log(`  ${r.station.name} 合計${r.totalFare}円 差${r.diff}円 合計${r.totalTime}分 ` +
      r.legs.map(l => `${l.fare}円/${l.time}分/乗換${l.transfers}/${l.line}`).join(" | "));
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
