//! ONNX Runtime session creation with hardware acceleration and automatic fallback.

use anyhow::{anyhow, Result};
use ort::session::Session;
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum Device {
    #[default]
    Auto,
    Cpu,
    Cuda,
    DirectMl,
    CoreMl,
}

impl Device {
    pub fn parse(s: &str) -> Option<Device> {
        Some(match s.to_ascii_lowercase().as_str() {
            "auto" => Device::Auto,
            "cpu" => Device::Cpu,
            "cuda" => Device::Cuda,
            "directml" | "dml" => Device::DirectMl,
            "coreml" => Device::CoreMl,
            _ => return None,
        })
    }
}

/// Accelerators compiled into this build (CPU is always available).
pub fn compiled_devices() -> Vec<Device> {
    #[allow(unused_mut)]
    let mut v = vec![Device::Auto, Device::Cpu];
    #[cfg(feature = "cuda")]
    v.push(Device::Cuda);
    #[cfg(target_os = "windows")]
    v.push(Device::DirectMl);
    #[cfg(target_os = "macos")]
    v.push(Device::CoreMl);
    v
}

static ENV: std::sync::OnceLock<ort::environment::Environment> = std::sync::OnceLock::new();

/// The process-wide ONNX Runtime environment (only one is allowed per process).
pub fn env() -> Result<&'static ort::environment::Environment> {
    static INIT: std::sync::Mutex<()> = std::sync::Mutex::new(());
    if let Some(e) = ENV.get() {
        return Ok(e);
    }
    // Models can now load on a background thread while another loads in the foreground: make sure
    // two threads can never both build an environment.
    let _guard = INIT.lock().unwrap_or_else(|p| p.into_inner());
    if let Some(e) = ENV.get() {
        return Ok(e);
    }
    let e = ort::init().with_name("contour").build().map_err(|e| anyhow!("onnx runtime init: {e}"))?;
    Ok(ENV.get_or_init(|| e))
}

/// True for backends that run the model on a graphics card or neural engine.
pub fn is_gpu_backend(backend: &str) -> bool {
    !backend.is_empty() && !backend.starts_with("CPU")
}

/// Threads for the spectrogram work that runs beside a model (STFT before it, inverse STFT after).
///
/// On a GPU the processor is otherwise idle and a single core cannot keep up with a fast card, so
/// the transforms spread over up to eight threads. On the CPU the model already uses every
/// physical core, so the transforms stay light. The audio is identical either way.
pub fn dsp_workers(backend: &str) -> usize {
    let logical = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(1);
    if is_gpu_backend(backend) {
        logical.saturating_sub(2).clamp(1, 8)
    } else if logical >= 4 {
        2
    } else {
        1
    }
}

/// Inference threads: one per physical core. Hyper-threads share execution units, and ONNX
/// Runtime's convolution kernels usually run slower when they are oversubscribed.
pub fn threads() -> usize {
    let physical = num_cpus::get_physical().max(1);
    if physical >= 2 { physical } else { num_cpus::get().max(1) }
}

fn level(optimize: bool) -> ort::session::builder::GraphOptimizationLevel {
    use ort::session::builder::GraphOptimizationLevel as L;
    if optimize { L::Level3 } else { L::Disable }
}

fn cpu_session(path: &Path, optimize: bool) -> Result<Session> {
    let b = Session::builder(env()?).map_err(|e| anyhow!("onnx runtime: {e}"))?;
    let b = b.with_optimization_level(level(optimize)).map_err(|e| anyhow!("{e}"))?;
    // Arena and memory-pattern planning stay on: every chunk has the same shape, so the buffers are
    // allocated once and reused, which is markedly faster than allocating per run.
    let b = b.with_intra_threads(threads()).map_err(|e| anyhow!("{e}"))?;
    // Fade-outs and reverb tails decay into subnormal floats, which x86 processors handle up to a
    // hundred times slower than ordinary numbers. Treating them as zero is inaudible (they are
    // below −750 dBFS) and keeps quiet passages as fast as loud ones.
    let mut b = b.with_flush_to_zero().map_err(|e| anyhow!("{e}"))?;
    b.commit_from_file(path).map_err(|e| anyhow!("could not load model {}: {e}", path.display()))
}

