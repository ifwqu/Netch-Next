<p align="center">
  <img src="docs/logo.png" width="104" alt="Netch Next logo" />
</p>

<h1 align="center">Netch Rust</h1>

<p align="center">
  Netch Rust（原 Netch Next）— 用 Rust（Tauri v2）重写的 Netch 加速客户端，真实 mihomo 核心、深色 / 浅色双主题。
</p>

<p align="center">
  <a href="https://github.com/ifwqu/Netch-Rust/actions/workflows/build.yml"><img src="https://github.com/ifwqu/Netch-Rust/actions/workflows/build.yml/badge.svg" alt="Build" /></a>
  <img src="https://img.shields.io/badge/Rust-1.77%2B-000?logo=rust&logoColor=fff" alt="Rust" />
  <img src="https://img.shields.io/badge/Tauri-2-24C8DB?logo=tauri&logoColor=fff" alt="Tauri 2" />
  <img src="https://img.shields.io/badge/platform-Windows%20x64-0078D6?logo=windows&logoColor=fff" alt="Windows x64" />
  <img src="https://img.shields.io/badge/license-GPL--3.0-blue" alt="GPL-3.0" />
</p>

![Netch Next 总览](docs/screenshots/overview-running.png)

## 特性

- **真实转发**：内置 mihomo 1.19.34，按场景生成配置并启动核心；自动设置 / 恢复系统代理，管理员身份运行时启用 TUN（auto-route + DNS 劫持）。
- **四种模式**：进程（`PROCESS-NAME` 只代理指定程序）、网页代理（系统代理 / 本地混合端口）、TUN、主机共享（预留）；10 个内置预设按需开关。
- **节点与订阅**：支持 vless / vmess / trojan / ss / hysteria2 / tuic 等分享链接与 Base64 订阅内容；订阅地址按来源分组，可改名、筛选、单独更新与删除。
- **实时遥测与连接**：每秒读取 mihomo `/connections`，展示上下行速率、每条连接的进程、目标、命中规则、速率与持续时长。
- **场景**：总览页一键启停；场景卡节点行点击即可选节点；编辑器支持自动命名（按模式）、扫描文件夹与「运行中的进程」选择目标进程。
- **组件齐全**：随包内置 Mihomo / sing-box / Xray-core / WinTUN / tun2socks / pcap2socks / nfdriver.sys / GeoIP 数据库（Country.mmdb）/ PAC 规则表，按固定版本与 SHA-256 校验；环境自检 12 项。
- **界面**：星蓝 `#3B82F6` + 中性灰（墨夜 / 雪白）配色，参考 FlClash 系统蓝；应用图标为像素小鸡。

## 截图

| 深色 · 总览 | 浅色 · 总览 |
| --- | --- |
| ![深色总览](docs/screenshots/overview-dark.png) | ![浅色总览](docs/screenshots/overview-light.png) |
| **连接 · 实时** | **场景编辑器** |
| ![连接](docs/screenshots/connections.png) | ![场景编辑器](docs/screenshots/editor.png) |
| **节点** | **模式** |
| ![节点](docs/screenshots/nodes.png) | ![模式](docs/screenshots/modes.png) |

## 下载与使用

最新安装包见 [Releases](https://github.com/ifwqu/Netch-Rust/releases/latest)：

- `Netch-Next_x64-setup.exe`：NSIS 安装器（当前用户安装，无需管理员权限）
- `NetchNext-portable.zip`：便携版（exe + `bin/`）

快速上手：

1. 打开「节点」→「导入节点」，粘贴分享链接、Base64 订阅内容或订阅地址。
2. 在「场景」新建场景：选节点 + 勾选加速模式（进程模式可填 / 扫描 / 从运行中进程勾选目标程序）→ 保存。
3. 在「总览」点击启动。网页模式会自动设置系统代理；需要全局 / 进程级接管请以管理员身份运行（TUN）。
4. 停止场景或退出程序时会自动恢复系统代理。

> 需要 Windows 10/11 x64 与 WebView2 Runtime（Win11 自带）。Npcap 因许可限制不随包分发，需要主机共享模式时请自行安装。

## 从源码构建

```powershell
npm install -g @tauri-apps/cli@^2
pwsh scripts/fetch-binaries.ps1          # 拉取固定版本的内置组件并校验 SHA-256
cargo test --release --manifest-path src-tauri/Cargo.toml
tauri build
```

产物位于 `src-tauri/target/release/bundle/nsis/`。图标由 `python scripts/gen_icon.py` 从 `scripts/chicken.png` 生成。

## 测试

- Rust 单元测试 35 项：`cargo test --release --manifest-path src-tauri/Cargo.toml`
- UI 端到端测试 87 项：`npm run e2e`（先 `python -m http.server 8765 --directory ui`）
- 真实应用冒烟 19 项：`node scripts/app-smoke.mjs --port=9336 --sub=<订阅地址>`

## 文档

- 设计规范：[docs/DESIGN.md](docs/DESIGN.md)
- 版本说明：[docs/release-notes/](docs/release-notes/)

## 致谢与许可

基于 [ifwqu/Netch](https://github.com/ifwqu/Netch)（上游 NetchX/Netch）重制，遵循 **GNU GPL v3.0**。
随包组件：Mihomo（GPL-3.0）、sing-box（GPL-3.0）、Xray-core（MPL-2.0）、WinTUN（GPL-2.0）、tun2socks（MIT）、pcap2socks（MIT）、Loyalsoldier GeoIP / v2ray-rules-dat。
