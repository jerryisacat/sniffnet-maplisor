# Maplisor

Maplisor 是 Sniffnet 的地图版桌面前端，用来查看应用正在与哪些国家或地区通信，以及每秒收发了多少数据。

本仓库继承自 [GyulyVGC/sniffnet](https://github.com/GyulyVGC/sniffnet)，不是上游官方发行版。应用代码仅对前端做了定制，包括桌面窗口、地图、图表及其数据适配层。抓包、协议解析、应用识别和流量统计沿用 Sniffnet 的原有实现。

## 从源码编译部署

本仓库只提供源码，不单独发布 GitHub Release、安装包或容器镜像。Linux 和 macOS 使用同一套 Maplisor 页面，直接编译进 `sniffnet`，无需安装 Node.js 或启动 Web 服务。

### Linux

Linux 默认打开 Maplisor，原来的 `sniffnet` 和 `sniffnet --adapter eth0` 启动方式不变。要打开原版 Sniffnet 界面，添加 `--classic`。

安装 [Rust 稳定版工具链](https://www.rust-lang.org/tools/install) 和系统依赖。以 Debian 12 为例，在仓库根目录执行：

```sh
sudo apt-get update
sudo apt-get install -y build-essential pkg-config libpcap-dev libasound2-dev libfontconfig1-dev libxkbcommon-x11-0 libwebkit2gtk-4.1-dev fonts-noto-cjk
cargo build --locked --release -p sniffnet
./target/release/sniffnet
```

如果原来使用 Docker，在仓库根目录执行 `docker build -t sniffnet-maplisor:local .`，将原有启动配置中的镜像替换为这个本地镜像。容器入口仍是 `sniffnet`，保留原有的显示会话挂载、网络配置和抓包权限即可。

与上游一样，Linux 需要可用的 X11 或 Wayland 图形会话。通过 Tailscale 访问已有远程桌面时，继续使用原来的连接方式。程序本身不监听网页端口，仅有 Tailscale 网络连接不能直接在浏览器里打开桌面窗口。

### macOS

安装 Xcode Command Line Tools（`xcode-select --install`）和 Rust 稳定版工具链。macOS 保留原版默认入口，通过 `--maplisor` 打开新界面：

```sh
cargo build --locked --release -p sniffnet
./target/release/sniffnet --maplisor
```

`--release` 是 Cargo 的本地优化编译选项，不会上传或发布任何文件。更新源码后，重新执行上述命令即可。

## 选择数据源

启动后可以选择网络接口，也可以打开已有的 PCAP 文件。以 Linux 为例，以下两条命令分别指定实时接口和离线文件：

```sh
./target/release/sniffnet --adapter eth0
./target/release/sniffnet --pcap /path/to/capture.pcap
```

请把 `eth0` 换成实际接口名。macOS 在命令中加上 `--maplisor`，例如 `./target/release/sniffnet --maplisor --adapter en0`。实时监测沿用 Sniffnet 的系统抓包权限要求；没有权限时可以先导入可读的 PCAP 文件。

## 如何读图

- **连接**：按单向连接统计。最近 60 秒内出现过就保留，再次出现会重新计时。静止的连线表示这一秒没有流量。
- **速率**：实时采集收到首个数据包后，后端每秒汇总一次接收和发送字节数。速率不是最近一分钟的平均值。
- **位置**：本机默认为示意点，可手动选择地区。远端位置由本地 IP 数据库估算，弧线不代表实际路由。局域网和无法定位的连接仍可在列表查看。
- **离线文件**：按抓包时间计算窗口，导入完成后停在文件末尾。PCAP 不提供本机应用名称，Sniffnet 可能会发起反向 DNS 查询来显示主机名。

## 许可与数据来源

感谢 [Sniffnet 贡献者](CONTRIBUTORS.md)。代码沿用上游的 [MIT](LICENSE-MIT) 或 [Apache-2.0](LICENSE-APACHE) 双许可证。地图底图与地区标注使用 [Natural Earth](https://www.naturalearthdata.com/) 数据。本产品包含由 [MaxMind](https://www.maxmind.com/) 提供的 GeoLite2 IP 地理位置和 ASN 数据。
