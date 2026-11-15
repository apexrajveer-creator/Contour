//! Search song: search YouTube and download a song's audio with the bundled yt-dlp and ffmpeg.
//!
//! Both tools are bundled through Tauri's `externalBin` and installed next to the app's executable.
//! Search uses yt-dlp's flat playlist mode (fast: no per-video page fetches). Downloads take the best
//! audio stream and convert it losslessly to FLAC, which Contour's decoder always reads (YouTube's best
//! stream is often Opus, which it doesn't).

use serde::Serialize;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

/// The download in progress (one at a time), so it can be cancelled.
static ACTIVE: Mutex<Option<Child>> = Mutex::new(None);
/// The search in progress: a newer search stops it, so stale results never arrive.
static SEARCH: Mutex<Option<Child>> = Mutex::new(None);
/// Milliseconds since the epoch when the download last made progress (for the stall watchdog).
static LAST_PROGRESS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
fn now_ms() -> u64 { std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0) }
/// Stop a process and anything it started (ffmpeg under yt-dlp).
fn stop(mut c: Child) {
    #[cfg(windows)]
    { let _ = command(Path::new("taskkill")).args(["/PID", &c.id().to_string(), "/T", "/F"]).status(); }
    let _ = c.kill();
    let _ = c.wait();
}

pub(crate) fn tool(name: &str) -> Result<PathBuf, String> {
    let dir = std::env::current_exe().map_err(|e| e.to_string())?.parent().map(Path::to_path_buf).ok_or("no app folder")?;
    let file = if cfg!(windows) { format!("{name}.exe") } else { name.to_string() };
    let p = dir.join(file);
    if p.exists() { Ok(p) } else { Err(format!("{name} isn't bundled with this build. Run scripts/fetch-tools.ps1, then rebuild.")) }
}

fn command(path: &Path) -> Command {
    #[allow(unused_mut)] // mutated only on Windows (no-console flag)
    let mut c = Command::new(path);
    #[cfg(windows)]
    c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW: no console flashes
    c
}

#[derive(Serialize)]
pub struct YtResult {
    id: String,
    title: String,
    channel: String,
    /// Seconds (0 when unknown, e.g. live streams).
    duration: f64,
    thumb: String,
}

