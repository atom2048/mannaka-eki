import HTML from "../public/index.html";
import OG_JPG_B64 from "../public/og.jpg";

const ROBOTS = `User-agent: *
Allow: /

User-agent: GPTBot
Allow: /

User-agent: OAI-SearchBot
Allow: /

User-agent: ChatGPT-User
Allow: /

User-agent: ClaudeBot
Allow: /

User-agent: Claude-SearchBot
Allow: /

User-agent: PerplexityBot
Allow: /

User-agent: Google-Extended
Allow: /

User-agent: Bingbot
Allow: /

Sitemap: https://mannaka.yunedia.com/sitemap.xml
`;

const SITEMAP = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://mannaka.yunedia.com/</loc></url>
</urlset>
`;

const LLMS = `# まんなか駅

> 2人以上の最寄り駅を入れると、運賃の合計が安く負担の差も小さい待ち合わせ駅をランキングで提案する無料Webツール。日本全国8,763駅に対応。登録不要、計算はすべてブラウザ内で完結する。

## 概要

- URL: https://mannaka.yunedia.com/
- 対応人数: 2〜4人
- 対応駅数: 日本全国8,763駅（全47都道府県）
- モード: バランス重視 / 合計が一番安い / 一番公平 / 一番早い
- 出力: おすすめ待ち合わせ駅TOP5、各人の運賃・所要時間・乗り換え回数、東京で会う場合との節約額
- 料金: 無料。入力した駅名はサーバーへ送信されない
- 注意: 運賃・所要時間は駅間の距離などから計算した目安。主要な駅ペアは実際の値を使用

## 例

大宮と横浜の2人が待ち合わせる場合、東京よりも池袋のほうが合計運賃が安くなることがある。「まんなか駅」は地理的な中間地点ではなく、運賃合計と負担の公平さの観点から最適な駅を探す。

## ソースコード

- GitHub: https://github.com/atom2048/mannaka-eki
`;

function base64ToBytes(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/robots.txt") {
      return new Response(ROBOTS, {
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }
    if (url.pathname === "/sitemap.xml") {
      return new Response(SITEMAP, {
        headers: { "content-type": "application/xml; charset=utf-8" },
      });
    }
    if (url.pathname === "/llms.txt") {
      return new Response(LLMS, {
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }
    if (url.pathname === "/og.jpg") {
      return new Response(base64ToBytes(OG_JPG_B64), {
        headers: {
          "content-type": "image/jpeg",
          "cache-control": "public, max-age=86400",
        },
      });
    }
    if (url.pathname !== "/" && url.pathname !== "/index.html") {
      return Response.redirect(url.origin + "/", 302);
    }
    return new Response(HTML, {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "public, max-age=300",
        "x-content-type-options": "nosniff",
        "referrer-policy": "strict-origin-when-cross-origin",
      },
    });
  },
};