/// A CPU session with a chosen number of threads (background work leaves a core free for audio and
/// the interface).
pub fn cpu_session_threads(path: &Path, optimize: bool, threads: usize) -> Result<Session> {
    let b = Session::builder(env()?).map_err(|e| anyhow!("onnx runtime: {e}"))?;
    let b = b.with_optimization_level(level(optimize)).map_err(|e| anyhow!("{e}"))?;
    let b = b.with_intra_threads(threads.max(1)).map_err(|e| anyhow!("{e}"))?;
    let mut b = b.with_flush_to_zero().map_err(|e| anyhow!("{e}"))?;
    b.commit_from_file(path).map_err(|e| anyhow!("could not load model {}: {e}", path.display()))
}

/// Why each accelerator that was tried could not be used (most recent load only).
static NOTES: std::sync::Mutex<Vec<String>> = std::sync::Mutex::new(Vec::new());

/// Reasons the preferred accelerators were skipped during the last model load, e.g.
/// "CUDA: cudnn64_9.dll not found". Empty when the first choice worked.
pub fn accelerator_notes() -> Vec<String> {
    NOTES.lock().map(|n| n.clone()).unwrap_or_default()
}

fn short(e: impl std::fmt::Display) -> String {
    let s = e.to_string();
    let s = s.lines().find(|l| !l.trim().is_empty()).unwrap_or("").trim().to_string();
    if s.chars().count() > 220 { s.chars().take(220).collect::<String>() + "…" } else { s }
}

/// Load Contour's own DirectML (shipped next to the app) before ONNX Runtime asks for it. Windows'
/// System32 copy is years older than ONNX Runtime needs: with it, GPU work fails partway through a
/// job ("DmlFusedNode" errors). Loading ours by full path first means Windows reuses it for every
/// later request. If it's missing, DirectML is skipped with one clear note.
#[cfg(target_os = "windows")]
fn directml_ready() -> std::result::Result<(), String> {
    static READY: std::sync::OnceLock<std::result::Result<(), String>> = std::sync::OnceLock::new();
    READY.get_or_init(|| {
        use std::os::windows::ffi::OsStrExt;
        unsafe extern "system" { fn LoadLibraryW(name: *const u16) -> *mut std::ffi::c_void; }
        let dir = std::env::current_exe().ok().and_then(|p| p.parent().map(Path::to_path_buf)).ok_or_else(|| "Contour couldn't find its own folder.".to_string())?;
        let dll = dir.join("DirectML.dll");
        if !dll.exists() {
            return Err("Contour's DirectML component is missing, so it used the CPU. Reinstalling Contour fixes this.".into());
        }
        let wide: Vec<u16> = dll.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
        // SAFETY: a valid, NUL-terminated wide path; the module stays loaded for the app's lifetime.
        let module = unsafe { LoadLibraryW(wide.as_ptr()) };
        if module.is_null() { Err("Windows couldn't load Contour's DirectML component, so it used the CPU.".into()) } else { Ok(()) }
    }).clone()
}

/// Where Core ML keeps its compiled copy of `model` (`<models>/coreml-cache/<file>-<bytes>`), or
/// `None` when the folder can't be created or `CONTOUR_NO_COREML_CACHE` is set.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn coreml_cache_dir(model: &Path) -> Option<std::path::PathBuf> {
    if std::env::var_os("CONTOUR_NO_COREML_CACHE").is_some() {
        return None;
    }
    let size = std::fs::metadata(model).ok()?.len();
    let name = model.file_name()?.to_string_lossy().replace(|c: char| !(c.is_ascii_alphanumeric() || c == '-' || c == '_'), "_");
    let dir = model.parent()?.join("coreml-cache").join(format!("{name}-{size}"));
    std::fs::create_dir_all(&dir).ok()?;
    Some(dir)
}