/// YouTube search: up to 25 results with title, channel, duration and thumbnail.
#[tauri::command]
pub async fn yt_search(query: String) -> Result<Vec<YtResult>, String> {
    let query = query.trim().to_string();
    if query.is_empty() { return Ok(vec![]); }
    let yt = tool("yt-dlp")?;
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(old) = SEARCH.lock().unwrap().take() { stop(old); } // a newer search replaces the old one
        let mut child = command(&yt)
            .args(["--flat-playlist", "-J", "--no-warnings", "--ignore-config", "--socket-timeout", "10", "--extractor-retries", "2"])
            .arg(format!("ytsearch25:{query}"))
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("Couldn't start yt-dlp: {e}"))?;
        let (mut so, mut se) = (child.stdout.take().ok_or("no output")?, child.stderr.take().ok_or("no output")?);
        let out_t = std::thread::spawn(move || { let mut b = Vec::new(); let _ = std::io::Read::read_to_end(&mut so, &mut b); b });
        let err_t = std::thread::spawn(move || { let mut b = String::new(); let _ = std::io::Read::read_to_string(&mut se, &mut b); b });
        let id = child.id();
        *SEARCH.lock().unwrap() = Some(child);
        // wait up to 25 s; a newer search or the timeout ends this one
        let start = std::time::Instant::now();
        let status = loop {
            let mut slot = SEARCH.lock().unwrap();
            match slot.as_mut() {
                Some(c) if c.id() == id => match c.try_wait() {
                    Ok(Some(st)) => { slot.take(); break Some(st); }
                    Ok(None) if start.elapsed().as_secs() >= 25 => { if let Some(c) = slot.take() { drop(slot); stop(c); } return Err("The search took too long. Check your connection and try again.".into()); }
                    Ok(None) => {}
                    Err(_) => { slot.take(); break None; }
                },
                _ => return Err("superseded".into()), // replaced by a newer search
            }
            drop(slot);
            std::thread::sleep(std::time::Duration::from_millis(40));
        };
        let (stdout, stderr) = (out_t.join().unwrap_or_default(), err_t.join().unwrap_or_default());
        if !status.map(|s| s.success()).unwrap_or(false) { return Err(friendly(&stderr)); }
        let v: serde_json::Value = serde_json::from_slice(&stdout).map_err(|_| "yt-dlp returned something unexpected".to_string())?;
        let results = v["entries"]
            .as_array()
            .map(|a| a.iter().filter_map(|e| {
                let id = e["id"].as_str()?.to_string();
                if !valid_id(&id) { return None; }
                Some(YtResult {
                    title: e["title"].as_str().unwrap_or("Untitled").to_string(),
                    channel: e["channel"].as_str().or_else(|| e["uploader"].as_str()).unwrap_or("").to_string(),
                    duration: e["duration"].as_f64().unwrap_or(0.0),
                    thumb: format!("https://i.ytimg.com/vi/{id}/mqdefault.jpg"),
                    id,
                })
            }).collect())
            .unwrap_or_default();
        Ok(results)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn valid_id(id: &str) -> bool {
    (6..=20).contains(&id.len()) && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn friendly(err: &str) -> String {
    let e = err.to_lowercase();
    if e.contains("unable to download") || e.contains("getaddrinfo") || e.contains("timed out") { return "Couldn't reach YouTube. Check your internet connection.".into(); }
    if e.contains("sign in to confirm") { return "YouTube is asking to confirm you're not a bot. Try again in a little while, or update yt-dlp.".into(); }
    if e.contains("video unavailable") || e.contains("private video") { return "That video isn't available.".into(); }
    let last = err.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("Something went wrong.");
    last.trim().trim_start_matches("ERROR: ").to_string()
}

#[derive(Serialize, Clone)]
struct DlProgress {
    fraction: f32,
    stage: String,
}

/// The finished FLAC for a video, found on disk by its id. Success is decided by this, not by yt-dlp's
/// exit code or printed path: a failed cover-art step exits with an error after the song is saved, and on
/// Windows a printed path with non-English characters can come back in the wrong encoding.
fn finished_flac(dir: &Path, tag: &str) -> Option<PathBuf> {
    std::fs::read_dir(dir).ok()?.flatten().find_map(|e| {
        let n = e.file_name().to_string_lossy().into_owned();
        let done = n.contains(tag) && n.ends_with(".flac") && !n.contains(".temp.") && !n.contains(".part");
        (done && e.metadata().map(|m| m.len() > 10_000).unwrap_or(false)).then(|| e.path())
    })
}

/// Download one result's best audio as FLAC; returns the file's path. Emits `dl-progress`.
#[tauri::command]
pub async fn yt_download(app: AppHandle, id: String) -> Result<String, String> {
    if !valid_id(&id) { return Err("That isn't a valid video.".into()); }
    let yt = tool("yt-dlp")?;
    let ff = tool("ffmpeg")?;
    let ff_dir = ff.parent().ok_or("no ffmpeg folder")?.to_path_buf();
    let out_dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("downloads");
    std::fs::create_dir_all(&out_dir).map_err(|e| e.to_string())?;
    if ACTIVE.lock().unwrap().is_some() { return Err("A download is already running.".into()); }
    // already downloaded: reuse it instantly
    let tag = format!("[{id}]");
    if let Some(f) = finished_flac(&out_dir, &tag) {
        let _ = app.emit("dl-progress", DlProgress { fraction: 1.0, stage: "Done".into() });
        return Ok(f.display().to_string());
    }
    let template = out_dir.join("%(title).120B [%(id)s].%(ext)s");
    let mut child = command(&yt)
        .args(["-f", "bestaudio/best", "-x", "--audio-format", "flac", "--audio-quality", "0"])
        .args(["--no-playlist", "--newline", "--no-warnings", "--ignore-config", "--progress", "--no-mtime", "--encoding", "utf-8"])
        .args(["--concurrent-fragments", "4", "--retries", "5", "--fragment-retries", "5", "--extractor-retries", "3", "--socket-timeout", "15"])
        .args(["--embed-thumbnail", "--write-thumbnail", "--convert-thumbnails", "jpg"]) // embedded, and kept beside the song in case embedding fails // the video's thumbnail becomes the song's cover (album colours use it)
        .args(["--progress-template", "download:PROG %(progress._percent_str)s"])
        .args(["--print", "after_move:FILE %(filepath)s"])
        .arg("--ffmpeg-location").arg(&ff_dir)
        .arg("-o").arg(&template)
        .arg("--")
        .arg(format!("https://www.youtube.com/watch?v={id}"))
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Couldn't start yt-dlp: {e}"))?;
    let stdout = child.stdout.take().ok_or("no output")?;
    let stderr = child.stderr.take().ok_or("no output")?;
    *ACTIVE.lock().unwrap() = Some(child);
    // the stall watchdog: no progress for 60 s (180 s while converting) stops the download
    LAST_PROGRESS.store(now_ms(), std::sync::atomic::Ordering::SeqCst);
    let converting = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let (conv_w, stalled) = (converting.clone(), std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false)));
    let stalled_w = stalled.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(std::time::Duration::from_secs(2));
        if ACTIVE.lock().unwrap().is_none() { break; }
        let limit = if conv_w.load(std::sync::atomic::Ordering::SeqCst) { 180_000 } else { 60_000 };
        if now_ms().saturating_sub(LAST_PROGRESS.load(std::sync::atomic::Ordering::SeqCst)) > limit {
            stalled_w.store(true, std::sync::atomic::Ordering::SeqCst);
            if let Some(c) = ACTIVE.lock().unwrap().take() { stop(c); }
            break;
        }
    });
    let cleanup_dir = out_dir.clone();
    let cleanup_tag = tag.clone();
    let (found_dir, found_tag) = (out_dir.clone(), tag.clone());

    let app2 = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        // errors arrive on stderr; collect them while progress and the final path come on stdout
        let err_thread = std::thread::spawn(move || BufReader::new(stderr).lines().map_while(Result::ok).collect::<Vec<_>>().join("\n"));
        let mut file = None;
        let emit = |fraction: f32, stage: &str| { let _ = app2.emit("dl-progress", DlProgress { fraction, stage: stage.into() }); };
        emit(0.0, "Starting");
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if let Some(p) = line.strip_prefix("PROG ") {
                if let Ok(v) = p.trim().trim_end_matches('%').trim().parse::<f32>() {
                    LAST_PROGRESS.store(now_ms(), std::sync::atomic::Ordering::SeqCst);
                    emit((v / 100.0).clamp(0.0, 1.0) * 0.9, "Downloading");
                    if v >= 100.0 { converting.store(true, std::sync::atomic::Ordering::SeqCst); emit(0.92, "Converting to FLAC"); }
                }
            } else if let Some(p) = line.strip_prefix("FILE ") {
                file = Some(p.trim().to_string());
            }
        }
        let errors = err_thread.join().unwrap_or_default();
        let status = ACTIVE.lock().unwrap().take().map(|mut c| c.wait());
        let cancelled = status.is_none() && !stalled.load(std::sync::atomic::Ordering::SeqCst);
        // the song on disk is what counts (a cover-art error or a garbled printed path is not a failure)
        let on_disk = (!cancelled).then(|| finished_flac(&found_dir, &found_tag)).flatten()
            .or_else(|| file.filter(|f| Path::new(f).exists() && f.ends_with(".flac")).map(PathBuf::from));
        let outcome = match on_disk {
            Some(f) if !stalled.load(std::sync::atomic::Ordering::SeqCst) => { emit(1.0, "Done"); Ok(f.display().to_string()) }
            _ if stalled.load(std::sync::atomic::Ordering::SeqCst) => Err("The download stalled. Check your connection and try again.".into()),
            _ if cancelled => Err("cancelled".into()),
            _ => Err(if errors.is_empty() { "The download didn't finish.".into() } else { friendly(&errors) }),
        };
        if outcome.is_err() {
            // leave no half-finished files behind
            if let Ok(rd) = std::fs::read_dir(&cleanup_dir) {
                for e in rd.flatten() {
                    let n = e.file_name().to_string_lossy().into_owned();
                    if n.contains(&cleanup_tag) && !n.ends_with(".flac") { let _ = std::fs::remove_file(e.path()); }
                }
            }
        }
        outcome
    })
    .await
    .map_err(|e| e.to_string())?;
    result
}

