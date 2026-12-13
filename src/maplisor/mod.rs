mod capture;

use self::capture::{Capture, Source};
use crate::cli::Args;
use crate::gui::types::conf::Conf;
use serde::{Deserialize, Serialize};
use std::error::Error;
use std::time::{Duration, Instant};
use winit::application::ApplicationHandler;
use winit::dpi::LogicalSize;
use winit::event::WindowEvent;
use winit::event_loop::{ActiveEventLoop, ControlFlow, EventLoop, EventLoopProxy};
use winit::window::{Window, WindowId};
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
    window: Option<Window>,
    proxy: EventLoopProxy<Command>,
    conf: Conf,
    initial: Option<Source>,
    capture: Option<Capture>,
    error: Option<Box<dyn Error>>,
}

pub fn run(conf: Conf, args: &Args) -> Result<(), Box<dyn Error>> {
    let event_loop = EventLoop::<Command>::with_user_event().build()?;
    let initial = args
        .pcap
        .clone()
        .map(Source::File)
        .or_else(|| args.adapter().map(|name| Source::Adapter(name.to_owned())));
    let mut dashboard = Dashboard {
        webview: None,
        window: None,
        proxy: event_loop.create_proxy(),
        conf,
        initial,
        capture: None,
        error: None,
    };
    event_loop.run_app(&mut dashboard)?;
    dashboard.error.map_or(Ok(()), Err)
}

impl Dashboard {
    fn open(&mut self, events: &ActiveEventLoop) -> Result<(), Box<dyn Error>> {
        let window = events.create_window(
            Window::default_attributes()
                .with_title("Maplisor")
                .with_inner_size(LogicalSize::new(1440, 900))
                .with_min_inner_size(LogicalSize::new(760, 660)),
        )?;
        let proxy = self.proxy.clone();
        let webview = WebViewBuilder::new()
            .with_html(DOCUMENT)
            .with_incognito(true)
            .with_navigation_handler(|url| url == "about:blank")
            .with_new_window_req_handler(|_, _| NewWindowResponse::Deny)
            .with_ipc_handler(move |request| {
                if let Ok(command) = serde_json::from_str(request.body()) {
                    let _ = proxy.send_event(command);
                }
            })
            .build(&window)?;
        self.window = Some(window);
        self.webview = Some(webview);
        Ok(())
    }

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
}

impl ApplicationHandler<Command> for Dashboard {
    fn resumed(&mut self, events: &ActiveEventLoop) {
        if self.window.is_none()
            && let Err(error) = self.open(events)
        {
            self.error = Some(error);
            events.exit();
        }
    }

    fn user_event(&mut self, _: &ActiveEventLoop, command: Command) {
        match command {
            Command::Ready => match self.initial.take() {
                Some(source) => self.start(source),
                None => self.choose_source(None),
            },
            Command::Adapter { name } if self.capture.is_none() => {
                self.start(Source::Adapter(name));
            }
            Command::Import if self.capture.is_none() => {
                if let Some(file) = rfd::FileDialog::new()
                    .add_filter("PCAP", &["pcap", "pcapng", "cap"])
                    .pick_file()
                {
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

    fn window_event(&mut self, events: &ActiveEventLoop, _: WindowId, event: WindowEvent) {
        if matches!(event, WindowEvent::CloseRequested) {
            self.capture = None;
            events.exit();
        }
    }

    fn about_to_wait(&mut self, events: &ActiveEventLoop) {
        let Some(capture) = &mut self.capture else {
            events.set_control_flow(ControlFlow::Wait);
            return;
        };
        let Some(delay) = capture.poll_delay_ms() else {
            events.set_control_flow(ControlFlow::Wait);
            return;
        };
        events.set_control_flow(ControlFlow::WaitUntil(
            Instant::now() + Duration::from_millis(delay),
        ));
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
