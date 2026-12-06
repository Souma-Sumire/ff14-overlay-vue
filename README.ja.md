# ff14-overlay-vue

[简体中文](README.zh-CN.md) | [English](README.md) | **日本語** | [繁體中文](README.zh-TW.md)

FFXIV 向けの ACT / OverlayPlugin 用ウェブオーバーレイ集です。各オーバーレイは単独のページとして ACT に追加できます。

インターフェースは日本語、English、简体中文、繁體中文の 4 言語に対応しています。翻訳の誤りや追加したい言語があれば、Issue でお知らせください。

<!-- menu:start -->

## オーバーレイ

| プレビュー                                                                   | オーバーレイ                                                                                                                                                                                                     | 説明                                                                                                                                                                                                                                   |
| :--------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| <img src="src/assets/screenshots/keigennRecord2.webp" width="220" alt="">    | [**軽減モニター2**](https://souma-sumire.github.io/ff14-overlay-vue/#/keigennRecord2?scale=1&opacity=0.9&targetType=icon&iconType=2&parseAA=1&parseDoT=0&minimize=0&actionCN=0&statusCN=0&order=unshift&lang=ja) | ACTオーバーレイに追加し、リアルタイム監視に使用可能。ブラウザでログをインポートし、過去記録を分析可能。                                                                                                                                |
| <img src="src/assets/screenshots/dd.webp" width="220" alt="">                | [**ディープダンジョン図鑑**](https://souma-sumire.github.io/ff14-overlay-vue/#/dd?scale=1&lang=ja)                                                                                                               | データ追加は [PR](https://github.com/Souma-Sumire/ff14-overlay-vue) で提出してください 死宮/天宮/オルト・エウレカデータはEtest2023、ピルグリム・トラバース初期データはnepufish提供。                                                   |
| <img src="src/assets/screenshots/timeline.webp" width="220" alt="">          | [**ヒーリング/軽減タイムライン**](https://souma-sumire.github.io/ff14-overlay-vue/#/timeline)                                                                                                                    | カスタムタイムライン通知、FFLogsのワンクリック軸コピペ対応。 [タイムライン編集はこちらをブラウザで開いてください](https://souma-sumire.github.io/ff14-overlay-vue/#/timelineSettings?OVERLAY_WS=ws://127.0.0.1:10501/ws)（以前の歯車） |
|                                                                              | [**役割割り振り**](https://souma-sumire.github.io/ff14-overlay-vue/#/cactbotRuntime)                                                                                                                             | —                                                                                                                                                                                                                                      |
| <img src="src/assets/screenshots/teamWatch.webp" width="220" alt="">         | [**スキルモニター5**](https://souma-sumire.github.io/ff14-overlay-vue/#/teamWatch?scale=1&opacity=1&postNamazu=false&lang=ja)                                                                                    | PTメンバーの主要スキルCDとチャージを監視できます。                                                                                                                                                                                     |
| <img src="src/assets/screenshots/keySkillTimer.webp" width="220" alt="">     | [**主要スキルタイマー2**](https://souma-sumire.github.io/ff14-overlay-vue/#/keySkillTimer?scale=1&opacity=1&lang=ja)                                                                                             | —                                                                                                                                                                                                                                      |
| <img src="src/assets/screenshots/food.webp" width="220" alt="">              | [**食事ポリス**](https://souma-sumire.github.io/ff14-overlay-vue/#/food?lang=ja)                                                                                                                                 | 食事残り時間チェック。 通常は簡易表示、マウスオーバーでバフ属性、再度マウスオーバーで食事名を表示。（PT人数6人以上、50%以上食事時に表示）                                                                                              |
| <img src="src/assets/screenshots/castingMonitor.webp" width="220" alt="">    | [**キャスティングモニター（スキル表示）**](https://souma-sumire.github.io/ff14-overlay-vue/#/castingMonitor?duration=15&displayAA=false&type=focus&api=xivapi&showHeader=true&syncFocusWS=false&lang=ja)         | —                                                                                                                                                                                                                                      |
|                                                                              | [**OBS自動録画 2**](https://souma-sumire.github.io/ff14-overlay-vue/#/obs2)                                                                                                                                      | 特定条件でOBS録画を自動制御、多様な制御オプションを提供。                                                                                                                                                                              |
| <img src="src/assets/screenshots/instancedAreaInfo.webp" width="220" alt=""> | [**今、何ラインにいるの？**](https://souma-sumire.github.io/ff14-overlay-vue/#/instancedAreaInfo)                                                                                                                | 現在いるライン数/蜃気楼の島は固有IDを表示                                                                                                                                                                                              |
| <img src="src/assets/screenshots/radar.webp" width="220" alt="">             | [**レーダー**](https://souma-sumire.github.io/ff14-overlay-vue/#/radar)                                                                                                                                          | プレイヤー探索用。マップは北向き。 PVPエリアでは自動的に無効化。                                                                                                                                                                       |
| <img src="src/assets/screenshots/castingToChinese.webp" width="220" alt="">  | [**キャストバー中国語化**](https://souma-sumire.github.io/ff14-overlay-vue/#/castingToChinese)                                                                                                                   | その他設定はオーバーレイ設定（ロック解除後）参照。                                                                                                                                                                                     |
| <img src="src/assets/screenshots/limitBreakTip.webp" width="220" alt="">     | [**LBボーナス増加モニター**](https://souma-sumire.github.io/ff14-overlay-vue/#/lbTick?lang=ja)                                                                                                                   | スピードラン用、LBボーナス値を記録。                                                                                                                                                                                                   |
|                                                                              | [**MP Tick モニター**](https://souma-sumire.github.io/ff14-overlay-vue/#/mpTick)                                                                                                                                 | —                                                                                                                                                                                                                                      |
|                                                                              | [**タンクスタンスリマインダー**](https://souma-sumire.github.io/ff14-overlay-vue/#/enmity)                                                                                                                       | タンクジョブのみ有効 パーティ内にタンクがスタンスを起動していない場合、目立つテキストで「スタンス起動なし」と警告。                                                                                                                    |
| <img src="src/assets/screenshots/time.webp" width="220" alt="">              | [**戦闘時間表示**](https://souma-sumire.github.io/ff14-overlay-vue/#/time?mode=combat)                                                                                                                           | OBSに「ブラウザ」ソースとして追加し、録画中に戦闘時間を表示。                                                                                                                                                                          |
|                                                                              | [**バリア値表示**](https://souma-sumire.github.io/ff14-overlay-vue/#/showBarrier?lineHeight=1&fontSize=26&type=1&showSettings=1)                                                                                 | スピードラン用、PTメンバーの現シールド値を表示。                                                                                                                                                                                       |

## ウェブツール

- [**魔獣図鑑**](https://souma-sumire.github.io/ff14-overlay-vue/#/bstbook)
- [**全ダンジョンマクロ/マーカー送信**](https://souma-sumire.github.io/ff14-overlay-vue/#/zoneMacro?lang=ja)：ACT.OverlayPlugin WSServerの有効化が必要 シャウト/マーカーは [PostNamazu](https://github.com/Natsukage/PostNamazu) が必要
- [**FFLOGSアップローダー高速ダウンロード**](https://souma-sumire.github.io/ff14-overlay-vue/#/fflogsUploaderDownload)
- [**エーテライトマップ**](https://souma-sumire.github.io/ff14-overlay-vue/#/aether)
- [**軽減プランナー**](https://souma-sumire.github.io/ff14-overlay-vue/#/mitigationGenerator)：軽減計画表。唯一の利点は「ヒール/軽減タイムライン」のテキストを直接エクスポートできること。欠点：機能がかなり不足しています。
- [**Aモブハントマップ**](https://souma-sumire.github.io/ff14-overlay-vue/#/hunt)
- [**青魔法図鑑**](https://souma-sumire.github.io/ff14-overlay-vue/#/blubook)
- [**ACTセルフテスト**](https://souma-sumire.github.io/ff14-overlay-vue/#/test)：ACTが正常に動作しているかユーザーが自己診断するためのツール。
- [**固定PT装備分配＆BIS管理ツール**](https://souma-sumire.github.io/ff14-overlay-vue/#/lootHistory)：零式のドロップ品とロット記録を自動保存。統計やBIS分配提案など、多彩な機能をサポート。
- [**絶妖星 P3 鍛冶警察**](https://souma-sumire.github.io/ff14-overlay-vue/#/dmuBlacksmithPolice)：絶妖星 P3 の鍛冶威力損失を集計し、ダメージ最適化を支援します。
- [**ログビューアー**](https://souma-sumire.github.io/ff14-overlay-vue/#/logView)
- [**UISAVE.DAT（フィールドマーカー）エディタ**](https://souma-sumire.github.io/ff14-overlay-vue/#/uisaveEditor)：UISAVE.DAT（フィールドマーカー）ファイルの解析および編集を行うためのツールです。コードは [ff14_config_editor](https://github.com/MisakaCirno/ff14_config_editor/) を参考にしています。

<!-- menu:end -->

## デプロイ先

- 海外：[GitHub Pages](https://souma-sumire.github.io/ff14-overlay-vue/#/)
- 国内サーバー：[ダイモエサーバー](https://souma.diemoe.net/#/)

### ACT オーバーレイへの追加

1. ACT > OverlayPlugin を開く
2. 「新規作成 (New)」をクリック
3. 以下のように設定：
   - 名前：任意
   - プリセット：「カスタム (Custom Web Overlay)」を選択
   - 種類：「Mini Parse」を選択

## 開発ガイド

### 1. 環境準備

1. [Vite+](https://viteplus.dev/)

### 2. プロジェクトの起動

```bash
# 依存関係のインストール
vp install
# サブモジュールの初期化・同期とパッチ適用
vp run submodule
# 開発モード
vp dev
# 通常ビルド
vp build
# フルビルド（サブモジュール更新 + ローカルデータマイニングリソース更新(ffxiv-datamining-hexcode-mixedに依存) + ビルド）
vp run submodule && vp run generate && vp build
```

ほとんどのページは、`dev` パラメータを使用してテストモードに入ることができます。例：
`http://localhost:3000/ff14-overlay-vue/#/keySkillTimer?dev=1`

## Star History

<a href="https://www.star-history.com/#Souma-Sumire/ff14-overlay-vue&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=Souma-Sumire/ff14-overlay-vue&type=Date&theme=dark" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=Souma-Sumire/ff14-overlay-vue&type=Date" />
    <img alt="Star History Chart" src="https://api.star-history.com/svg?repos=Souma-Sumire/ff14-overlay-vue&type=Date" />
  </picture>
</a>