/// Stop the download (and its conversion) and any search in progress.
#[tauri::command]
pub fn yt_cancel() {
    if let Some(c) = ACTIVE.lock().unwrap().take() { stop(c); }
    if let Some(c) = SEARCH.lock().unwrap().take() { stop(c); }
}

/// Update the bundled yt-dlp in place (YouTube changes often; a fresh yt-dlp usually fixes failures).
#[tauri::command]
pub async fn yt_update() -> Result<String, String> {
    let yt = tool("yt-dlp")?;
    tauri::async_runtime::spawn_blocking(move || {
        let out = command(&yt).arg("-U").output().map_err(|e| format!("Couldn't start yt-dlp: {e}"))?;
        let text = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
        if text.contains("is up to date") { Ok("The downloader is already up to date.".into()) }
        else if text.contains("Updated yt-dlp") || text.contains("Updating to") { Ok("The downloader is updated. Try again.".into()) }
        else if out.status.success() { Ok("The downloader is up to date.".into()) }
        else { Err(friendly(&text)) }
    })
    .await
    .map_err(|e| e.to_string())?
}

/// A frame from a video file (PNG bytes), for album colours when the video has no embedded cover.
/// Empty when the file has no video, or ffmpeg isn't bundled.
pub fn video_frame(path: &Path) -> Vec<u8> {
    let Ok(ff) = tool("ffmpeg") else { return Vec::new() };
    for at in ["20", "3", "0"] {
        let out = command(&ff)
            .args(["-v", "error", "-ss", at, "-i"]).arg(path)
            .args(["-frames:v", "1", "-vf", "scale=160:-1", "-f", "image2pipe", "-vcodec", "png", "-"])
            .output();
        if let Ok(o) = out { if o.status.success() && o.stdout.len() > 100 { return o.stdout; } }
    }
    Vec::new()
}

/// Whether this build carries the downloader tools (the interface hides the feature otherwise).
#[tauri::command]
pub fn yt_available() -> bool {
    tool("yt-dlp").is_ok() && tool("ffmpeg").is_ok()
}
