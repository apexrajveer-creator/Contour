//! Diagnostics: a small rotating log (app log folder/contour.log, ~2 MB, one previous file kept), crash
//! capture, and a one-click report for bug reports. Nothing leaves the machine unless the user copies it.
use std::{
    fs::{File, OpenOptions},
    io::{Read, Seek, SeekFrom, Write},
    path::PathBuf,
    sync::Mutex,
};

static LOG: Mutex<Option<(PathBuf, File)>> = Mutex::new(None);
const MAX: u64 = 2 * 1024 * 1024;

/// UTC timestamp, e.g. 2026-11-13 02:41:07.123
fn stamp() -> String {
    let d = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default();
    let (secs, ms) = (d.as_secs() as i64, d.subsec_millis());
    let (days, rem) = (secs.div_euclid(86_400), secs.rem_euclid(86_400));
    // civil date from days since 1970-01-01 (Howard Hinnant's algorithm)
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02} {:02}:{:02}:{:02}.{ms:03}", rem / 3600, rem % 3600 / 60, rem % 60)
}

pub fn init(dir: PathBuf) {
    let _ = std::fs::create_dir_all(&dir);
    let path = dir.join("contour.log");
    if std::fs::metadata(&path).map(|m| m.len() > MAX).unwrap_or(false) {
        let _ = std::fs::rename(&path, dir.join("contour.old.log"));
    }
    if let Ok(f) = OpenOptions::new().create(true).append(true).open(&path) {
        *LOG.lock().unwrap() = Some((path, f));
    }
    line("info", &format!("── Contour {} starting · {} {} ──", env!("CARGO_PKG_VERSION"), std::env::consts::OS, std::env::consts::ARCH));
}

pub fn line(level: &str, msg: &str) {
    if let Ok(mut g) = LOG.lock() {
        if let Some((_, f)) = g.as_mut() {
            let msg: String = msg.chars().take(4000).collect();
            let _ = writeln!(f, "{} [{level}] {}", stamp(), msg.replace('\n', "\n    "));
            let _ = f.flush();
        }
    }
}

/// The last `n` lines of the log.
pub fn tail(n: usize) -> String {
    let Some(path) = LOG.lock().ok().and_then(|g| g.as_ref().map(|(p, _)| p.clone())) else { return String::new() };
    let Ok(mut f) = File::open(&path) else { return String::new() };
    let len = f.metadata().map(|m| m.len()).unwrap_or(0);
    let _ = f.seek(SeekFrom::Start(len.saturating_sub(256 * 1024)));
    let mut s = String::new();
    let _ = f.read_to_string(&mut s);
    let lines: Vec<&str> = s.lines().collect();
    lines[lines.len().saturating_sub(n)..].join("\n")
}

pub fn path() -> Option<PathBuf> { LOG.lock().ok().and_then(|g| g.as_ref().map(|(p, _)| p.clone())) }

/// Crashes in the engine are written to the log before the default handler runs.
pub fn install_panic_hook() {
    let default = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        line("panic", &format!("{info}"));
        default(info);
    }));
}
