use std::fs;
use std::path::PathBuf;
use std::time::Duration;
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;

#[cfg(desktop)]
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};

const APP_HOST: &str = "mr-capsules.vercel.app";
const APP_URL: &str = "https://mr-capsules.vercel.app/";
const CONTENT_ATOM_URL: &str =
    "https://github.com/alchemist4real/MR-CAPSULES-CONTENT/commits/main.atom";
const POLL_INTERVAL: Duration = Duration::from_secs(15 * 60);

struct FeedEntry {
    sha: String,
    title: String,
}

fn extract_tag(block: &str, tag: &str) -> Option<String> {
    let open = format!("<{tag}>");
    let open_attr = format!("<{tag} ");
    let start = if let Some(pos) = block.find(&open) {
        pos + open.len()
    } else if let Some(pos) = block.find(&open_attr) {
        let rest = &block[pos..];
        let gt = rest.find('>')?;
        pos + gt + 1
    } else {
        return None;
    };
    let close = format!("</{tag}>");
    let rest = &block[start..];
    let end = rest.find(&close)?;
    Some(rest[..end].to_string())
}

fn decode_xml_entities(input: &str) -> String {
    input
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
}

fn parse_latest_commit(xml: &str) -> Option<FeedEntry> {
    let entry_start = xml.find("<entry>")?;
    let rest = &xml[entry_start + "<entry>".len()..];
    let entry_end = rest.find("</entry>")?;
    let entry = &rest[..entry_end];

    let raw_id = extract_tag(entry, "id")?;
    let sha = raw_id
        .rsplit("Commit/")
        .next()
        .unwrap_or(&raw_id)
        .trim()
        .to_string();
    if sha.is_empty() {
        return None;
    }

    let raw_title = extract_tag(entry, "title").unwrap_or_default();
    let title = decode_xml_entities(&raw_title)
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    let clean_title = if title.is_empty() {
        "New or updated modules are ready.".to_string()
    } else {
        title
    };

    Some(FeedEntry {
        sha,
        title: clean_title,
    })
}

fn state_file_path(app: &AppHandle) -> Option<PathBuf> {
    let dir = app.path().app_local_data_dir().ok()?;
    let _ = fs::create_dir_all(&dir);
    Some(dir.join("last_content_sha.txt"))
}

fn read_saved_sha(app: &AppHandle) -> Option<String> {
    let path = state_file_path(app)?;
    let content = fs::read_to_string(path).ok()?;
    let trimmed = content.trim().to_string();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed)
    }
}

fn write_saved_sha(app: &AppHandle, sha: &str) {
    if let Some(path) = state_file_path(app) {
        let _ = fs::write(path, sha);
    }
}

async fn check_content_once(client: &reqwest::Client, app: &AppHandle, manual: bool) {
    let resp = match client
        .get(CONTENT_ATOM_URL)
        .header("User-Agent", "MrCapsulesTauri/2.0")
        .header("Cache-Control", "no-cache")
        .send()
        .await
    {
        Ok(r) if r.status().is_success() => r,
        _ => {
            if manual {
                let _ = app
                    .notification()
                    .builder()
                    .title("Update check failed")
                    .body("Check your internet connection.")
                    .show();
            }
            return;
        }
    };

    let xml = match resp.text().await {
        Ok(t) => t,
        Err(_) => return,
    };

    let Some(latest) = parse_latest_commit(&xml) else {
        return;
    };

    match read_saved_sha(app) {
        None => {
            // Baseline on first run so existing commits do not spam a notification.
            write_saved_sha(app, &latest.sha);
            if manual {
                let _ = app
                    .notification()
                    .builder()
                    .title("Up to date")
                    .body("Mr. Capsules is synced with the latest content.")
                    .show();
            }
        }
        Some(prev) if prev != latest.sha => {
            write_saved_sha(app, &latest.sha);
            let _ = app
                .notification()
                .builder()
                .title("Content updated")
                .body(&latest.title)
                .show();
        }
        Some(_) => {
            if manual {
                let _ = app
                    .notification()
                    .builder()
                    .title("Up to date")
                    .body("No new content updates right now.")
                    .show();
            }
        }
    }
}

fn start_content_watcher(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let client = match reqwest::Client::builder()
            .timeout(Duration::from_secs(12))
            .build()
        {
            Ok(c) => c,
            Err(_) => return,
        };

        // Initial baseline/check shortly after startup
        tokio::time::sleep(Duration::from_secs(8)).await;
        loop {
            check_content_once(&client, &app, false).await;
            tokio::time::sleep(POLL_INTERVAL).await;
        }
    });
}

fn trigger_manual_update_check(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let client = match reqwest::Client::builder()
            .timeout(Duration::from_secs(12))
            .build()
        {
            Ok(c) => c,
            Err(_) => return,
        };
        check_content_once(&client, &app, true).await;
    });
}

// Strict parsed-URL check prevents prefix spoofing like mr-capsules.vercel.app.evil.com
fn is_allowed_in_app(url: &Url) -> bool {
    match url.scheme() {
        "https" => url.host_str() == Some(APP_HOST),
        "about" | "data" | "blob" | "tauri" => true,
        _ => false,
    }
}

fn is_safe_external_scheme(url: &Url) -> bool {
    matches!(url.scheme(), "https" | "http" | "mailto" | "tel")
}

#[cfg(desktop)]
fn focus_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

#[cfg(desktop)]
fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    let open_i = MenuItem::with_id(app, "open", "Open Mr. Capsules", true, None::<&str>)?;
    let reload_i = MenuItem::with_id(app, "reload", "Reload", true, None::<&str>)?;
    let check_i = MenuItem::with_id(app, "check", "Check Updates", true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let quit_i = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open_i, &reload_i, &check_i, &sep, &quit_i])?;

    let mut tray_builder = TrayIconBuilder::with_id("mrc-tray")
        .menu(&menu)
        .tooltip("Mr. Capsules")
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => focus_main_window(app),
            "reload" => {
                focus_main_window(app);
                if let Some(win) = app.get_webview_window("main") {
                    if let Ok(url) = APP_URL.parse::<Url>() {
                        let _ = win.navigate(url);
                    }
                }
            }
            "check" => trigger_manual_update_check(app.clone()),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                focus_main_window(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        tray_builder = tray_builder.icon(icon.clone());
    }

    let _ = tray_builder.build(app)?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init());

    #[cfg(desktop)]
    {
        builder = builder
            .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
                focus_main_window(app);
            }))
            .plugin(tauri_plugin_window_state::Builder::default().build());
    }

    builder
        .setup(|app| {
            let handle = app.handle().clone();
            let parsed_url: Url = APP_URL.parse().expect("valid app URL");

            if app.get_webview_window("main").is_none() {
                let nav_handle = handle.clone();
                let mut win_builder =
                    WebviewWindowBuilder::new(app, "main", WebviewUrl::External(parsed_url));

                #[cfg(desktop)]
                {
                    win_builder = win_builder
                        .title("Mr. Capsules")
                        .inner_size(1180.0, 760.0)
                        .min_inner_size(360.0, 540.0)
                        .resizable(true)
                        .center();
                }

                win_builder = win_builder.on_navigation(move |url| {
                    if is_allowed_in_app(url) {
                        return true;
                    }
                    if is_safe_external_scheme(url) {
                        let _ = nav_handle.opener().open_url(url.as_str(), None::<&str>);
                    }
                    false
                });

                let _ = win_builder.build()?;
            }

            #[cfg(desktop)]
            {
                let _ = setup_tray(&handle);
            }

            let _ = handle.notification().request_permission();
            start_content_watcher(handle);
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Mr. Capsules");
}
