# ff14-overlay-vue

[简体中文](README.zh-CN.md) | [English](README.md) | [日本語](README.ja.md) | **繁體中文**

面向 FFXIV 的 ACT / OverlayPlugin 網頁懸浮窗集合，每個懸浮窗都是可獨立加入 ACT 的頁面。

介面提供繁體中文、简体中文、日本語、English 四種語言。翻譯有誤或想補其他語言，歡迎提 Issue 告知。

<!-- menu:start -->

## 懸浮窗

| 預覽                                                                         | 懸浮窗                                                                                                                                                                                                         | 說明                                                                                                                                                                                                 |
| :--------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| <img src="src/assets/screenshots/keigennRecord2.webp" width="220" alt="">    | [**減傷監控2**](https://souma-sumire.github.io/ff14-overlay-vue/#/keigennRecord2?scale=1&opacity=0.9&targetType=icon&iconType=2&parseAA=1&parseDoT=0&minimize=0&actionCN=0&statusCN=0&order=unshift&lang=zhTw) | 可以新增到 ACT 懸浮窗中用於即時監控。也可以在瀏覽器中開啟，匯入日誌分析過往紀錄。                                                                                                                    |
| <img src="src/assets/screenshots/dd.webp" width="220" alt="">                | [**深層迷宮圖鑑**](https://souma-sumire.github.io/ff14-overlay-vue/#/dd?scale=1&lang=zhTw)                                                                                                                     | 補充資料請提交 [PR](https://github.com/Souma-Sumire/ff14-overlay-vue) 死宮天宮優宮資料來自Etest2023，妖宮初期資料來自nepufish。                                                                      |
| <img src="src/assets/screenshots/timeline.webp" width="220" alt="">          | [**治療/減傷時間軸**](https://souma-sumire.github.io/ff14-overlay-vue/#/timeline)                                                                                                                              | 自訂的時間軸提醒，支援FFLogs一鍵複製時間軸。 [編輯時間軸請在瀏覽器中開啟這裡](https://souma-sumire.github.io/ff14-overlay-vue/#/timelineSettings?OVERLAY_WS=ws://127.0.0.1:10501/ws)（曾經的小齒輪） |
|                                                                              | [**職能分配**](https://souma-sumire.github.io/ff14-overlay-vue/#/cactbotRuntime)                                                                                                                               | —                                                                                                                                                                                                    |
| <img src="src/assets/screenshots/teamWatch.webp" width="220" alt="">         | [**技能監控5**](https://souma-sumire.github.io/ff14-overlay-vue/#/teamWatch?scale=1&opacity=1&postNamazu=false&lang=zhTw)                                                                                      | 可監控小隊關鍵技能CD與充能。                                                                                                                                                                         |
| <img src="src/assets/screenshots/keySkillTimer.webp" width="220" alt="">     | [**關鍵技能監控2**](https://souma-sumire.github.io/ff14-overlay-vue/#/keySkillTimer?scale=1&opacity=1&lang=zhTw)                                                                                               | —                                                                                                                                                                                                    |
| <img src="src/assets/screenshots/food.webp" width="220" alt="">              | [**食物警察**](https://souma-sumire.github.io/ff14-overlay-vue/#/food?lang=zhTw)                                                                                                                               | 檢查食物剩餘時間。 平時會簡易顯示，當滑鼠移入後顯示食物加成屬性。再次移入後顯示食物名稱。（僅在小隊人數>=6，且至少有50%人吃食物時才顯示）                                                            |
| <img src="src/assets/screenshots/castingMonitor.webp" width="220" alt="">    | [**施法監控（技能展示）**](https://souma-sumire.github.io/ff14-overlay-vue/#/castingMonitor?duration=15&displayAA=false&type=focus&api=xivapi&showHeader=true&syncFocusWS=false&lang=zhTw)                     | —                                                                                                                                                                                                    |
|                                                                              | [**OBS 自動錄製 2**](https://souma-sumire.github.io/ff14-overlay-vue/#/obs2)                                                                                                                                   | 滿足某些條件時自動控制 OBS 錄屏，提供多種條件控制。                                                                                                                                                  |
| <img src="src/assets/screenshots/instancedAreaInfo.webp" width="220" alt=""> | [**我 TM 現在在幾線？**](https://souma-sumire.github.io/ff14-overlay-vue/#/instancedAreaInfo)                                                                                                                  | 顯示你當前在幾線 / 新月島顯示唯一編號                                                                                                                                                                |
| <img src="src/assets/screenshots/radar.webp" width="220" alt="">             | [**雷達**](https://souma-sumire.github.io/ff14-overlay-vue/#/radar)                                                                                                                                            | 找人用。地圖為指北。 PVP區域自動禁用。                                                                                                                                                               |
| <img src="src/assets/screenshots/castingToChinese.webp" width="220" alt="">  | [**讀條漢化**](https://souma-sumire.github.io/ff14-overlay-vue/#/castingToChinese)                                                                                                                             | 更多自訂功能詳見懸浮窗設定（取消鎖定後顯示）。                                                                                                                                                       |
| <img src="src/assets/screenshots/limitBreakTip.webp" width="220" alt="">     | [**LB 額外增長監控**](https://souma-sumire.github.io/ff14-overlay-vue/#/lbTick?lang=zhTw)                                                                                                                      | 速刷用，記錄LB獎勵數值。                                                                                                                                                                             |
|                                                                              | [**MP Tick 監控**](https://souma-sumire.github.io/ff14-overlay-vue/#/mpTick)                                                                                                                                   | —                                                                                                                                                                                                    |
|                                                                              | [**盾姿提醒**](https://souma-sumire.github.io/ff14-overlay-vue/#/enmity)                                                                                                                                       | 僅對坦克職業生效 如果小隊內沒有坦克開啟防禦姿態，會以醒目文字提醒「無人開啟防禦姿態」。                                                                                                              |
| <img src="src/assets/screenshots/time.webp" width="220" alt="">              | [**戰鬥時長顯示**](https://souma-sumire.github.io/ff14-overlay-vue/#/time?mode=combat)                                                                                                                         | 在OBS中新增「瀏覽器」，以便在錄像中顯示戰鬥時間。                                                                                                                                                    |
|                                                                              | [**盾值顯示**](https://souma-sumire.github.io/ff14-overlay-vue/#/showBarrier?lineHeight=1&fontSize=26&type=1&showSettings=1)                                                                                   | 速刷用，顯示小隊成員的現有護盾值。                                                                                                                                                                   |

## 網頁工具

- [**馴獸師魔獸圖鑑**](https://souma-sumire.github.io/ff14-overlay-vue/#/bstbook)
- [**全副本發宏/標點**](https://souma-sumire.github.io/ff14-overlay-vue/#/zoneMacro?lang=zhTw)：需開啟 ACT.OverlayPlugin WSServer 喊話、標點需 [鯰魚精郵差](https://github.com/Natsukage/PostNamazu)
- [**FFLOGS 上傳器 加速下載**](https://souma-sumire.github.io/ff14-overlay-vue/#/fflogsUploaderDownload)
- [**風脈地圖**](https://souma-sumire.github.io/ff14-overlay-vue/#/aether)
- [**減傷規劃器**](https://souma-sumire.github.io/ff14-overlay-vue/#/mitigationGenerator)：減傷規劃表格，唯一優點：可以直接匯出「治療/減傷時間軸」文字。缺點：缺少很多功能。
- [**狩獵找A怪地圖**](https://souma-sumire.github.io/ff14-overlay-vue/#/hunt)
- [**青魔法書圖鑑**](https://souma-sumire.github.io/ff14-overlay-vue/#/blubook)
- [**ACT 自助測試**](https://souma-sumire.github.io/ff14-overlay-vue/#/test)：供用戶自行檢測ACT是否處於正常運行狀態。
- [**固定隊裝備分配與 BIS 管理工具**](https://souma-sumire.github.io/ff14-overlay-vue/#/lootHistory)：自動記錄零式戰利品掉落與 Roll 點記錄。支援多種統計、BIS 分配建議等功能。
- [**絕妖星 P3 打鐵警察統計**](https://souma-sumire.github.io/ff14-overlay-vue/#/dmuBlacksmithPolice)：統計絕妖星 P3 打鐵威力虧損，幫助分析輸出最佳化。
- [**Log 日誌查看器**](https://souma-sumire.github.io/ff14-overlay-vue/#/logView)
- [**UISAVE.DAT（場地標點）編輯器**](https://souma-sumire.github.io/ff14-overlay-vue/#/uisaveEditor)：對UISAVE.DAT（場地標點）文件進行解析和編輯的工具。代碼參考自 [ff14_config_editor](https://github.com/MisakaCirno/ff14_config_editor/)。

## 補丁與腳本

- [**[Github] KOOK淨化 (客戶端+網頁/油猴腳本)**](https://github.com/Souma-Sumire/kook-purifier)：同時支援 KOOK 客戶端和網頁版。隱藏廣告，屏蔽個性化入場音效。
- [**[JS腳本] Cactbot Raidboss 自定義檔案**](https://github.com/Souma-Sumire/raidboss-user-js-public)：詳見倉庫 README
- [**[GitHub] 國際服漢化補丁**](https://github.com/Souma-Sumire/FFXIVChnTextPatch-Souma/)：詳見倉庫 README
- [**[油猴腳本] MogStation莫古站漢化**](https://greasyfork.org/zh-CN/scripts/449987-mogstation%E8%8E%AB%E5%8F%A4%E7%AB%99%E6%B1%89%E5%8C%96)：僅針對日文版莫古站。
- [**[油猴腳本] 石之家-修為查詢**](https://greasyfork.org/zh-CN/scripts/482604-%E7%9F%B3%E4%B9%8B%E5%AE%B6-%E4%BF%AE%E4%B8%BA%E6%9F%A5%E8%AF%A2)：資料存在72小時快取。點擊水晶圖標則跳轉FFLOGS頁面。

<!-- menu:end -->

## 部署地址

- 海外：[GitHub Pages](https://souma-sumire.github.io/ff14-overlay-vue/#/)
- 中國大陸：[呆萌伺服器](https://souma.diemoe.net/#/)

### 加入 ACT 懸浮窗

1. 開啟 ACT > OverlayPlugin 插件
2. 點擊「新建」
3. 設定如下：
   - 名稱：任意名稱
   - 預設：選擇「自定義懸浮窗」
   - 類型：選擇「數據統計」

## 開發指南

### 一、環境準備

1. [Vite+](https://viteplus.dev/)

### 二、啟動專案

```bash
# 安裝依賴
vp install
# 初始化並同步子模組與補丁
vp run submodule
# 開發模式
vp dev
# 日常構建
vp build
# 全量構建（更新子模組 + 更新本地解包資源(依賴我的另一個專案ffxiv-datamining-hexcode-mixed) + 構建）
vp run submodule && vp run generate && vp build
```

大部分頁面，可以透過 dev 參數來進入測試模式。例如：
`http://localhost:3000/ff14-overlay-vue/#/keySkillTimer?dev=1`

## Star 趨勢

<a href="https://www.star-history.com/#Souma-Sumire/ff14-overlay-vue&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=Souma-Sumire/ff14-overlay-vue&type=Date&theme=dark" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=Souma-Sumire/ff14-overlay-vue&type=Date" />
    <img alt="Star History Chart" src="https://api.star-history.com/svg?repos=Souma-Sumire/ff14-overlay-vue&type=Date" />
  </picture>
</a>