#[allow(unused_variables, unused_mut)]
fn accelerated(path: &Path, device: Device, optimize: bool, notes: &mut Vec<String>) -> Option<(Session, &'static str)> {
    let mut eps: Vec<(&'static str, ort::ep::ExecutionProviderDispatch)> = Vec::new();
    #[cfg(feature = "cuda")]
    if matches!(device, Device::Auto | Device::Cuda) {
        eps.push((
            "CUDA",
            ort::ep::CUDA::default()
                .with_tf32(true) // Ampere and newer: TF32 tensor cores for fp32 convolutions
                // Heuristic algorithm choice without a maximal workspace: fast to start, and it keeps
                // cuDNN from reserving scratch memory that a 4 GB card does not have.
                .with_conv_algorithm_search(ort::ep::cuda::ConvAlgorithmSearch::Heuristic)
                .with_conv_max_workspace(false)
                .with_arena_extend_strategy(ort::ep::ArenaExtendStrategy::SameAsRequested) // don't over-reserve VRAM on 4 GB cards
                .build(),
        ));
    }
    #[cfg(target_os = "windows")]
    let dml_ok = if matches!(device, Device::Auto | Device::DirectMl) {
        match directml_ready() { Ok(()) => true, Err(why) => { if !notes.contains(&why) { notes.push(why); } false } }
    } else { false };
    #[cfg(target_os = "windows")]
    if dml_ok {
        // Ask for the high-performance GPU: on laptops the default adapter is often the integrated one.
        eps.push((
            "DirectML",
            ort::ep::DirectML::default()
                .with_performance_preference(ort::ep::directml::PerformancePreference::HighPerformance)
                .with_device_filter(ort::ep::directml::DeviceFilter::Gpu)
                .build(),
        ));
    }
    #[cfg(target_os = "macos")]
    if matches!(device, Device::Auto | Device::CoreMl) {
        let mut coreml = ort::ep::CoreML::default();
        // Core ML compiles a model every time it is loaded unless it has somewhere to keep the
        // result. Each model gets its own folder: the cache is keyed by graph structure, and several
        // of Contour's models share a structure and differ only in their weights.
        if let Some(dir) = coreml_cache_dir(path) {
            coreml = coreml.with_model_cache_dir(dir.display());
        }
        eps.push(("CoreML", coreml.build()));
    }
    let env = match env() {
        Ok(e) => e,
        Err(e) => {
            notes.push(short(e));
            return None;
        }
    };
    for (name, ep) in eps {
        let attempt = (|| -> Result<Session> {
            let b = Session::builder(env).map_err(|e| anyhow!(short(e)))?;
            let b = b.with_optimization_level(level(optimize)).map_err(|e| anyhow!(short(e)))?;
            let b = b.with_intra_threads(threads()).map_err(|e| anyhow!(short(e)))?;
            // DirectML requires sequential execution and no memory-pattern planning.
            let b = if name == "DirectML" { b.with_memory_pattern(false).map_err(|e| anyhow!(short(e)))? } else { b };
            let mut b = b.with_execution_providers([ep.error_on_failure()]).map_err(|e| anyhow!(short(e)))?;
            b.commit_from_file(path).map_err(|e| anyhow!(short(e)))
        })();
        match attempt {
            Ok(s) => return Some((s, name)),
            Err(e) => {
                eprintln!("{name} couldn't load {}: {e}", path.display()); // the detail goes to the log
                let why = format!("{name} couldn't start on this graphics card, so Contour used the CPU.");
                if !notes.contains(&why) { notes.push(why); }
            }
        }
    }
    None
}

/// Load a model, preferring the requested accelerator and falling back to multithreaded CPU.
/// Returns the session and a human-readable backend name.
///
/// `optimize = false` disables ONNX Runtime graph optimisation. The fp16-weight HT-Demucs exports
/// need this: constant-folding their weights balloons load-time memory from ~0.3 GB to over 3.5 GB.
pub fn load_session(path: &Path, device: Device, optimize: bool) -> Result<(Session, String)> {
    let mut notes = Vec::new();
    let result = load_noted(path, device, optimize, &mut notes);
    if let Ok(mut n) = NOTES.lock() {
        *n = notes;
    }
    result
}

/// `load_session`, collecting the accelerator notes into `notes` instead of the shared slot (so a
/// background load can't overwrite the notes of a foreground one).
fn load_noted(path: &Path, device: Device, optimize: bool, notes: &mut Vec<String>) -> Result<(Session, String)> {
    if device != Device::Cpu {
        if let Some((s, name)) = accelerated(path, device, optimize, notes) {
            return Ok((s, name.to_string()));
        }
    }
    Ok((cpu_session(path, optimize)?, format!("CPU ×{}", threads())))
}

/// True for errors where the GPU itself went away mid-job (Windows TDR reset, driver crash,
/// out of video memory). The job can be finished on the CPU instead.
pub fn is_device_lost(e: &anyhow::Error) -> bool {
    let s = format!("{e:#}").to_ascii_lowercase();
    ["887a0005", "887a0006", "887a0007", "device instance has been suspended", "device removed", "device_removed",
     "device hung", "out of memory", "e_outofmemory", "cudaerror", "cuda failure", "cudnn", "dmlexecutionprovider"]
        .iter()
        .any(|k| s.contains(k))
}

/// Load a Demucs-style model whose fp16 weights make graph optimisation memory-hungry.
///
/// The first time, the model is optimised once at the basic (device-independent) level and the
/// result is saved next to it as `<name>.opt.onnx`; that single pass folds the fp16→fp32 weight casts.
/// After that, the cached file loads with full optimisation and no memory spike. If anything about
/// the cache fails, the original model is loaded unoptimised, exactly as before.
pub fn load_heavy(path: &Path, device: Device) -> Result<(Session, String)> {
    let mut notes = Vec::new();
    let result = load_heavy_noted(path, device, &mut notes);
    if let Ok(mut n) = NOTES.lock() {
        *n = notes;
    }
    result
}

fn load_heavy_noted(path: &Path, device: Device, notes: &mut Vec<String>) -> Result<(Session, String)> {
    let cache = path.with_extension("opt.onnx");
    // A marker guards the one-time optimisation (it briefly needs ~3–4 GB of RAM): if the process
    // dies during it, the marker remains and it is never attempted again on this machine.
    let marker = path.with_extension("opt.onnx.building");
    let skip = marker.exists() || std::env::var_os("CONTOUR_NO_MODEL_CACHE").is_some();
    if !cache.exists() && !skip {
        let _ = std::fs::write(&marker, b"");
        let tmp = path.with_extension("opt.onnx.part");
        let built = (|| -> Result<()> {
            let b = Session::builder(env()?).map_err(|e| anyhow!("{e}"))?;
            let b = b.with_optimization_level(ort::session::builder::GraphOptimizationLevel::Level1).map_err(|e| anyhow!("{e}"))?;
            let b = b.with_intra_threads(threads()).map_err(|e| anyhow!("{e}"))?;
            let mut b = b.with_optimized_model_path(&tmp).map_err(|e| anyhow!("{e}"))?;
            drop(b.commit_from_file(path).map_err(|e| anyhow!("{e}"))?);
            std::fs::rename(&tmp, &cache)?;
            Ok(())
        })();
        if built.is_err() {
            let _ = std::fs::remove_file(&tmp);
        }
        let _ = std::fs::remove_file(&marker);
    }
    if cache.exists() {
        let mut cache_notes = Vec::new();
        if let Ok(s) = load_noted(&cache, device, true, &mut cache_notes) {
            notes.append(&mut cache_notes);
            return Ok(s);
        }
        let _ = std::fs::remove_file(&cache); // unreadable cache: rebuild next time
    }
    load_noted(path, device, false, notes)
}

// ───────────────────────── warm start ─────────────────────────
// Creating a GPU session takes seconds (the driver compiles the whole graph). Contour starts that
// work the moment a song is imported, on a background thread, so pressing Separate begins with
// the model already loaded. One model at most is kept warm.

/// A session loaded ahead of time: `(session, backend, accelerator notes)`.
pub type WarmSession = (Session, String, Vec<String>);

enum WarmState {
    Loading,
    Ready(Box<WarmSession>),
    Failed,
}

struct WarmSlot {
    key: (std::path::PathBuf, Device, bool),
    /// Distinguishes this load from an earlier one of the same model that was since replaced.
    ticket: u64,
    state: WarmState,
}

static WARM: std::sync::Mutex<Option<WarmSlot>> = std::sync::Mutex::new(None);
static WARM_READY: std::sync::Condvar = std::sync::Condvar::new();
static WARM_TICKET: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

fn warm_lock() -> std::sync::MutexGuard<'static, Option<WarmSlot>> {
    WARM.lock().unwrap_or_else(|p| p.into_inner())
}

