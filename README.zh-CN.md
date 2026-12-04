# ff14-overlay-vue

**简体中文** | [English](README.md) | [日本語](README.ja.md) | [繁體中文](README.zh-TW.md)

面向 FFXIV 的 ACT / OverlayPlugin 网页悬浮窗集合，每个悬浮窗都是可独立加入 ACT 的页面。

界面提供简体中文、繁體中文、日本語、English 四种语言。翻译有误或想补其他语言，欢迎提 Issue 告知。

<!-- menu:start -->

## 悬浮窗

| 预览                                                                         | 悬浮窗                                                                                                                                                                                                         | 说明                                                                                                                                                                                             |
| :--------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| <img src="src/assets/screenshots/keigennRecord2.webp" width="220" alt="">    | [**减伤监控2**](https://souma-sumire.github.io/ff14-overlay-vue/#/keigennRecord2?scale=1&opacity=0.9&targetType=icon&iconType=2&parseAA=1&parseDoT=0&minimize=0&actionCN=1&statusCN=1&order=unshift&lang=zhCn) | 可以添加到 ACT 悬浮窗中用于实时监控。也可以在浏览器中打开，导入日志分析过往记录。                                                                                                                |
| <img src="src/assets/screenshots/dd.webp" width="220" alt="">                | [**深层迷宫图鉴**](https://souma-sumire.github.io/ff14-overlay-vue/#/dd?scale=1&lang=zhCn)                                                                                                                     | 补充数据请提交 [PR](https://github.com/Souma-Sumire/ff14-overlay-vue) 死宫天宫优宫数据来自Etest2023，妖宫初期数据来自nepufish。                                                                  |
| <img src="src/assets/screenshots/timeline.webp" width="220" alt="">          | [**治疗/减伤时间轴**](https://souma-sumire.github.io/ff14-overlay-vue/#/timeline)                                                                                                                              | 自定义的时间轴提醒，支持FFLogs一键抄轴。 [编辑时间轴请在浏览器中打开这里](https://souma-sumire.github.io/ff14-overlay-vue/#/timelineSettings?OVERLAY_WS=ws://127.0.0.1:10501/ws)（曾经的小齿轮） |
|                                                                              | [**职能分配**](https://souma-sumire.github.io/ff14-overlay-vue/#/cactbotRuntime)                                                                                                                               | —                                                                                                                                                                                                |
| <img src="src/assets/screenshots/teamWatch.webp" width="220" alt="">         | [**技能监控5**](https://souma-sumire.github.io/ff14-overlay-vue/#/teamWatch?scale=1&opacity=1&postNamazu=false&lang=zhCn)                                                                                      | 可监控小队关键技能CD与充能。                                                                                                                                                                     |
| <img src="src/assets/screenshots/keySkillTimer.webp" width="220" alt="">     | [**关键技能监控2**](https://souma-sumire.github.io/ff14-overlay-vue/#/keySkillTimer?scale=1&opacity=1&lang=zhCn)                                                                                               | —                                                                                                                                                                                                |
| <img src="src/assets/screenshots/food.webp" width="220" alt="">              | [**食物警察**](https://souma-sumire.github.io/ff14-overlay-vue/#/food?lang=zhCn)                                                                                                                               | 检查食物剩余时间。 平时会简易显示，当鼠标移入后显示食物加成属性。再次移入后显示食物名称。（仅在小队人数>=6，且至少有50%人吃食物时才显示）                                                        |
| <img src="src/assets/screenshots/castingMonitor.webp" width="220" alt="">    | [**施法监控（技能展示）**](https://souma-sumire.github.io/ff14-overlay-vue/#/castingMonitor?duration=15&displayAA=false&type=focus&api=cafemaker&showHeader=true&syncFocusWS=false&lang=zhCn)                  | —                                                                                                                                                                                                |
|                                                                              | [**OBS 自动录制 2**](https://souma-sumire.github.io/ff14-overlay-vue/#/obs2)                                                                                                                                   | 满足某些条件时自动控制 OBS 录屏，提供多种条件控制。                                                                                                                                              |
| <img src="src/assets/screenshots/instancedAreaInfo.webp" width="220" alt=""> | [**我 TM 现在在几线？**](https://souma-sumire.github.io/ff14-overlay-vue/#/instancedAreaInfo)                                                                                                                  | 显示你当前在几线 / 新月岛显示唯一编号                                                                                                                                                            |
| <img src="src/assets/screenshots/radar.webp" width="220" alt="">             | [**雷达**](https://souma-sumire.github.io/ff14-overlay-vue/#/radar)                                                                                                                                            | 找人用。地图为指北。 PVP区域自动禁用。                                                                                                                                                           |
| <img src="src/assets/screenshots/castingToChinese.webp" width="220" alt="">  | [**读条汉化**](https://souma-sumire.github.io/ff14-overlay-vue/#/castingToChinese)                                                                                                                             | 更多自定义功能见悬浮窗设置（取消锁定后显示）。                                                                                                                                                   |
| <img src="src/assets/screenshots/limitBreakTip.webp" width="220" alt="">     | [**LB 额外增长监控**](https://souma-sumire.github.io/ff14-overlay-vue/#/lbTick?lang=zhCn)                                                                                                                      | 速刷用，记录LB奖励数值。                                                                                                                                                                         |
|                                                                              | [**简单跳蓝监控**](https://souma-sumire.github.io/ff14-overlay-vue/#/mpTick)                                                                                                                                   | —                                                                                                                                                                                                |
|                                                                              | [**盾姿提醒**](https://souma-sumire.github.io/ff14-overlay-vue/#/enmity)                                                                                                                                       | 仅坦克职业生效 如果小队内没有坦克开盾，醒目文字提醒"没人开盾"。                                                                                                                                  |
| <img src="src/assets/screenshots/time.webp" width="220" alt="">              | [**战斗时长显示**](https://souma-sumire.github.io/ff14-overlay-vue/#/time?mode=combat)                                                                                                                         | 在OBS中添加“浏览器”，以便在录像中显示战斗时间。                                                                                                                                                  |
|                                                                              | [**盾值显示**](https://souma-sumire.github.io/ff14-overlay-vue/#/showBarrier?lineHeight=1&fontSize=26&type=1&showSettings=1)                                                                                   | 速刷用，显示小队成员的现有护盾值。                                                                                                                                                               |

## 网页工具

- [**驯兽师魔兽图鉴**](https://souma-sumire.github.io/ff14-overlay-vue/#/bstbook)
- [**全副本发宏/标点**](https://souma-sumire.github.io/ff14-overlay-vue/#/zoneMacro?lang=zhCn)：需开启 ACT.OverlayPlugin WSServer 喊话、标点需 [鲶鱼精邮差](https://github.com/Natsukage/PostNamazu)
- [**FFLOGS 上传器 加速下载**](https://souma-sumire.github.io/ff14-overlay-vue/#/fflogsUploaderDownload)
- [**风脉地图**](https://souma-sumire.github.io/ff14-overlay-vue/#/aether)
- [**减伤规划器**](https://souma-sumire.github.io/ff14-overlay-vue/#/mitigationGenerator)：减伤规划表格。 唯一优点：可以直接导出“治疗/减伤时间轴”时间轴文本。 缺点：缺少很多功能。
- [**狩猎找A怪地图**](https://souma-sumire.github.io/ff14-overlay-vue/#/hunt)
- [**青魔法书图鉴**](https://souma-sumire.github.io/ff14-overlay-vue/#/blubook)
- [**ACT 自助测试**](https://souma-sumire.github.io/ff14-overlay-vue/#/test)：供用户自行检测ACT是否处于正常运行状态。
- [**固定队装备分配与 BIS 管理工具**](https://souma-sumire.github.io/ff14-overlay-vue/#/lootHistory)：自动记录零式战利品掉落与 Roll 点记录。支持多种统计、BIS 分配建议等功能。
- [**绝妖星 P3 打铁警察统计**](https://souma-sumire.github.io/ff14-overlay-vue/#/dmuBlacksmithPolice)：统计绝妖星 P3 打铁威力亏损，帮助分析输出优化。
- [**Log 日志查看器**](https://souma-sumire.github.io/ff14-overlay-vue/#/logView)
- [**UISAVE.DAT（场地标点）编辑器**](https://souma-sumire.github.io/ff14-overlay-vue/#/uisaveEditor)：对UISAVE.DAT（场地标点）文件进行解析和编辑的工具。代码参考自 [ff14_config_editor](https://github.com/MisakaCirno/ff14_config_editor/)。

## 补丁与脚本

- [**[Github] KOOK净化 (客户端+网页/油猴脚本)**](https://github.com/Souma-Sumire/kook-purifier)：同时支持 KOOK 客户端和网页版。隐藏广告，屏蔽个性化入场音效。
- [**[JS脚本] Cactbot Raidboss 自定义文件**](https://github.com/Souma-Sumire/raidboss-user-js-public)：俗称的轮椅TTS（实际上这样描述不准确），详见仓库 README
- [**[GitHub] 国际服汉化补丁**](https://github.com/Souma-Sumire/FFXIVChnTextPatch-Souma/)：详见仓库 README
- [**[油猴脚本] MogStation莫古站汉化**](https://greasyfork.org/zh-CN/scripts/449987-mogstation%E8%8E%AB%E5%8F%A4%E7%AB%99%E6%B1%89%E5%8C%96)：仅针对日文版莫古站。
- [**[油猴脚本] 石之家-修为查询**](https://greasyfork.org/zh-CN/scripts/482604-%E7%9F%B3%E4%B9%8B%E5%AE%B6-%E4%BF%AE%E4%B8%BA%E6%9F%A5%E8%AF%A2)：数据存在72小时缓存。点击水晶图标则跳转FFLOGS页面。

<!-- menu:end -->

## 部署地址

- 国内：[呆萌服务器](https://souma.diemoe.net/#/)
- 国外 / 备用：[Github Pages](https://souma-sumire.github.io/ff14-overlay-vue/#/)

### 加入 ACT 悬浮窗

1. 打开 ACT > OverlayPlugin 插件
2. 点击 “新建”
3. 设置如下：
   - 名称：任意名称
   - 预设：选择“自定义悬浮窗”
   - 类型：选择“数据统计”

## 开发指南

### 一、环境准备

1. [Vite+](https://viteplus.dev/)

### 二、启动项目

```bash
# 安装依赖
vp install
# 初始化并同步子模块与补丁
vp run submodule
# 开发模式
vp dev
# 日常构建
vp build
# 全量构建（更新子模块 + 更新本地解包资源(依赖我的另一个项目ffxiv-datamining-hexcode-mixed) + 构建）
vp run submodule && vp run generate && vp build
```

大部分页面，可以通过 dev 参数来进入测试模式。例如：
`http://localhost:3000/ff14-overlay-vue/#/keySkillTimer?dev=1`

## Star 趋势

<a href="https://www.star-history.com/#Souma-Sumire/ff14-overlay-vue&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=Souma-Sumire/ff14-overlay-vue&type=Date&theme=dark" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=Souma-Sumire/ff14-overlay-vue&type=Date" />
    <img alt="Star History Chart" src="https://api.star-history.com/svg?repos=Souma-Sumire/ff14-overlay-vue&type=Date" />
  </picture>
</a>

