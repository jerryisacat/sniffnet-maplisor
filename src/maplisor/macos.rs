use super::{Command, Dashboard, webview};
use std::error::Error;
use std::time::Instant;
use winit::application::ApplicationHandler;
use winit::dpi::LogicalSize;
use winit::event::WindowEvent;
use winit::event_loop::{ActiveEventLoop, ControlFlow, EventLoop, EventLoopProxy};
use winit::window::{Window, WindowId};

struct App {
    dashboard: Dashboard,
    window: Option<Window>,
    proxy: EventLoopProxy<Command>,
    error: Option<Box<dyn Error>>,
}

pub(super) fn run(dashboard: Dashboard) -> Result<(), Box<dyn Error>> {
    let event_loop = EventLoop::<Command>::with_user_event().build()?;
    let mut app = App {
        dashboard,
        window: None,
        proxy: event_loop.create_proxy(),
        error: None,
    };
    event_loop.run_app(&mut app)?;
    app.error.map_or(Ok(()), Err)
}

impl App {
    fn open(&mut self, events: &ActiveEventLoop) -> Result<(), Box<dyn Error>> {
        let window = events.create_window(
            Window::default_attributes()
                .with_title("Maplisor")
                .with_inner_size(LogicalSize::new(1440, 900))
                .with_min_inner_size(LogicalSize::new(760, 660)),
        )?;
        let proxy = self.proxy.clone();
        let view = webview(move |command| {
            let _ = proxy.send_event(command);
        })
        .build(&window)?;
        self.window = Some(window);
        self.dashboard.webview = Some(view);
        Ok(())
    }
}

impl ApplicationHandler<Command> for App {
    fn resumed(&mut self, events: &ActiveEventLoop) {
        if self.window.is_none()
            && let Err(error) = self.open(events)
        {
            self.error = Some(error);
            events.exit();
        }
    }

    fn user_event(&mut self, _: &ActiveEventLoop, command: Command) {
        self.dashboard.handle(command, || {
            rfd::FileDialog::new()
                .add_filter("PCAP", &["pcap", "pcapng", "cap"])
                .pick_file()
        });
    }

    fn window_event(&mut self, events: &ActiveEventLoop, _: WindowId, event: WindowEvent) {
        if matches!(event, WindowEvent::CloseRequested) {
            self.dashboard.capture = None;
            events.exit();
        }
    }

    fn about_to_wait(&mut self, events: &ActiveEventLoop) {
        self.dashboard.poll();
        events.set_control_flow(
            self.dashboard
                .poll_delay()
                .map_or(ControlFlow::Wait, |delay| {
                    ControlFlow::WaitUntil(Instant::now() + delay)
                }),
        );
    }
}
