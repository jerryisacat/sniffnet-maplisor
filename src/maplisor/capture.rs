use crate::Sniffer;
use crate::gui::types::conf::Conf;
use crate::gui::types::export_pcap::ExportPcap;
use crate::gui::types::filters::Filters;
use crate::gui::types::message::Message;
use crate::mmdb::country::get_country;
use crate::networking::capture::BackendTrafficMessage;
use crate::networking::manage_packets::{get_address_to_lookup, is_local_connection};
use crate::networking::types::address_port_pair::AddressPortPair;
use crate::networking::types::capture_context::{CaptureError, CaptureSourcePicklist};
use crate::networking::types::data_representation::DataRepr;
use crate::networking::types::program::Program;
use crate::networking::types::traffic_direction::TrafficDirection;
use crate::notifications::types::notifications::Notifications;
use serde::Serialize;
use sniffnet_packet_parser::LinkType;
use std::collections::HashMap;
use std::net::IpAddr;
use std::path::Path;

const MAP_WINDOW_SECS: u64 = 60;

pub enum Source {
    Adapter(String),
    File(String),
}

#[derive(Serialize)]
pub struct Snapshot {
    pub source: String,
    pub offline: bool,
    pub finished: bool,
    pub paused: bool,
    pub second: u64,
    pub down: u128,
    pub up: u128,
    pub samples: Vec<(u64, u128, u128)>,
    pub flows: Vec<Flow>,
}

#[derive(Serialize)]
pub struct Flow {
    app: String,
    domain: String,
    region: String,
    local: IpAddr,
    source: Option<u16>,
    ip: IpAddr,
    port: Option<u16>,
    protocol: String,
    service: String,
    incoming: bool,
    bytes: u128,
    age: u64,
}

pub struct Capture {
    sniffer: Sniffer,
    source: String,
    offline: bool,
    finished: bool,
    second: u64,
    last_seen: HashMap<AddressPortPair, u64>,
    samples: Vec<(u64, u128, u128)>,
}

impl Capture {
    pub fn start(mut conf: Conf, source: Source) -> Result<Self, String> {
        conf.export_pcap = ExportPcap::default();
        conf.settings.notifications = Notifications::default();
        conf.filters = Filters::default();
        let offline = matches!(source, Source::File(_));
        let name = match source {
            Source::Adapter(name) => {
                conf.capture_source_picklist = CaptureSourcePicklist::Device;
                conf.device.device_name.clone_from(&name);
                name
            }
            Source::File(path) => {
                conf.capture_source_picklist = CaptureSourcePicklist::File;
                conf.import_pcap_path.clone_from(&path);
                Path::new(&path)
                    .file_name()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .into_owned()
            }
        };
        let mut sniffer = Sniffer::new(conf);
        if !offline && sniffer.capture_source.get_name() != name {
            return Err(format!("找不到网络接口 {name}"));
        }
        let _ = sniffer.update(Message::Start);
        if let Some(CaptureError::Fatal(error)) = &sniffer.capture_error {
            return Err(error.clone());
        }
        if sniffer.current_capture_rx.1.is_none()
            || !sniffer
                .capture_source
                .get_link_type()
                .is_some_and(LinkType::is_supported)
        {
            return Err("无法启动此数据源".into());
        }
        Ok(Self {
            sniffer,
            source: name,
            offline,
            finished: false,
            second: 0,
            last_seen: HashMap::new(),
            samples: Vec::new(),
        })
    }

    pub fn toggle_pause(&mut self) {
        if !self.finished {
            let _ = self.sniffer.update(Message::Freeze);
        }
    }

    pub fn poll_delay_ms(&self) -> Option<u64> {
        if self.sniffer.frozen || self.sniffer.current_capture_rx.1.is_none() {
            None
        } else if self.offline && !self.finished {
            Some(16)
        } else {
            Some(120)
        }
    }

