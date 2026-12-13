mod capture;
#[cfg_attr(target_os = "linux", path = "linux.rs")]
#[cfg_attr(target_os = "macos", path = "macos.rs")]
mod platform;

use self::capture::{Capture, Source};
use crate::cli::Args;
use crate::gui::types::conf::Conf;
use serde::{Deserialize, Serialize};
use std::error::Error;
use std::path::PathBuf;
use std::time::Duration;
use wry::{NewWindowResponse, WebView, WebViewBuilder};

const DOCUMENT: &str = concat!(
    include_str!("ui/index.html"),
    "<style>",
    include_str!("ui/style.css"),
    "</style><script>",
    include_str!("ui/assets.js"),
    include_str!("ui/regions.js"),
    include_str!("ui/chart.js"),
    include_str!("ui/map.js"),
    include_str!("ui/dashboard.js"),
    "</script></body></html>"
);

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "lowercase")]
enum Command {
    Ready,
    Adapter { name: String },
    Import,
    Pause,
    Stop,
}

struct Dashboard {
    webview: Option<WebView>,
    conf: Conf,
    initial: Option<Source>,
    capture: Option<Capture>,
}

pub fn run(conf: Conf, args: &Args) -> Result<(), Box<dyn Error>> {
    #[cfg(target_os = "linux")]
    if let Some(dir) = &args.ui.web_dir {
        let adapter = args.adapter().ok_or("Missing network adapter")?;
        let mut capture = Capture::start(conf, Source::Adapter(adapter.to_owned()))?;
        let target = dir.join("snapshot.json");
        let staging = dir.join("snapshot.tmp");
        loop {
            // Both paths are inside a private, single-writer directory on tmpfs.
            // Readers see one complete frame even while the next is being written.
            std::fs::write(&staging, serde_json::to_vec(&capture.snapshot())?)?;
            std::fs::rename(&staging, &target)?;
            loop {
                let delay = capture.poll_delay_ms().ok_or("Capture stopped")?;
                std::thread::sleep(Duration::from_millis(delay));
                if capture.poll()? {
                    break;
                }
            }
        }
    }
    let initial = args
        .ui
        .pcap
        .clone()
        .map(Source::File)
        .or_else(|| args.adapter().map(|name| Source::Adapter(name.to_owned())));
    platform::run(Dashboard {
        webview: None,
        conf,
        initial,
        capture: None,
    })
}

fn webview<'window>(send: impl Fn(Command) + 'static) -> WebViewBuilder<'window> {
    WebViewBuilder::new()
        .with_html(DOCUMENT)
        .with_incognito(true)
        .with_navigation_handler(|url| url == "about:blank")
        .with_new_window_req_handler(|_, _| NewWindowResponse::Deny)
        .with_ipc_handler(move |request| {
            if let Ok(command) = serde_json::from_str(request.body()) {
                send(command);
            }
        })
}

impl Dashboard {
    fn emit(&self, event: &str, payload: &impl Serialize) {
        if let Some(view) = &self.webview
            && let Ok(json) = serde_json::to_string(payload)
        {
            let _ = view.evaluate_script(&format!("window.receive('{event}',{json})"));
        }
    }

    fn choose_source(&mut self, error: Option<&str>) {
        self.capture = None;
        let adapters: Vec<_> = pcap::Device::list()
            .unwrap_or_default()
            .into_iter()
            .map(|device| device.name)
            .collect();
        self.emit(
            "choose",
            &serde_json::json!({
                "adapters": adapters, "preferred": self.conf.device.device_name, "error": error
            }),
        );
    }

    fn start(&mut self, source: Source) {
        match Capture::start(self.conf.clone(), source) {
            Ok(mut capture) => {
                self.emit("start", &capture.snapshot());
                self.capture = Some(capture);
            }
            Err(error) => self.choose_source(Some(&error)),
        }
    }

    fn handle(&mut self, command: Command, pick_file: impl FnOnce() -> Option<PathBuf>) {
        match command {
            Command::Ready => match self.initial.take() {
                Some(source) => self.start(source),
                None => self.choose_source(None),
            },
            Command::Adapter { name } if self.capture.is_none() => {
                self.start(Source::Adapter(name));
            }
            Command::Import if self.capture.is_none() => {
                if let Some(file) = pick_file() {
                    self.start(Source::File(file.to_string_lossy().into_owned()));
                }
            }
            Command::Pause => {
                if let Some(capture) = &mut self.capture {
                    capture.toggle_pause();
                    let frame = capture.snapshot();
                    self.emit("data", &frame);
                }
            }
            Command::Stop => self.choose_source(None),
            Command::Adapter { .. } | Command::Import => {}
        }
    }

    fn poll_delay(&self) -> Option<Duration> {
        self.capture
            .as_ref()?
            .poll_delay_ms()
            .map(Duration::from_millis)
    }

    fn poll(&mut self) {
        let Some(capture) = &mut self.capture else {
            return;
        };
        match capture.poll() {
            Ok(true) => {
                let frame = capture.snapshot();
                self.emit("data", &frame);
            }
            Ok(false) => {}
            Err(error) => self.choose_source(Some(&error)),
        }
    }
}
