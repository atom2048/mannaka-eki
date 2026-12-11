    // ================= 計算エンジン =================
    // 駅データ: data:application/javascript;base64 の STATION_DATA
    // stations の各行: [駅名, よみ(ひらがな), 緯度, 経度, 都道府県コード(1-47), 路線index配列]
    // 路線グラフ: GRAPH_DATA(国土交通省 国土数値情報 鉄道データ N02-23 から構築。
    //   駅ノード間の隣接エッジ[距離・事業者・路線]と、既存駅→ノード対応表)
    // 運賃は事業者ごとの乗車距離に事業者別運賃表を適用して積算する
    // (事業者を跨ぐ乗り換えでは初乗り運賃が二重にかかる実態を再現)。
    var PREFS = STATION_DATA.prefs;
    var STATIONS = STATION_DATA.stations.map(function (r, i) {
      return {
        id: i, name: r[0], reading: r[1], lat: r[2], lng: r[3],
        pref: r[4], prefName: PREFS[r[4] - 1],
        lines: r[5].map(function (li) { return STATION_DATA.lines[li]; })
      };
    });
    // 同名駅(例:全国に複数ある「大和」など)は名前ごとに配列で保持し、候補選択で区別する
    var NAME_INDEX = {};
    STATIONS.forEach(function (s) {
      if (!NAME_INDEX[s.name]) NAME_INDEX[s.name] = [];
      NAME_INDEX[s.name].push(s);
    });
    var TOKYO_STATION = NAME_INDEX["東京"] ? NAME_INDEX["東京"][0] : null;

    // 検証データ・運賃が確定している主要ペア(双方向)。fare=円, time=分
    function ov(fare, time, transfers, line) { return { fare: fare, time: time, transfers: transfers, line: line }; }
    /*__OVERRIDES__*/
    function overrideFor(a, b) {
      // 確定データは首都圏(埼玉・千葉・東京・神奈川)の駅同士のペアにだけ適用する
      var kanto = function (s) { return s.pref >= 11 && s.pref <= 14; };
      if (!kanto(a) || !kanto(b)) return null;
      return OVERRIDES[a.name + "|" + b.name] || OVERRIDES[b.name + "|" + a.name] || null;
    }

    function haversineKm(a, b) {
      var R = 6371, dLat = (b.lat - a.lat) * Math.PI / 180, dLng = (b.lng - a.lng) * Math.PI / 180;
      var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(a.lat * Math.PI / 180) * Math.cos(b.lat * Math.PI / 180) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
      return 2 * R * Math.asin(Math.sqrt(h));
    }

    // ---- 事業者別運賃表(IC運賃目安。scripts/fare_tables.py と同期) ----
    var FARE_TABLES = {
      jr:      { tiers: [[3,150],[6,170],[10,209],[15,255],[20,341],[25,435],[30,525],[35,615],[40,705],[45,795],[50,885],[60,1020],[70,1190],[80,1360],[90,1530],[100,1690]], perKm: 16.0 },
      metro:   { tiers: [[6,178],[11,209],[19,252],[27,293],[40,335]], perKm: 8 },
      toei:    { tiers: [[4,178],[9,220],[15,272],[21,324],[27,377],[40,430]], perKm: 9 },
      subway:  { tiers: [[6,180],[11,220],[19,270],[27,320],[40,370]], perKm: 8 },
      keio:    { tiers: [[3,140],[6,160],[9,210],[13,220],[17,250],[21,280],[25,310],[30,350],[40,420],[50,500],[60,580]], perKm: 8 },
      odakyu:  { tiers: [[3,140],[6,160],[10,190],[14,220],[18,260],[22,300],[27,340],[32,390],[40,470],[50,560],[60,650],[80,820]], perKm: 8.5 },
      tokyu:   { tiers: [[4,140],[7,170],[11,210],[15,240],[20,280],[25,320],[30,360],[40,440]], perKm: 8 },
      seibu:   { tiers: [[4,157],[7,188],[10,220],[12,252],[16,284],[20,330],[25,390],[30,450],[40,560],[50,670],[60,780],[80,980]], perKm: 10 },
      tobu:    { tiers: [[4,150],[7,190],[10,220],[14,260],[18,310],[23,360],[28,410],[35,480],[45,580],[60,730],[80,920],[100,1100]], perKm: 9 },
      keisei:  { tiers: [[3,150],[6,190],[10,240],[14,290],[18,340],[23,400],[30,490],[40,620],[60,840],[80,1060]], perKm: 10 },
      keikyu:  { tiers: [[3,150],[6,190],[10,240],[14,280],[18,330],[23,400],[30,460],[40,560],[60,760]], perKm: 9.5 },
      sotetsu: { tiers: [[4,150],[7,190],[11,230],[15,270],[20,320],[25,370],[30,420],[40,510]], perKm: 9 },
      mm:      { tiers: [[3,190],[5,230],[8,280]], perKm: 9 },
      private: { tiers: [[3,160],[6,200],[10,240],[15,300],[20,360],[25,420],[30,480],[40,600],[50,720],[60,840],[80,1060],[100,1280]], perKm: 11 }
    };
    var OP_TABLE_NAME = {
      "東京地下鉄": "metro", "東京都": "toei", "京王電鉄": "keio",
      "小田急電鉄": "odakyu", "東急電鉄": "tokyu", "西武鉄道": "seibu",
      "東武鉄道": "tobu", "京成電鉄": "keisei", "京浜急行電鉄": "keikyu",
      "相模鉄道": "sotetsu", "横浜高速鉄道": "mm",
      "横浜市": "subway", "大阪市高速電気軌道": "subway", "名古屋市": "subway",
      "京都市": "subway", "神戸市": "subway", "福岡市": "subway",
      "札幌市": "subway", "仙台市": "subway"
    };
    function tableKeyForOp(opName) {
      if (opName.indexOf("旅客鉄道") >= 0) return "jr";
      return OP_TABLE_NAME[opName] || "private";
    }
    function fareForTable(key, km) {
      if (km <= 0) return 0;
      var t = FARE_TABLES[key];
      for (var i = 0; i < t.tiers.length; i++) {
        if (km <= t.tiers[i][0]) return t.tiers[i][1];
      }
      var last = t.tiers[t.tiers.length - 1];
      return last[1] + Math.round((km - last[0]) * t.perKm / 10) * 10;
    }

    // ---- 路線グラフ ----
    var GRAPH = null; // {adj, opGroup, opTable, walkOp, stationNode, lines}
    function buildGraph() {
      if (GRAPH) return GRAPH;
      var ops = GRAPH_DATA.ops;
      var groupIds = {}, opGroup = [], opTable = [];
      ops.forEach(function (op) {
        // JR各社は運賃を通し計算、それ以外は事業者ごとに初乗りがかかる
        var grp = op.indexOf("旅客鉄道") >= 0 ? "JR" : op;
        if (!(grp in groupIds)) groupIds[grp] = Object.keys(groupIds).length;
        opGroup.push(groupIds[grp]);
        opTable.push(tableKeyForOp(op));
      });
      var walkOp = ops.indexOf("徒歩");
      // 直通運転ペア(路線名が変わっても乗り換えなし)。キー: "事業者|路線"
      var THROUGH_PAIRS = [
        // JR各線の直通(湘南新宿ライン・上野東京ライン・京浜東北線・中央総武直通等)
        ["東日本旅客鉄道|中央線","東日本旅客鉄道|総武線"],["東日本旅客鉄道|中央線","東日本旅客鉄道|青梅線"],
        ["東日本旅客鉄道|中央線","東日本旅客鉄道|五日市線"],["東日本旅客鉄道|青梅線","東日本旅客鉄道|五日市線"],
        ["東日本旅客鉄道|東北線","東日本旅客鉄道|赤羽線"],["東日本旅客鉄道|東北線","東日本旅客鉄道|東海道線"],
        ["東日本旅客鉄道|東北線","東日本旅客鉄道|根岸線"],["東日本旅客鉄道|高崎線","東日本旅客鉄道|東海道線"],
        ["東日本旅客鉄道|常磐線","東日本旅客鉄道|東海道線"],["東日本旅客鉄道|赤羽線","東日本旅客鉄道|山手線"],
        ["東日本旅客鉄道|赤羽線","東日本旅客鉄道|横須賀線"],["東日本旅客鉄道|赤羽線","東日本旅客鉄道|東海道線"],
        ["東日本旅客鉄道|山手線","東日本旅客鉄道|東海道線"],["東日本旅客鉄道|山手線","東日本旅客鉄道|横須賀線"],
        ["東日本旅客鉄道|東海道線","東日本旅客鉄道|伊東線"],["東日本旅客鉄道|横須賀線","東日本旅客鉄道|総武線"],
        ["東日本旅客鉄道|総武線","東日本旅客鉄道|成田線"],["東日本旅客鉄道|総武線","東日本旅客鉄道|内房線"],
        ["東日本旅客鉄道|総武線","東日本旅客鉄道|外房線"],["東日本旅客鉄道|内房線","東日本旅客鉄道|外房線"],
        ["東日本旅客鉄道|成田線","東日本旅客鉄道|鹿島線"],["東日本旅客鉄道|横浜線","東日本旅客鉄道|根岸線"],
        ["東日本旅客鉄道|川越線","東日本旅客鉄道|赤羽線"],["東日本旅客鉄道|川越線","東京臨海高速鉄道|臨海副都心線"],
        ["東日本旅客鉄道|赤羽線","東京臨海高速鉄道|臨海副都心線"],["東日本旅客鉄道|京葉線","東日本旅客鉄道|武蔵野線"],
        ["東日本旅客鉄道|中央線","東日本旅客鉄道|篠ノ井線"],["東日本旅客鉄道|篠ノ井線","東日本旅客鉄道|信越線"],
        ["東日本旅客鉄道|東北線","東日本旅客鉄道|山手線"],
        // 首都圏私鉄・地下鉄の相互直通
        ["東武鉄道|伊勢崎線","東京地下鉄|2号線日比谷線"],["東武鉄道|伊勢崎線","東京地下鉄|11号線半蔵門線"],
        ["東武鉄道|伊勢崎線","東武鉄道|日光線"],["東武鉄道|東上本線","東京地下鉄|8号線有楽町線"],
        ["東武鉄道|東上本線","東京地下鉄|13号線副都心線"],["西武鉄道|池袋線","西武鉄道|西武有楽町線"],
        ["西武鉄道|西武有楽町線","東京地下鉄|8号線有楽町線"],["西武鉄道|西武有楽町線","東京地下鉄|13号線副都心線"],
        ["東京地下鉄|8号線有楽町線","東京地下鉄|13号線副都心線"],["東急電鉄|東横線","横浜高速鉄道|みなとみらい21線"],
        ["東急電鉄|東横線","東京地下鉄|13号線副都心線"],["東急電鉄|目黒線","東京地下鉄|7号線南北線"],
        ["東急電鉄|目黒線","東京都|6号線三田線"],["東急電鉄|田園都市線","東京地下鉄|11号線半蔵門線"],
        ["小田急電鉄|小田原線","東京地下鉄|9号線千代田線"],["小田急電鉄|多摩線","小田急電鉄|小田原線"],
        ["京王電鉄|京王線","京王電鉄|相模原線"],["京王電鉄|京王線","東京都|10号線新宿線"],
        ["東京都|1号線浅草線","京浜急行電鉄|本線"],["京浜急行電鉄|本線","京浜急行電鉄|空港線"],
        ["京浜急行電鉄|本線","京浜急行電鉄|久里浜線"],["京浜急行電鉄|本線","京浜急行電鉄|逗子線"],
        ["東京都|1号線浅草線","京成電鉄|押上線"],["京成電鉄|押上線","京成電鉄|本線"],
        ["京成電鉄|本線","北総鉄道|北総線"],["北総鉄道|北総線","京成電鉄|成田空港線"],
        ["京成電鉄|本線","京成電鉄|成田空港線"],["京成電鉄|本線","芝山鉄道|芝山鉄道線"],
        ["東京地下鉄|5号線東西線","東葉高速鉄道|東葉高速線"],["東京地下鉄|7号線南北線","埼玉高速鉄道|埼玉高速鉄道線"],
        ["相模鉄道|相鉄本線","相模鉄道|相鉄新横浜線"],["相模鉄道|相鉄新横浜線","東急電鉄|東急新横浜線"],
        ["東急電鉄|東急新横浜線","東急電鉄|目黒線"],["東急電鉄|東急新横浜線","東急電鉄|東横線"],
        ["相模鉄道|相鉄新横浜線","東日本旅客鉄道|赤羽線"],["西武鉄道|新宿線","西武鉄道|拝島線"],
        ["西武鉄道|池袋線","西武鉄道|西武秩父線"],["京王電鉄|京王線","京王電鉄|高尾線"],
        ["西日本旅客鉄道|東海道線","西日本旅客鉄道|山陽線"],["西日本旅客鉄道|関西線","西日本旅客鉄道|大阪環状線"],
        ["西日本旅客鉄道|大阪環状線","西日本旅客鉄道|阪和線"],["西日本旅客鉄道|東海道線","西日本旅客鉄道|湖西線"],
        ["西日本旅客鉄道|湖西線","西日本旅客鉄道|北陸線"],["西日本旅客鉄道|関西線","西日本旅客鉄道|片町線"]
      ];
      var segIdOf = {};
      ops.forEach(function (op, oi) {
        GRAPH_DATA.lines.forEach(function (ln, li) { segIdOf[op + "|" + ln] = oi * 1024 + li; });
      });
      var throughSet = new Set();
      THROUGH_PAIRS.forEach(function (pr) {
        var a = segIdOf[pr[0]], b = segIdOf[pr[1]];
        if (a !== undefined && b !== undefined) {
          throughSet.add(a * 262144 + b);
          throughSet.add(b * 262144 + a);
        }
      });
      var adj = [];
      function speedKmh(oi, kind) {
        var tbl = opTable[oi];
        if (tbl === "metro" || tbl === "toei" || tbl === "subway") return 34;
        if (tbl === "jr") return 65;
        if (kind === 5) return 38; // 新交通・モノレール等
        if (tbl === "private") return 42;
        return 46;
      }
      GRAPH_DATA.edges.forEach(function (e) {
        var a = e[0], b = e[1], km = e[2] / 10, oi = e[3], li = e[4], kind = e[5];
        // 徒歩連絡は同一駅構内レベルの300m以内だけを使う。500m級の徒歩を許すと
        // 隣駅まで歩いて第二事業者の運賃を回避する経路が「乗り換えなし」で勝ってしまう
        // (例: 国分寺→落合が東中野から徒歩でJR運賃のみ341円になっていた)。
        if (oi === walkOp && km > 0.3) return;
        var t = oi === walkOp ? km / 4.8 * 60 + 3 : km / speedKmh(oi, kind) * 60 + 0.35;
        (adj[a] || (adj[a] = [])).push([b, km, oi, li, t]);
        (adj[b] || (adj[b] = [])).push([a, km, oi, li, t]);
      });
      GRAPH = { adj: adj, opGroup: opGroup, opTable: opTable, walkOp: walkOp,
                stationNode: GRAPH_DATA.stationNode, lines: GRAPH_DATA.lines,
                throughSet: throughSet };
      return GRAPH;
    }

    var LAMBDA_TIME = 8; // 経路選択における時間価値(円/分)
    var TRANSFER_COST = 30; // 経路選択における乗り換え1回のコスト換算(円)
    var TRANSFER_PENALTY_MIN = 4;
    // srcNode から全ノードへ Dijkstra。(ノード,事業者グループ)ごとに最良ラベル1つ。
    // 戻り値: node -> {fare, time, transfers, line}
    function dijkstraFrom(srcNode, timeOptimal, tMax) {
      var G = buildGraph();
      var best = new Map(); // stateKey -> label
      var heap = []; // [cost, stateKey]
      function heapPush(cost, key) {
        heap.push([cost, key]);
        var i = heap.length - 1;
        while (i > 0) {
          var p = (i - 1) >> 1;
          if (heap[p][0] <= heap[i][0]) break;
          var tmp = heap[p]; heap[p] = heap[i]; heap[i] = tmp; i = p;
        }
      }
      function heapPop() {
        var top = heap[0], last = heap.pop();
        if (heap.length) {
          heap[0] = last;
          var i = 0;
          for (;;) {
            var l = i * 2 + 1, r = l + 1, m = i;
            if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
            if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
            if (m === i) break;
            var tmp = heap[m]; heap[m] = heap[i]; heap[i] = tmp; i = m;
          }
        }
        return top;
      }
      // label: {cost,node,group,fare,segKm,time,transfers,prevKey,lineIdx,lastSeg}
      // 状態は (ノード, 事業者グループ, 直前に乗った路線) で分ける。
      // 乗り換えは事業者変更ではなく路線変更で数える(同一事業者内の
      // 路線変更も乗り換え1回。直通運転ペアだけ例外)。
      function stateKey(node, group, lastSeg) {
        return (node * 512 + (group + 2)) * 262144 + (lastSeg + 1);
      }
      var startKey = stateKey(srcNode, -1, -1);
      best.set(startKey, { cost: 0, node: srcNode, group: -1, fare: 0, segKm: 0,
                           time: 0, transfers: 0, prevKey: -1, lineIdx: -1, lastSeg: -1, lastLineIdx: -1 });
      heapPush(0, startKey);
      while (heap.length) {
        var popped = heapPop();
        var cost = popped[0], key = popped[1];
        var cur = best.get(key);
        if (!cur || cost > cur.cost + 1e-9) continue;
        if (cur.time > tMax) continue;
        var nbrs = G.adj[cur.node] || [];
        for (var i = 0; i < nbrs.length; i++) {
          var e = nbrs[i], to = e[0], km = e[1], oi = e[2], li = e[3], et = e[4];
          var nfare, nseg, nt, ntr, ngroup, nlastSeg;
          if (oi === G.walkOp) {
            // 徒歩連絡では事業者区間と直前路線を保持する(次に乗る路線との
            // 比較で乗り換えを数える)。運賃はかからない。
            ngroup = cur.group; nfare = cur.fare; nseg = cur.segKm;
            nt = cur.time + et; ntr = cur.transfers; nlastSeg = cur.lastSeg;
          } else {
            ngroup = G.opGroup[oi];
            nlastSeg = oi * 1024 + li;
            var lineChange = cur.lastSeg >= 0 && nlastSeg !== cur.lastSeg;
            // JR各社を跨いで同名路線が続く場合(東海道線など)は乗り換えではない
            if (lineChange && li === cur.lastLineIdx && ngroup === cur.group) lineChange = false;
            var through = lineChange && G.throughSet.has(cur.lastSeg * 262144 + nlastSeg);
            var isTransfer = lineChange && !through;
            ntr = cur.transfers + (isTransfer ? 1 : 0);
            nt = cur.time + et + (isTransfer ? TRANSFER_PENALTY_MIN : 0);
            if (ngroup === cur.group) {
              // 同一事業者グループ内は乗車距離を通しで運賃計算
              // (JR各社通し、メトロ内・私鉄内の路線変更も通し)
              nseg = cur.segKm + km;
              nfare = cur.fare - fareForTable(G.opTable[oi], cur.segKm)
                               + fareForTable(G.opTable[oi], nseg);
            } else {
              // 事業者を跨ぐと初乗り運賃が新たにかかる
              nseg = km;
              nfare = cur.fare + fareForTable(G.opTable[oi], km);
            }
          }
          var ncost = timeOptimal ? nt : nfare + LAMBDA_TIME * nt + TRANSFER_COST * ntr;
          var nkey = stateKey(to, ngroup, nlastSeg);
          var old = best.get(nkey);
          if (!old || ncost < old.cost - 1e-9) {
            best.set(nkey, { cost: ncost, node: to, group: ngroup, fare: nfare,
                             segKm: nseg, time: nt, transfers: ntr,
                             prevKey: key, lineIdx: li, lastSeg: nlastSeg,
                             lastLineIdx: oi === G.walkOp ? cur.lastLineIdx : li });
            heapPush(ncost, nkey);
          }
        }
      }
      // ノードごとの最良ラベルと路線名の復元
      var perNode = new Map();
      best.forEach(function (label) {
        var cur = perNode.get(label.node);
        if (!cur || label.cost < cur.cost) perNode.set(label.node, label);
      });
      var result = new Map();
      perNode.forEach(function (label, node) {
        var seq = [], x = label;
        while (x && x.lineIdx !== -1) {
          var name = G.lines[x.lineIdx] === "徒歩連絡" ? "徒歩" : G.lines[x.lineIdx];
          if (seq.indexOf(name) < 0) seq.push(name);
          x = best.get(x.prevKey);
        }
        seq.reverse();
        result.set(node, {
          fare: label.fare,
          time: Math.max(0, Math.round(label.time)),
          transfers: label.transfers,
          line: seq.length ? seq.join("・") : "待ち合わせ場所"
        });
      });
      return result;
    }

    // ---- フォールバック(グラフ未対応駅・到達不可時の距離推定) ----
    function fareForKm(railKm) {
      var tiers = [[3,150],[5,175],[7,200],[10,230],[13,270],[16,320],[20,390],[25,470],[30,560],[35,640],[40,720],[50,890],[60,1050],[70,1210],[80,1380],[90,1540],[100,1700]];
      for (var i = 0; i < tiers.length; i++) { if (railKm <= tiers[i][0]) return tiers[i][1]; }
      return 1700 + Math.round((railKm - 100) * 26 / 10) * 10;
    }
    function timeForKm(railKm, transfers) {
      var t;
      if (railKm <= 50) t = 4 + railKm * 1.05;
      else if (railKm <= 150) t = 4 + 52 + (railKm - 50) * 0.62;
      else t = 4 + 52 + 62 + (railKm - 150) * 0.32;
      return Math.max(3, Math.round(t + transfers * 6));
    }
    function estimateLeg(from, to) {
      var straight = haversineKm(from, to);
      var shared = null;
      for (var i = 0; i < from.lines.length; i++) {
        if (to.lines.indexOf(from.lines[i]) >= 0) { shared = from.lines[i]; break; }
      }
      var railKm = Math.max(1.5, straight * (shared ? 1.18 : 1.28));
      var transfers = shared ? 0 : (railKm > 160 ? 2 : 1);
      var fare = fareForKm(railKm);
      if (transfers >= 1 && railKm <= 60) fare += 120;
      return { fare: fare, time: timeForKm(railKm, transfers), transfers: transfers,
               line: shared ? shared : (from.lines[0] + " ほか") };
    }

    // from駅 → to駅 の片道 {fare, time, transfers, line}
    var routeCache = {};
    function routeBetween(from, to) {
      if (from.id === to.id) return { fare: 0, time: 0, transfers: 0, line: "待ち合わせ場所" };
      var o = overrideFor(from, to);
      if (o) return { fare: o.fare, time: o.time, transfers: o.transfers, line: o.line };
      var G = buildGraph();
      var fromNode = G.stationNode[from.id], toNode = G.stationNode[to.id];
      if (fromNode >= 0 && toNode >= 0) {
        if (!routeCache[from.id]) {
          routeCache[from.id] = dijkstraFrom(fromNode, false, 1e9);
        }
        var leg = routeCache[from.id].get(toNode);
        if (leg) return leg;
      }
      return estimateLeg(from, to);
    }

    // 候補駅: 全員の重心から「最遠ペア距離の0.75倍+30km」以内にある全国の駅。
    // 遠距離の組み合わせでも常識外れに遠い駅が勝たない範囲に絞る
    function candidateStations(personStations) {
      var cLat = 0, cLng = 0;
      personStations.forEach(function (p) { cLat += p.lat; cLng += p.lng; });
      var center = { lat: cLat / personStations.length, lng: cLng / personStations.length };
      var maxPair = 0;
      for (var i = 0; i < personStations.length; i++) {
        for (var j = i + 1; j < personStations.length; j++) {
          maxPair = Math.max(maxPair, haversineKm(personStations[i], personStations[j]));
        }
      }
      var radius = Math.max(70, maxPair * 0.75 + 30);
      var list = STATIONS.filter(function (s) { return haversineKm(center, s) <= radius; });
      if (list.length < 12) {
        list = STATIONS.map(function (s) { return { s: s, d: haversineKm(center, s) }; })
          .sort(function (a, b) { return a.d - b.d; })
          .slice(0, 80).map(function (x) { return x.s; });
      }
      personStations.forEach(function (p) { if (list.indexOf(p) < 0) list.push(p); });
      return list;
    }
    // 全候補駅を評価してモード順にソートした配列を返す
    function rankStations(personStations, mode) {
      var G = buildGraph();
      var maxPair = 0;
      for (var i = 0; i < personStations.length; i++) {
        for (var j = i + 1; j < personStations.length; j++) {
          maxPair = Math.max(maxPair, haversineKm(personStations[i], personStations[j]));
        }
      }
      var tMax = Math.max(240, maxPair * 3);
      // 各人について1回だけ全ノード探索する
      var searches = personStations.map(function (p) {
        var node = G.stationNode[p.id];
        if (node < 0) return null;
        return dijkstraFrom(node, mode === "fast", tMax);
      });
      var results = candidateStations(personStations).map(function (cand) {
        var candNode = G.stationNode[cand.id];
        var legs = personStations.map(function (p, pi) {
          if (p.id === cand.id) return { fare: 0, time: 0, transfers: 0, line: "待ち合わせ場所" };
          var o = overrideFor(p, cand);
          if (o) return { fare: o.fare, time: o.time, transfers: o.transfers, line: o.line };
          if (searches[pi] && candNode >= 0) {
            var leg = searches[pi].get(candNode);
            if (leg) return leg;
          }
          return estimateLeg(p, cand);
        });
        var totalFare = legs.reduce(function (s, l) { return s + l.fare; }, 0);
        var totalTime = legs.reduce(function (s, l) { return s + l.time; }, 0);
        var fares = legs.map(function (l) { return l.fare; });
        var diff = Math.max.apply(null, fares) - Math.min.apply(null, fares);
        var score;
        if (mode === "cheap") score = totalFare * 1000 + diff;
        else if (mode === "fair") score = diff * 10 + totalFare; // 差を重視しつつ遠方の差0駅を避ける
        else if (mode === "fast") score = totalTime * 1000 + totalFare / 10;
        else score = totalFare + diff * 1.5 + totalTime * 1.2; // バランス重視
        return { station: cand, legs: legs, totalFare: totalFare, totalTime: totalTime, diff: diff, score: score };
      });
      results.sort(function (a, b) { return a.score - b.score; });
      return results;
    }
    // ================= 計算エンジン ここまで =================
