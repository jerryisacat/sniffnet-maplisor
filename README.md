# Maplisor

Maplisor 是 Sniffnet 的地图版桌面前端，用来查看应用正在与哪些国家或地区通信，以及每秒收发了多少数据。

本仓库继承自 [GyulyVGC/sniffnet](https://github.com/GyulyVGC/sniffnet)，不是上游官方发行版。应用代码仅对前端做了定制，包括桌面窗口、地图、图表及其数据适配层。抓包、协议解析、应用识别和流量统计沿用 Sniffnet 的原有实现。

## 从源码编译部署

本仓库只提供源码，不单独发布 GitHub Release、安装包或容器镜像。Maplisor 界面目前仅支持 **macOS**，不带 `--maplisor` 参数时仍打开 Sniffnet 原版界面。

编译前请安装 Xcode Command Line Tools（`xcode-select --install`）和包含 Cargo 的 [Rust 稳定版工具链](https://www.rust-lang.org/tools/install)。界面资源随程序编译，无需安装 Node.js 或启动 Web 服务。

在包含 Maplisor 的仓库根目录执行：

```sh
cargo build --locked --release -p sniffnet
./target/release/sniffnet --maplisor
```

`--release` 是 Cargo 的本地优化编译选项，不会上传或发布任何文件。更新源码后，重新执行上述命令即可。

## 选择数据源

启动后可以选择网络接口，也可以打开已有的 PCAP 文件。两种方式也可以通过命令行直接指定：

```sh
./target/release/sniffnet --maplisor --adapter en0
./target/release/sniffnet --maplisor --pcap /path/to/capture.pcap
```

将 `en0` 换成实际接口名。实时监测需要当前用户有访问 macOS 抓包设备（BPF）的权限。没有权限时可先导入有读取权限的 PCAP 文件，无需以管理员身份运行桌面程序。

## 如何读图

- **连接**：按单向连接统计。最近 60 秒内出现过就保留，再次出现会重新计时。静止的连线表示这一秒没有流量。
- **速率**：实时采集收到首个数据包后，后端每秒汇总一次接收和发送字节数。速率不是最近一分钟的平均值。
- **位置**：本机默认为示意点，可手动选择地区。远端位置由本地 IP 数据库估算，弧线不代表实际路由。局域网和无法定位的连接仍可在列表查看。
- **离线文件**：按抓包时间计算窗口，导入完成后停在文件末尾。PCAP 不提供本机应用名称，Sniffnet 可能会发起反向 DNS 查询来显示主机名。

## 许可与数据来源

感谢 [Sniffnet 贡献者](CONTRIBUTORS.md)。代码沿用上游的 [MIT](LICENSE-MIT) 或 [Apache-2.0](LICENSE-APACHE) 双许可证。地图底图与地区标注使用 [Natural Earth](https://www.naturalearthdata.com/) 数据。本产品包含由 [MaxMind](https://www.maxmind.com/) 提供的 GeoLite2 IP 地理位置和 ASN 数据。
