# 拾焰 · Shiyan Todo

[![Tests](https://github.com/fengyuzxl/Todo_zyxing/actions/workflows/test.yml/badge.svg)](https://github.com/fengyuzxl/Todo_zyxing/actions/workflows/test.yml)

拾焰是一款可离线使用的个人待办应用。手机和电脑登录同一拾焰账号后，会自动同步任务与清单。

**下载安装**　[Android 拾焰浮云 0.5.8 · APK](https://github.com/fengyuzxl/Todo_zyxing/raw/refs/heads/main/downloads/Shiyan-Fuyun.apk)　·　[Windows 0.4.4 · EXE](https://github.com/fengyuzxl/Todo_zyxing/releases/download/v0.5.4/Shiyan-Setup-0.4.4.exe)

## 拾焰浮云

手机端点顶部「登录同步」，登录原来的拾焰账号即可同步任务与清单。点「已同步」可查看最近同步时间和手动同步。待办支持置顶和组内排序，首页提供「每日一题」。

浮云版与[原版 Android 0.5.4](https://github.com/fengyuzxl/Todo_zyxing/releases/download/v0.5.4/shiyan_zyxing.apk) 使用独立的本地存储，可并存。未同步的本地待办、做题记录和通知权限不会自动迁移。两款应用同时开启提醒时可能收到重复通知。

- 在手机上点「其他 → 添加桌面小组件」添加「月红浮云」，推荐 4 × 2。红红在左，月初在右，中间每 12 秒轮换一条待办。点击标题打开对应任务，下方可查看今天进度、全部待办或添加任务。缩窄组件时，两个人物会一起缩小。
- 在「其他 → 外观配色 → 浮云背景」选择不透明、半透明（默认）或全透明。设置仅保存在本机，对手机桌面上的所有月红浮云生效，人物和文字始终保持不透明。
- Windows 浮云版 0.4.5 在「设置 → 桌面组件」打开「浮云」。红红在主云左侧，月初在右侧，中间的待办与飘过桌面的任务轮换显示。关闭浮云或完成全部任务后，浮云消失。上方的 Windows 0.4.4 安装包未包含此功能。
- 「浮云背景」可选不透明、半透明（默认）或全透明，同时改变主云和飘过桌面的云底。人物和文字保持清晰。电脑和手机各自保存透明度，桌面待办列表仍使用独立的半透明开关。

在 Windows 上使用 PowerShell 7、JDK 和 Android 35 SDK 构建独立安卓包。执行 `./android/build.ps1 -Fuyun -PlatformJar <android.jar 路径> -BuildTools <构建工具目录>`，输出为 `release/android/Shiyan-Fuyun.apk`。包名为 `com.shiyan.todo.fuyun`。签名保存在 `SigningRoot` 下独立的 `fuyun` 目录，请在后续升级时复用同一密钥并妥善备份，勿提交到仓库。

## Android

在右上角点「＋ 添加待办」。今天的进度下方可以直接打开日历、我的清单、七日复盘和回收站。底部「其他」集中放置账号、桌面小组件、配色、通知和备份。清空回收站前会显示将永久删除的总项数。

| 今天首页 | 其他与设置 | 清空回收站 |
| :---: | :---: | :---: |
| <img src="docs/screenshots/android-today.png" alt="今天首页，右上角添加待办，底部右侧为其他"> | <img src="docs/screenshots/android-other.png" alt="其他面板，含账号、桌面小组件、外观、通知和备份"> | <img src="docs/screenshots/android-trash.png" alt="清空回收站前确认永久删除两项示例待办"> |

## Windows

<p align="center">
  <img src="docs/screenshots/today.png" alt="Windows 今天视图，侧栏可立即同步，任务按状态分组" width="100%">
</p>

| 日历 | 七日复盘 |
| :---: | :---: |
| <img src="docs/screenshots/calendar.png" alt="按月浏览任务并查看当天安排"> | <img src="docs/screenshots/review.png" alt="过去七天的完成数量和趋势"> |

## 界面配色

![拾焰十套配色，左栏东方月初，右栏涂山红红](docs/screenshots/palettes.svg)

| 东方月初 | 涂山红红 |
| --- | --- |
| 月白金 | 红绡 |
| 青墨 | 梅酿 |
| 玄夜金 | 夜绯 |
| 鸢尾潮 | 朱柿苔 |
| 潮汐夜 | 暮紫霞 |

## 功能

- **今天**：汇总逾期、当天到期与当天应做的每日重复任务，快速添加、完成、编辑和删除。
- **收件箱**：没有安排日期的任务先进入收件箱。
- **日历**：月视图浏览任务，选中日期后可查看当天任务、快速添加或添加详细任务。
- **复盘**：近 7 天完成数、按时完成率、今日完成，以及按完成时间统计的趋势图。
- **重复任务**：支持每日、每周重复；完成时只保留一个后续实例，撤销完成会回退未修改的后续实例。
- **提醒**：独立的提醒时间；应用运行期间发送 Windows 通知，错过的提醒在回到应用时统一提示。
- **桌面组件**：独立小窗默认显示今天和逾期任务，可切换查看全部未完成任务，支持快速添加、勾选完成、拖动、位置记忆、可选置顶和半透明背景。组件右上角的半圆按钮和主窗口设置均可切换透明背景，偏好会自动保存。
- **回收站与备份**：软删除可恢复；支持 JSON 导出／导入，导入前校验格式并保留原数据副本。
- **外观**：东方月初与涂山红红两种角色意象，各含五套配色，主窗口与桌面组件同步。
- **桌面集成**：托盘常驻、开机自启、主窗口位置记忆。

## 手机与电脑同步

月红浮云优先展示今天的事项，包括逾期和每日任务。同组按置顶、重要性和时间排序。今日任务完成后显示完成提示。超过 24 项时分批轮换，系统刷新时更新批次。小米桌面也可双指捏合，进入「添加小部件 → 全部应用 → 安卓小部件」，找到拾焰后拖到桌面。

在 Windows 的「设置 → 拾焰账号」或 Android 底部导航的「其他 → 拾焰账号」输入账号名和密码，在一台设备点「注册新账号」，另一台使用相同凭据点「登录并同步」。首次登录会把本机的旧待办和清单合并进该账号。账号名支持 3–32 位英文字母、数字和下划线，密码至少 8 位。请保存好密码，当前版本没有自助找回入口。

前台联网时，两端自动接收变更并合并待办。要主动检查更新，可在手机待办列表顶部下拉并松手。未登录时会直接打开「拾焰账号」，已登录时会同步。在电脑上可点击左侧的「立即同步」。离线修改保存在本机，重连后会补齐。手机也会登记每天一次的联网后台任务，执行时间由 Android 调度。退出账号会切回访客空间，重新登录可继续使用原账号的本地记录。

## 安装

Android 下载发布页内的 `shiyan_zyxing.apk`，打开安装包即可安装或覆盖升级。

Windows 从 [Releases](https://github.com/fengyuzxl/Todo_zyxing/releases) 下载 `Shiyan-Setup-<version>.exe`，按向导安装。安装范围默认为当前用户，可选择安装目录，并创建桌面和开始菜单快捷方式。

安装包目前没有代码签名证书，Windows SmartScreen 可能提示“未知发布者”。选择“更多信息 → 仍要运行”即可；如介意，可从源码构建。

免安装版可通过 `npm run pack:win` 生成，运行 `release/win-unpacked/拾焰.exe` 即可；移动文件夹后需要重新开启开机自启。

## 数据与隐私

- 数据文件：`%APPDATA%\拾焰\tasks.json`
- 登录后通过 HTTPS 与该账号的托管空间交换待办和清单。
- 备份文件由用户手动选择位置导出；导入失败不会覆盖当前数据。
- 卸载应用不会自动删除数据文件，如需彻底清理请手动删除上述目录。

## 开发

要求：Windows 10/11、Node.js 22+、npm。

```bash
git clone https://github.com/fengyuzxl/Todo_zyxing.git
cd Todo_zyxing
npm install
npm start             # 启动开发版
npm test              # 存储与领域逻辑单元测试
npm run test:desktop  # Electron 双窗口冒烟测试
npm run dist:win      # 构建 NSIS 安装包
```

`npm run test:desktop` 会使用隔离的临时用户数据目录启动真实 Electron 窗口，验证主窗口与桌面组件同步、主题切换、位置恢复、开机自启开关和提醒调度。

## 技术结构

```text
app/
  main.cjs       Electron 主进程：窗口、托盘、通知、IPC、自启
  preload.cjs    受限 IPC 桥
  store.cjs      数据模型、原子写入、重复规则、提醒状态、备份校验
  ui.html        主窗口与桌面组件标记
  ui.css         十套主题与响应式布局
  ui.js          渲染器交互与视图
assets/          应用图标与品牌资源
scripts/         图标生成脚本
test/            node:test 单元测试与 Playwright Electron 测试
docs/            产品截图与早期设计稿
```

渲染器启用 `contextIsolation` 与 `sandbox`，关闭 Node 集成，并设置严格 CSP；渲染器只能通过 preload 暴露的 IPC 读写状态。主进程是唯一的数据写入者，保存时使用临时文件替换，避免半写入。

## 测试

```bash
npm test
```

当前包含 10 项存储与领域测试，覆盖持久化、重复任务、撤销、回收站、清单操作、备份校验、提醒分类、窗口状态校验、写入失败和损坏文件启动。

## 声明

“东方月初”“涂山红红”等角色及相关作品版权归原作者及版权方所有。本项目是非商业性质的个人兴趣作品，不包含原作图片或动画素材，主题仅以角色意象和配色作为设计灵感。

## 许可证

[MIT](LICENSE)
