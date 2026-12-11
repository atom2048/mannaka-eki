# まんなか駅 (mannaka-eki)

2人以上の最寄り駅を入れると、運賃の合計が安く負担の差も小さい待ち合わせ駅を
ランキングで提案する無料Webツール。日本全国8,763駅に対応。

- 本番URL: https://mannaka.yunedia.com/
- 実行基盤: Cloudflare Workers（単一Worker、静的HTMLを内包。月額0円）
- 計算はすべてブラウザ内で完結し、入力データはサーバーへ送信されない。
  運賃・所要時間は距離ベースの近似モデルによる目安。

## 構成

- `public/index.html` — アプリ本体（駅データ・計算ロジック・UIを内包する単一ファイル）
- `src/index.js` — Workerエントリ（HTML配信、robots.txt、sitemap.xml）
- `wrangler.toml` — Wrangler設定（TextルールでHTMLを取り込む）
- `scripts/deploy.py` — Cloudflare API経由のデプロイ（custom.cloudflareコネクタ使用）

## デプロイ

```sh
python3 scripts/deploy.py
```

`public/index.html` を `src/index.js` にインライン化してWorker `mannaka-eki` へ
PUTし、カスタムドメイン `mannaka.yunedia.com` を付ける。冪等。

Wranglerが使える環境では `wrangler deploy` でも同じ構成を配信できる。

## 由来

MuseのSpace「まんなか駅」として作成（2026-12-07）し、2026-12-11に
yunedia.com配下の公開URLとしてリリースした。