    pub fn poll(&mut self) -> Result<bool, String> {
        if self.sniffer.frozen {
            return Ok(false);
        }
        let Some(receiver) = self.sniffer.current_capture_rx.1.clone() else {
            return Ok(false);
        };
        let mut changed = false;
        for _ in 0..64 {
            let message = match receiver.try_recv() {
                Ok(message) => message,
                Err(async_channel::TryRecvError::Empty) => break,
                Err(async_channel::TryRecvError::Closed) if self.finished => {
                    self.sniffer.current_capture_rx.1 = None;
                    break;
                }
                Err(async_channel::TryRecvError::Closed) => {
                    return Err("采集意外中断，请检查网络接口或文件格式。".into());
                }
            };
            match &message {
                BackendTrafficMessage::TickRun(_, interval, _, finished) => {
                    self.second += 1;
                    self.last_seen
                        .extend(interval.map.keys().map(|key| (*key, self.second)));
                    if self.offline {
                        let bytes = DataRepr::bytes(false);
                        self.samples.push((
                            self.second,
                            interval.tot_data_info.incoming_data(bytes),
                            interval.tot_data_info.outgoing_data(bytes),
                        ));
                    }
                    self.finished = *finished;
                }
                BackendTrafficMessage::OfflineGap(_, gap) => self.second += u64::from(*gap),
                _ => {}
            }
            let _ = self.sniffer.update(message.into());
            changed = true;
            if !self.offline {
                break;
            }
        }
        Ok(changed)
    }

    pub fn snapshot(&mut self) -> Snapshot {
        let traffic = &self.sniffer.info_traffic;
        let per_second = DataRepr::bytes(true);
        let mut regions = HashMap::new();
        self.last_seen
            .retain(|_, second| self.second - *second < MAP_WINDOW_SECS);
        let mut flows = Vec::with_capacity(self.last_seen.len());
        for (key, &second) in &self.last_seen {
            let pair = &traffic.map[key];
            let ip = get_address_to_lookup(key, pair.traffic_direction);
            let incoming = pair.traffic_direction == TrafficDirection::Incoming;
            let (local, source, port) = if incoming {
                (key.dst_ip, key.dst_port, key.src_port)
            } else {
                (key.src_ip, key.src_port, key.dst_port)
            };
            let host = self.sniffer.addresses_resolved.get(&ip);
            let region = regions.entry(ip).or_insert_with(|| {
                if ip.is_loopback()
                    || match ip {
                        IpAddr::V4(address) => address.is_private() || address.is_link_local(),
                        IpAddr::V6(address) => {
                            address.is_unique_local() || address.is_unicast_link_local()
                        }
                    }
                    || is_local_connection(&ip, self.sniffer.capture_source.get_addresses())
                {
                    return "local".to_owned();
                }
                host.map_or_else(
                    || get_country(&ip, &self.sniffer.mmdb_readers.country),
                    |(_, host)| host.country,
                )
                .to_string()
            });
            flows.push(Flow {
                app: match &pair.program {
                    Program::NamePath((name, _)) => name.clone(),
                    _ if self.offline => "离线流量".into(),
                    Program::Unknown => "未识别应用".into(),
                    Program::NotApplicable => "其他流量".into(),
                },
                domain: host.map_or_else(|| ip.to_string(), |(name, _)| name.clone()),
                region: region.clone(),
                local,
                source,
                ip,
                port,
                protocol: key.protocol.to_string(),
                service: pair.service.to_string(),
                incoming,
                bytes: pair.transmitted_data(per_second),
                age: self.second - second,
            });
        }
        Snapshot {
            source: self.source.clone(),
            offline: self.offline,
            finished: self.finished,
            paused: self.sniffer.frozen,
            second: self.second,
            samples: std::mem::take(&mut self.samples),
            down: traffic.tot_data_info.incoming_data(per_second),
            up: traffic.tot_data_info.outgoing_data(per_second),
            flows,
        }
    }
}