/// Start loading a model in the background. `heavy` selects [`load_heavy`] (HT-Demucs).
/// Does nothing if that model is already warm or warming; replaces any other warm model.
pub fn prewarm(path: &Path, device: Device, heavy: bool) {
    prewarm_with(path, device, heavy, move |p, d, h, notes| if h { load_heavy_noted(p, d, notes) } else { load_noted(p, d, true, notes) });
}

fn prewarm_with(path: &Path, device: Device, heavy: bool, load: impl FnOnce(&Path, Device, bool, &mut Vec<String>) -> Result<(Session, String)> + Send + 'static) {
    let key = (path.to_path_buf(), device, heavy);
    let ticket = WARM_TICKET.fetch_add(1, std::sync::atomic::Ordering::Relaxed) + 1;
    {
        let mut slot = warm_lock();
        if slot.as_ref().is_some_and(|s| s.key == key && !matches!(s.state, WarmState::Failed)) {
            return;
        }
        *slot = Some(WarmSlot { key: key.clone(), ticket, state: WarmState::Loading });
        WARM_READY.notify_all(); // anyone waiting for the model that was just replaced
    }
    let spawned = std::thread::Builder::new().name("contour-warm".into()).spawn(move || {
        let mut notes = Vec::new();
        let loaded = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| load(&key.0, key.1, key.2, &mut notes)));
        let mut slot = warm_lock();
        // Only publish if this is still the load that was asked for (otherwise the session is dropped).
        if let Some(s) = slot.as_mut().filter(|s| s.ticket == ticket) {
            s.state = match loaded {
                Ok(Ok((session, backend))) => WarmState::Ready(Box::new((session, backend, notes))),
                _ => WarmState::Failed,
            };
        }
        WARM_READY.notify_all();
    });
    if spawned.is_err() {
        let mut slot = warm_lock();
        if slot.as_ref().is_some_and(|s| s.ticket == ticket) {
            *slot = None;
        }
        WARM_READY.notify_all();
    }
}

