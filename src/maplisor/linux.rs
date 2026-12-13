use super::{Dashboard, webview};
use gtk::prelude::*;
use gtk::{
    FileChooserAction, FileChooserNative, FileFilter, ResponseType, Window, WindowType, glib,
};
use std::error::Error;
use std::path::PathBuf;
use wry::WebViewBuilderExtUnix;

fn pick_file(window: &Window) -> Option<PathBuf> {
    let dialog = FileChooserNative::new(
        Some("打开 PCAP"),
        Some(window),
        FileChooserAction::Open,
        Some("打开"),
        Some("取消"),
    );
    let filter = FileFilter::new();
    filter.set_name(Some("PCAP"));
    for pattern in ["*.pcap", "*.pcapng", "*.cap"] {
        filter.add_pattern(pattern);
    }
    dialog.add_filter(filter);
    if dialog.run() == ResponseType::Accept {
        dialog.filename()
    } else {
        None
    }
}

pub(super) fn run(mut dashboard: Dashboard) -> Result<(), Box<dyn Error>> {
    gtk::init().map_err(|_| "无法连接图形会话，请在 X11 或 Wayland 桌面中运行 Sniffnet。")?;
    let window = Window::new(WindowType::Toplevel);
    window.set_title("Maplisor");
    let display = window.display();
    let (width, height) = display
        .primary_monitor()
        .or_else(|| display.monitor(0))
        .map_or((1440, 900), |monitor| {
            let area = monitor.workarea();
            (
                (area.width() - 64).clamp(760, 1440),
                (area.height() - 96).clamp(660, 900),
            )
        });
    window.set_default_size(width, height);
    window.set_size_request(760, 660);

    let (sender, receiver) = async_channel::unbounded();
    let close = sender.clone();
    window.connect_destroy(move |_| {
        close.close();
    });
    dashboard.webview = Some(
        webview(move |command| {
            let _ = sender.try_send(command);
        })
        .build_gtk(&window)?,
    );
    window.show_all();

    glib::MainContext::default().block_on(async {
        loop {
            let command = if let Some(delay) = dashboard.poll_delay() {
                let Ok(command) = glib::future_with_timeout(delay, receiver.recv()).await else {
                    dashboard.poll();
                    continue;
                };
                command
            } else {
                receiver.recv().await
            };
            let Ok(command) = command else { break };
            dashboard.handle(command, || pick_file(&window));
        }
    });
    Ok(())
}
