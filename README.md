# 拾焰 · Shiyan Todo

[![Tests](https://github.com/fengyuzxl/Todo_zyxing/actions/workflows/test.yml/badge.svg)](https://github.com/fengyuzxl/Todo_zyxing/actions/workflows/test.yml)

拾焰是一款面向 Windows 的离线个人待办应用。它不依赖账号或云服务，任务、设置和提醒数据都只保存在本机。

<p align="center">
  <img src="docs/screenshots/today.png" alt="今天" width="100%">
</p>

<p align="center">
  <img src="docs/screenshots/calendar.png" alt="日历" width="49%">
  <img src="docs/screenshots/review.png" alt="复盘" width="49%">
</p>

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

- **今天**：汇总逾期与当天任务，快速添加、完成、编辑和删除。
- **收件箱**：没有安排日期的任务先进入收件箱。
- **日历**：月视图浏览任务，选中日期后可查看当天任务、快速添加或添加详细任务。
- **复盘**：近 7 天完成数、按时完成率、今日完成，以及按完成时间统计的趋势图。
- **重复任务**：支持每日、每周重复；完成时只保留一个后续实例，撤销完成会回退未修改的后续实例。
- **提醒**：独立的提醒时间；应用运行期间发送 Windows 通知，错过的提醒在回到应用时统一提示。
- **桌面组件**：独立小窗显示今天和逾期任务，支持快速添加、勾选完成、拖动、位置记忆、可选置顶和半透明背景。组件右上角的半圆按钮和主窗口设置均可切换透明背景，偏好会自动保存。
- **回收站与备份**：软删除可恢复；支持 JSON 导出／导入，导入前校验格式并保留原数据副本。
- **外观**：东方月初与涂山红红两种角色意象，各含五套配色，主窗口与桌面组件同步。
- **桌面集成**：托盘常驻、开机自启、主窗口位置记忆。

## 安装

从 [Releases](../../releases) 下载最新的 `Shiyan-Setup-<version>.exe`，按向导安装。安装范围默认为当前用户，可选择安装目录，并创建桌面和开始菜单快捷方式。

安装包目前没有代码签名证书，Windows SmartScreen 可能提示“未知发布者”。选择“更多信息 → 仍要运行”即可；如介意，可从源码构建。

免安装版可通过 `npm run pack:win` 生成，运行 `release/win-unpacked/拾焰.exe` 即可；移动文件夹后需要重新开启开机自启。

## 数据与隐私

- 数据文件：`%APPDATA%\拾焰\tasks.json`
- 应用不发起网络请求，不包含账号、统计或云同步功能。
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