/// Take the warm session for this model, waiting for it if it is still loading. Any *other* warm
/// model is released (it would only hold memory the caller is about to need). `None` means the
/// caller should load the model itself.
pub fn take_warm(path: &Path, device: Device, heavy: bool) -> Option<WarmSession> {
    let mut slot = warm_lock();
    loop {
        match slot.as_ref() {
            None => return None,
            Some(s) if s.key.0 != path || s.key.1 != device || s.key.2 != heavy => {
                *slot = None;
                WARM_READY.notify_all();
                return None;
            }
            Some(s) if matches!(s.state, WarmState::Loading) => {
                slot = WARM_READY.wait(slot).unwrap_or_else(|p| p.into_inner());
            }
            Some(_) => {
                return match slot.take().map(|s| s.state) {
                    Some(WarmState::Ready(session)) => Some(*session),
                    _ => None,
                };
            }
        }
    }
}

/// Whether this exact model is warm or warming.
pub fn is_warm(path: &Path, device: Device, heavy: bool) -> bool {
    warm_lock().as_ref().is_some_and(|s| s.key.0 == path && s.key.1 == device && s.key.2 == heavy && !matches!(s.state, WarmState::Failed))
}

/// Release the warm model, if any (frees its RAM / VRAM).
pub fn clear_warm() {
    *warm_lock() = None;
    WARM_READY.notify_all();
}

/// Chunk batch size a backend starts a song with; it is then tuned from measured dispatch times
/// while the song runs (see `mdx::BatchTuner`).
///
/// DirectML starts at one chunk per dispatch: on Windows a single GPU dispatch that runs longer
/// than ~2 s triggers a driver reset (TDR, error 887A0005), and four MDX chunks at once can exceed
/// that on mid-range GPUs.
pub fn batch_for(backend: &str) -> usize {
    match backend {
        "CUDA" => 2,
        _ => 1,
    }
}

/// Largest batch the adaptive sizing may grow to on a backend (CPU stays at 1).
pub fn max_batch_for(backend: &str) -> usize {
    match backend {
        "CUDA" => 8,
        "DirectML" => 2, // gentler on laptop GPUs and shared video memory
        "CoreML" => 4,
        _ => 1,
    }
}
