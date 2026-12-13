# Maplisor

## Linux 原生 Web 监测（可选）

远端城市定位（可选）：安装 Python `maxminddb`，为 Web 服务设置 `MAPLISOR_CITY_DB=/path/to/DBIP-City.mmdb` 并重启。仅需 Web 用户可读的本地 City MMDB；数据库不随源码分发。[DB-IP City Lite](https://db-ip.com/db/download/ip-to-city-lite) 需按许可署名。按城市查询时使用同一条城市库记录的国家和坐标，缺少城市时回退至原地区。地图和连接筛选区分城市，国家计数仍按国家去重。IP 地理位置为近似值，可能是 CDN、代理或隧道的节点，不代表真实物理路径。

Web 版不启动 GTK、WebKit 或远程桌面；仍需下文列出的编译依赖。网页复用 `src/maplisor/ui`，浏览器本地绘图，每秒取一次当前快照。桌面入口不变。构建后分别运行：

```sh
# 采集进程：使用专用账号和 CAP_NET_RAW；替换为真实接口名。
# 预先创建仅采集端可写的私有目录，建议使用 tmpfs。Web 账号只需组读权限。
umask 027
./target/release/sniffnet --adapter ens3 --web-dir /run/maplisor-feed

# 独立低权限进程：Python 3.11+，aiohttp 3.9+ (<4)。密码文件预置至少 16 位随机 ASCII 字符。
python3 web/server.py --web-dir /run/maplisor-feed --password-file /path/to/private/password --port 6080 --locate
```

只监听 `127.0.0.1`，用户名 `maplisor`。请通过受限网络 HTTPS 反向代理访问，不要公开快照目录。使用 `--password-file` 时页面与 API 均需认证。仅在已有受限网络代理（例如 Tailscale Serve）时，可将 `--password-file /path/to/private/password` 替换为 `--no-auth-host node.example.ts.net:6080`，填写代理保留的实际 Host（含非默认端口）。两者必选其一。免密模式下所有能访问该入口的设备以及能向本机回环发送对应 Host 的进程都能读取连接数据；Host 校验不代替身份认证，勿通过公网或 Funnel 暴露。快照包含地址，固定文件原子替换，不存储原始数据包。网页暂停只冻结当前标签页，不影响其他用户；网卡由服务端指定，网页不能打开服务器文件。`--locate` 可选：服务端启动后及每六小时向 `ipinfo.io/json` 查询自身公网出口的近似城市与坐标，不提交连接列表。失败时保留上次结果并重试，首次失败显示未定位，可手动选地区。测试：`python3 -B -m unittest discover -s web`。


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

## 应用识别与连接分组

- 总览是唯一地图入口，应用详情和连接快照可跳转到总览，清除地图上的应用标签可恢复全部连线。筛选只作用于地图，不改变全局速率。
- 地图在浏览器本地分层绘制，视角不变时复用底图，动态光轨跟随浏览器刷新。ICMPv4/ICMPv6 统一显示为「网络探测」并以虚线绘制，同地的其他流量保留实线。该分类也包含控制和差错通知，不表示所有 ICMP 都是 Ping。
- 点击总览地图上的目的地，切换应用或主机排行，点击行查看对应连接。地区占比按当前应用、收发方向筛选后可定位的本秒速率计算，区内占比以该地区本秒速率为分母；分母为零显示 `—`。连接数为近 60 秒单向记录，非 60 秒累计流量。隐藏地址时禁用主机排行。
- Linux Web 版保留采集器识别的进程名。对未知 TCP/UDP，Web 端每个采集帧共用一次 `/usr/bin/ss -HOnatu --cgroup`（iproute2、cgroup v2），按协议和本地/对端地址端口补充所属 systemd 服务；无连接 UDP 也检查本地绑定，归属冲突时不猜。只在当前活动秒匹配，结果在内存中随对应单向记录过期；不保存 PID、命令行、完整控制组路径，不要求 root 或额外 capability。服务名不一定是子进程名。短连接、非服务进程或系统不支持时仍可能未识别；离线 PCAP 不做此匹配。
- 连接页可按服务商、应用、主机名或不分组查看。先筛选，再汇总单向连接数和本秒速率，点击分组下钻。未解析主机按 IP 分组，隐藏地址时禁用主机名分组。服务商按主机名后缀推断，云平台不代表租户；Tailscale 本机应用优先归入 Tailscale。快照分别展示应用依据和主机名推断的远端网络。监测物理接口看到的是隧道外层，不能由此推断加密流量中的具体业务。
- 回归测试：`python3 -B -m unittest discover -s web`、`node --test web/test_dashboard.js`（Node.js 仅测试需要）。

## 如何读图

- **连接**：按单向连接统计。最近 60 秒内出现过就保留，再次出现会重新计时。静止的连线表示这一秒没有流量。
- **速率**：实时采集收到首个数据包后，后端每秒汇总一次接收和发送字节数。速率不是最近一分钟的平均值。
- **位置**：本机默认为示意点，可手动选择地区。远端位置由本地 IP 数据库估算，弧线不代表实际路由。局域网和无法定位的连接仍可在列表查看。
- **离线文件**：按抓包时间计算窗口，导入完成后停在文件末尾。PCAP 不提供本机应用名称，Sniffnet 可能会发起反向 DNS 查询来显示主机名。

## 许可与数据来源

感谢 [Sniffnet 贡献者](CONTRIBUTORS.md)。代码沿用上游的 [MIT](LICENSE-MIT) 或 [Apache-2.0](LICENSE-APACHE) 双许可证。地图底图与地区标注使用 [Natural Earth](https://www.naturalearthdata.com/) 数据。本产品包含由 [MaxMind](https://www.maxmind.com/) 提供的 GeoLite2 IP 地理位置和 ASN 数据。
