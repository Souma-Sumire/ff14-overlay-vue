# ff14-overlay-vue

[简体中文](README.zh-CN.md) | **English** | [日本語](README.ja.md) | [繁體中文](README.zh-TW.md)

A collection of web overlays for FFXIV, running in ACT / OverlayPlugin. Each overlay is a standalone page that can be added to ACT as a custom overlay.

The interface is available in English, Japanese, Simplified Chinese and Traditional Chinese. Translation fixes and new languages are welcome; please open an issue.

<!-- menu:start -->

## Overlays

| Preview                                                                      | Overlay                                                                                                                                                                                                                 | Description                                                                                                                                                                                                                                       |
| :--------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| <img src="src/assets/screenshots/keigennRecord2.webp" width="220" alt="">    | [**Mitigation Monitor 2**](https://souma-sumire.github.io/ff14-overlay-vue/#/keigennRecord2?scale=1&opacity=0.9&targetType=icon&iconType=2&parseAA=1&parseDoT=0&minimize=0&actionCN=0&statusCN=0&order=unshift&lang=en) | Can be added to the ACT overlay for real-time monitoring. Can also be opened in a browser to import logs for analysis.                                                                                                                            |
| <img src="src/assets/screenshots/dd.webp" width="220" alt="">                | [**Deep Dungeon Atlas**](https://souma-sumire.github.io/ff14-overlay-vue/#/dd?scale=1&lang=en)                                                                                                                          | To submit new data, please open a [PR](https://github.com/Souma-Sumire/ff14-overlay-vue) Deep Dungeon, Heaven-on-High, and Eureka Orthos data from Etest2023; initial Heaven-on-High data from…                                                   |
| <img src="src/assets/screenshots/timeline.webp" width="220" alt="">          | [**Healing/Mitigation Timeline**](https://souma-sumire.github.io/ff14-overlay-vue/#/timeline)                                                                                                                           | Custom timeline reminders, supports one-click copy of timelines from FFLogs. [Open here in your browser to edit the timeline](https://souma-sumire.github.io/ff14-overlay-vue/#/timelineSettings?OVERLAY_WS=ws://127.0.0.1:10501/ws) (The former… |
|                                                                              | [**Role Assignment**](https://souma-sumire.github.io/ff14-overlay-vue/#/cactbotRuntime)                                                                                                                                 | —                                                                                                                                                                                                                                                 |
| <img src="src/assets/screenshots/teamWatch.webp" width="220" alt="">         | [**Team Watch 5**](https://souma-sumire.github.io/ff14-overlay-vue/#/teamWatch?scale=1&opacity=1&postNamazu=false&lang=en)                                                                                              | Monitor party skill cooldowns and charges.                                                                                                                                                                                                        |
| <img src="src/assets/screenshots/keySkillTimer.webp" width="220" alt="">     | [**Key Skill Timer 2**](https://souma-sumire.github.io/ff14-overlay-vue/#/keySkillTimer?scale=1&opacity=1&lang=en)                                                                                                      | —                                                                                                                                                                                                                                                 |
| <img src="src/assets/screenshots/food.webp" width="220" alt="">              | [**Food Police**](https://souma-sumire.github.io/ff14-overlay-vue/#/food?lang=en)                                                                                                                                       | Checks remaining food duration. Shows simple info normally; hover to display food stat buffs. Hover again to show food name. (Only shown…                                                                                                         |
| <img src="src/assets/screenshots/castingMonitor.webp" width="220" alt="">    | [**Casting Monitor (Ability Showcase)**](https://souma-sumire.github.io/ff14-overlay-vue/#/castingMonitor?duration=15&displayAA=false&type=focus&api=xivapi&showHeader=true&syncFocusWS=false&lang=en)                  | —                                                                                                                                                                                                                                                 |
|                                                                              | [**OBS Auto Record 2**](https://souma-sumire.github.io/ff14-overlay-vue/#/obs2)                                                                                                                                         | Automatically controls OBS recording when certain conditions are met, offering various condition controls.                                                                                                                                        |
| <img src="src/assets/screenshots/instancedAreaInfo.webp" width="220" alt=""> | [**Which Instance Am I In?**](https://souma-sumire.github.io/ff14-overlay-vue/#/instancedAreaInfo)                                                                                                                      | Shows which 'line' (instance) you are currently in / Shows unique ID for The Occult Crescent                                                                                                                                                      |
| <img src="src/assets/screenshots/radar.webp" width="220" alt="">             | [**Radar**](https://souma-sumire.github.io/ff14-overlay-vue/#/radar)                                                                                                                                                    | For locating players. Map is North-up. Automatically disabled in PvP areas.                                                                                                                                                                       |
| <img src="src/assets/screenshots/castingToChinese.webp" width="220" alt="">  | [**Cast Bar Chinese Translation**](https://souma-sumire.github.io/ff14-overlay-vue/#/castingToChinese)                                                                                                                  | More customization options are available in the overlay settings (shown when unlocked).                                                                                                                                                           |
| <img src="src/assets/screenshots/limitBreakTip.webp" width="220" alt="">     | [**LB Bonus Gain Monitor**](https://souma-sumire.github.io/ff14-overlay-vue/#/lbTick?lang=en)                                                                                                                           | For speed runs, records the LB bonus value.                                                                                                                                                                                                       |
|                                                                              | [**MP Tick Monitor**](https://souma-sumire.github.io/ff14-overlay-vue/#/mpTick)                                                                                                                                         | —                                                                                                                                                                                                                                                 |
|                                                                              | [**Tank Stance Reminder**](https://souma-sumire.github.io/ff14-overlay-vue/#/enmity)                                                                                                                                    | Only effective for Tank roles If no Tank uses their tank stance (enmity), a prominent text alert will display "No Tank Stance Active".                                                                                                            |
| <img src="src/assets/screenshots/time.webp" width="220" alt="">              | [**Combat Duration Display**](https://souma-sumire.github.io/ff14-overlay-vue/#/time?mode=combat)                                                                                                                       | Add a 'Browser' source in OBS to display combat time in the recording.                                                                                                                                                                            |
|                                                                              | [**Barrier Value Display**](https://souma-sumire.github.io/ff14-overlay-vue/#/showBarrier?lineHeight=1&fontSize=26&type=1&showSettings=1)                                                                               | For speed runs, displays the current shield value of party members.                                                                                                                                                                               |

## Web Tools

- [**Beastmaster Guide**](https://souma-sumire.github.io/ff14-overlay-vue/#/bstbook)
- [**Zone Macro/Waymark Sender**](https://souma-sumire.github.io/ff14-overlay-vue/#/zoneMacro?lang=en): Requires ACT.OverlayPlugin WSServer to be enabled. Shouts and markers require [PostNamazu](https://github.com/Natsukage/PostNamazu).
- [**FFLOGS Uploader Fast Download**](https://souma-sumire.github.io/ff14-overlay-vue/#/fflogsUploaderDownload)
- [**Aetheryte Map**](https://souma-sumire.github.io/ff14-overlay-vue/#/aether)
- [**Mitigation Planner**](https://souma-sumire.github.io/ff14-overlay-vue/#/mitigationGenerator): Mitigation planning sheet. Its only advantage is that it can directly export timeline text for healing/mitigation. Downside: it lacks many…
- [**Hunt A-Rank Map**](https://souma-sumire.github.io/ff14-overlay-vue/#/hunt)
- [**Blue Magic Spell Book**](https://souma-sumire.github.io/ff14-overlay-vue/#/blubook)
- [**ACT Self-Test**](https://souma-sumire.github.io/ff14-overlay-vue/#/test): Allows users to self-check if ACT is running correctly.
- [**Static Gear Loot & BIS Manager**](https://souma-sumire.github.io/ff14-overlay-vue/#/lootHistory): Automatically records Savage loot drops and Roll results. Supports various statistics, BIS allocation suggestions, and more.
- [**DMU P3 Blacksmith Police**](https://souma-sumire.github.io/ff14-overlay-vue/#/dmuBlacksmithPolice): Tracks Blacksmith potency losses in DMU P3 to help analyze damage optimization.
- [**Log Viewer**](https://souma-sumire.github.io/ff14-overlay-vue/#/logView)
- [**UISAVE.DAT (Waymark) Editor**](https://souma-sumire.github.io/ff14-overlay-vue/#/uisaveEditor): A tool for parsing and editing UISAVE.DAT (Waymark) files. Code referenced from [ff14_config_editor](https://github.com/MisakaCirno/ff14_config_editor/).

<!-- menu:end -->

## Deployment

- International: [Github Pages](https://souma-sumire.github.io/ff14-overlay-vue/#/)
- China / Backup: [Diemoe Server](https://souma.diemoe.net/#/)

### Add to ACT Overlay

1. Open ACT > OverlayPlugin
2. Click "New"
3. Settings:
   - Name: Any name
   - Preset: Select "Custom Web Overlay"
   - Type: Select "Mini Parse"

## Development Guide

### 1. Prerequisites

1. [Vite+](https://viteplus.dev/)

### 2. Start Project

```bash
# Install dependencies
vp install
# Initialize and sync submodules with patches
vp run submodule
# Development mode
vp dev
# Routine build
vp build
# Full build (update submodules + update local datamined resources (depends on ffxiv-datamining-hexcode-mixed) + build)
vp run submodule && vp run generate && vp build
```

Most pages can be tested by adding `dev` parameter. Example:
`http://localhost:3000/ff14-overlay-vue/#/keySkillTimer?dev=1`

## Star History

<a href="https://www.star-history.com/#Souma-Sumire/ff14-overlay-vue&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=Souma-Sumire/ff14-overlay-vue&type=Date&theme=dark" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=Souma-Sumire/ff14-overlay-vue&type=Date" />
    <img alt="Star History Chart" src="https://api.star-history.com/svg?repos=Souma-Sumire/ff14-overlay-vue&type=Date" />
  </picture>
</a>