impl Drop for Capture {
    fn drop(&mut self) {
        if let Some(receiver) = &self.sniffer.current_capture_rx.1 {
            receiver.close();
        }
        if self.sniffer.frozen {
            self.toggle_pause();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::networking::types::info_address_port_pair::InfoAddressPortPair;
    use crate::{InfoTraffic, Protocol};
    use std::fs::{File, remove_file};
    use std::io::Write;
    use std::time::{Duration, Instant};

    #[test]
    #[serial_test::parallel]
    fn live_snapshot_uses_remote_endpoint_and_clears_idle_rates()
    -> Result<(), Box<dyn std::error::Error>> {
        let mut sniffer = Sniffer::new(Conf::default());
        let (sender, receiver) = async_channel::unbounded();
        sniffer.current_capture_rx = (1, Some(receiver));
        let mut capture = Capture {
            sniffer,
            source: "test".into(),
            offline: false,
            finished: false,
            second: 0,
            last_seen: HashMap::new(),
            samples: Vec::new(),
        };
        let remote = IpAddr::from([8, 8, 8, 8]);
        let local = IpAddr::from([192, 168, 1, 2]);
        let key = AddressPortPair::new(remote, Some(443), local, Some(52000), Protocol::Tcp);
        let pair = InfoAddressPortPair {
            bytes: 512,
            packets: 1,
            program: Program::NamePath(("Browser".into(), "/test/Browser".into())),
            traffic_direction: TrafficDirection::Incoming,
            ..InfoAddressPortPair::default()
        };
        let mut interval = InfoTraffic::default();
        interval.tot_data_info = pair.data_info();
        interval.map.insert(key, pair);
        for message in [interval, InfoTraffic::default()] {
            sender.try_send(BackendTrafficMessage::TickRun(
                1,
                message,
                Vec::new(),
                false,
            ))?;
        }
        assert!(capture.poll()?);
        let frame = capture.snapshot();
        assert_eq!((frame.down, frame.up), (512, 0));
        let flow = &frame.flows[0];
        assert_eq!((flow.local, flow.source), (local, Some(52000)));
        assert_eq!((flow.ip, flow.port), (remote, Some(443)));
        assert_eq!(flow.region, "US");
        assert_eq!(flow.app, "Browser");
        assert_eq!((flow.age, flow.bytes), (0, 512));
        assert!(capture.poll()?);
        let idle = capture.snapshot();
        assert_eq!((idle.down, idle.up), (0, 0));
        assert_eq!((idle.flows[0].age, idle.flows[0].bytes), (1, 0));
        Ok(())
    }

    fn loopback_capture() -> Vec<u8> {
        let mut bytes = vec![
            0xd4, 0xc3, 0xb2, 0xa1, 2, 0, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 255, 255, 0, 0, 1, 0, 0, 0,
        ];
        for (second, source, destination) in [
            (1_u32, 50001_u16, 53_u16),
            (2, 50002, 53),
            (2, 50003, 53),
            (61, 50003, 53),
            (61, 53, 50003),
        ] {
            let mut frame = vec![0; 12];
            frame.extend([8, 0, 0x45, 0, 0, 28, 0, 0, 0, 0, 64, 17, 0, 0]);
            frame.extend([127, 0, 0, 1, 127, 0, 0, 1]);
            frame.extend(source.to_be_bytes());
            frame.extend(destination.to_be_bytes());
            frame.extend([0, 8, 0, 0]);
            for field in [second, 0, 42, 42] {
                bytes.extend(field.to_le_bytes());
            }
            bytes.extend(frame);
        }
        bytes
    }

    #[test]
    #[serial_test::parallel]
    fn offline_map_expires_at_sixty_seconds_and_uses_current_rates()
    -> Result<(), Box<dyn std::error::Error>> {
        let path = std::env::temp_dir().join(format!("maplisor-{}.pcap", std::process::id()));
        File::create_new(&path)?.write_all(&loopback_capture())?;
        let result = Capture::start(
            Conf::default(),
            Source::File(path.to_string_lossy().into_owned()),
        );
        remove_file(path)?;
        let mut capture = result?;
        let deadline = Instant::now() + Duration::from_secs(5);
        while !capture.finished {
            assert!(
                Instant::now() < deadline,
                "timed out waiting for offline packets"
            );
            if !capture.poll()? {
                std::thread::sleep(Duration::from_millis(5));
            }
        }
        let frame = capture.snapshot();
        assert_eq!(frame.second, 61);
        assert_eq!(frame.samples, [(1, 0, 42), (2, 0, 84), (61, 42, 42)]);
        assert_eq!((frame.down, frame.up), (42, 42));
        assert_eq!(frame.flows.len(), 3);
        assert!(
            frame
                .flows
                .iter()
                .all(|flow| flow.region == "local" && flow.port == Some(53))
        );
        let idle = frame
            .flows
            .iter()
            .find(|flow| flow.source == Some(50002))
            .ok_or("missing idle flow")?;
        assert_eq!((idle.age, idle.bytes), (59, 0));
        for incoming in [true, false] {
            assert!(frame.flows.iter().any(|flow| flow.incoming == incoming
                && flow.source == Some(50003)
                && flow.age == 0
                && flow.bytes == 42));
        }
        assert_eq!(capture.snapshot().samples, Vec::new());
        Ok(())
    }
}
