use std::fs;
use std::path::PathBuf;
use std::time::Duration;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;

const APP_ORIGIN: &str = "https://mr-capsules.vercel.app";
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

async fn check_content_once(client: &reqwest::Client, app: &AppHandle) {
    let resp = match client
        .get(CONTENT_ATOM_URL)
        .header("User-Agent", "MrCapsulesTauri/2.0")
        .header("Cache-Control", "no-cache")
        .send()
        .await
    {
        Ok(r) if r.status().is_success() => r,
        _ => return,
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
        Some(_) => {}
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
            check_content_once(&client, &app).await;
            tokio::time::sleep(POLL_INTERVAL).await;
        }
    });
}

fn is_allowed_in_app(url: &str) -> bool {
    url.starts_with(APP_ORIGIN)
        || url.starts_with("about:")
        || url.starts_with("data:")
        || url.starts_with("blob:")
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            let handle = app.handle().clone();
            let parsed_url = APP_URL.parse().expect("valid app URL");

            // Reuse existing config window if present, otherwise create it cleanly
            if app.get_webview_window("main").is_none() {
                let nav_handle = handle.clone();
                let mut builder = WebviewWindowBuilder::new(
                    app,
                    "main",
                    WebviewUrl::External(parsed_url),
                );
                #[cfg(desktop)]
                {
                    builder = builder
                        .title("Mr. Capsules")
                        .inner_size(1180.0, 760.0)
                        .min_inner_size(360.0, 540.0)
                        .resizable(true)
                        .center();
                }
                builder = builder.on_navigation(move |url| {
                    let s = url.as_str();
                    if is_allowed_in_app(s) {
                        return true;
                    }
                    if s.starts_with("http://")
                        || s.starts_with("https://")
                        || s.starts_with("mailto:")
                        || s.starts_with("tel:")
                    {
                        let _ = nav_handle.opener().open_url(s, None::<&str>);
                    }
                    false
                });
                let _ = builder.build()?;
            }

            let _ = handle.notification().request_permission();
            start_content_watcher(handle);
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Mr. Capsules");
}
