use serde::{Deserialize, Serialize};
use std::{fs, io::{Read, Write}, path::{Path, PathBuf}, sync::Mutex};
use tauri::{Manager, State};

const MAX_BYTES: u64 = 32 * 1024 * 1024;

const MAX_WINDOWS: usize = 32;

/// The recovery snapshot owned by this process, claimed on first use.
#[derive(Default)]
pub struct SessionStore(Mutex<Option<Slot>>);

/// Each running window owns one snapshot. The system releases the lock when the process ends, even after a crash.
struct Slot {
    path: PathBuf,
    _lock: fs::File,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
enum LineEnding { Lf, Crlf, Cr }

#[derive(Serialize, Deserialize)]
pub struct RecoveryFile {
    path: String,
    name: String,
    content: String,
    saved: String,
    #[serde(rename = "lineEnding", default, skip_serializing_if = "Option::is_none")]
    line_ending: Option<LineEnding>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    image: bool,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    version: u8,
    root: Option<String>,
    files: Vec<RecoveryFile>,
    active_file: String,
    layout: serde_json::Value,
}

fn validate(session: &Session) -> Result<(), String> {
    if session.version != 1 { return Err("Unsupported recovery format.".into()); }
    if session.files.len() > 100 { return Err("Recovery supports up to 100 open files.".into()); }
    if session.files.iter().any(|file| file.path.is_empty() || file.content.len() > 4 * 1024 * 1024 || file.saved.len() > 4 * 1024 * 1024) {
        return Err("A recovery file exceeds the 4 MB limit.".into());
    }
    if session.files.iter().any(|file| file.image && (!file.content.is_empty() || !file.saved.is_empty())) {
        return Err("Image previews cannot contain recovery text.".into());
    }
    Ok(())
}

fn read(path: &Path) -> Result<Session, String> {
    let mut data = Vec::new();
    fs::File::open(path).map_err(|e| e.to_string())?.take(MAX_BYTES + 1).read_to_end(&mut data).map_err(|e| e.to_string())?;
    if data.len() as u64 > MAX_BYTES { return Err("Recovery data exceeds 32 MB.".into()); }
    let session: Session = serde_json::from_slice(&data).map_err(|e| e.to_string())?;
    validate(&session)?;
    Ok(session)
}

fn atomic_write(path: &Path, data: &[u8]) -> Result<(), String> {
    let directory = path.parent().ok_or("Invalid recovery directory.")?;
    fs::create_dir_all(directory).map_err(|e| e.to_string())?;
    let mut temporary = tempfile::NamedTempFile::new_in(directory).map_err(|e| e.to_string())?;
    temporary.write_all(data).map_err(|e| e.to_string())?;
    temporary.as_file().sync_all().map_err(|e| e.to_string())?;
    temporary.persist(path).map_err(|e| e.to_string())?;
    Ok(())
}

fn load(path: &Path) -> Result<Option<Session>, String> {
    let backup = path.with_extension("previous.json");
    if !path.exists() && !backup.exists() { return Ok(None); }
    read(path).or_else(|_| read(&backup)).map(Some)
        .map_err(|_| "Could not read recovery data. Existing recovery files have been preserved.".into())
}

fn save(path: &Path, session: &Session) -> Result<(), String> {
    validate(session)?;
    let data = serde_json::to_vec(session).map_err(|e| e.to_string())?;
    if data.len() as u64 > MAX_BYTES { return Err("Recovery data exceeds 32 MB. Save or close some files.".into()); }
    // Only replace the previous copy with a valid, fully decoded snapshot.
    if let Ok(previous) = read(path) {
        atomic_write(&path.with_extension("previous.json"), &serde_json::to_vec(&previous).map_err(|e| e.to_string())?)?;
    }
    atomic_write(path, &data)
}

fn slot_path(directory: &Path, number: usize) -> PathBuf {
    directory.join(if number == 1 { "session.json".into() } else { format!("session-{number}.json") })
}

fn lock_file(path: &Path) -> Result<fs::File, String> {
    fs::OpenOptions::new().read(true).write(true).create(true).truncate(false).open(path).map_err(|e| e.to_string())
}

/// Returns None while another window owns the snapshot.
fn try_slot(directory: &Path, number: usize) -> Result<Option<Slot>, String> {
    let path = slot_path(directory, number);
    let lock = lock_file(&path.with_extension("lock"))?;
    match lock.try_lock() {
        Ok(()) => Ok(Some(Slot { path, _lock: lock })),
        Err(fs::TryLockError::WouldBlock) => Ok(None),
        Err(fs::TryLockError::Error(e)) => Err(e.to_string()),
    }
}

// An unreadable snapshot may hold edits too, so it is never skipped silently.
fn has_unsaved(path: &Path) -> bool {
    match load(path) {
        Ok(Some(session)) => session.files.iter().any(|file| file.content != file.saved),
        Ok(None) => false,
        Err(_) => true,
    }
}

fn exists(path: &Path) -> bool { path.exists() || path.with_extension("previous.json").exists() }

/// Unowned snapshots, other than the main one, with edits that no window has restored.
fn waiting(directory: &Path) -> Result<Vec<Slot>, String> {
    let mut slots = Vec::new();
    for number in 2..=MAX_WINDOWS {
        if !exists(&slot_path(directory, number)) { continue; }
        if let Some(slot) = try_slot(directory, number)? {
            if has_unsaved(&slot.path) { slots.push(slot); }
        }
    }
    Ok(slots)
}

/// Keeps windows that start together from probing the same locks.
fn claiming(directory: &Path) -> Result<fs::File, String> {
    fs::create_dir_all(directory).map_err(|e| e.to_string())?;
    let lock = lock_file(&directory.join("claim.lock"))?;
    lock.lock().map_err(|e| e.to_string())?;
    Ok(lock)
}

fn claim(directory: &Path) -> Result<Slot, String> {
    let _claiming = claiming(directory)?;
    // The first window resumes the main session. Others pick up unsaved edits left by a closed window.
    if let Some(slot) = try_slot(directory, 1)? { return Ok(slot); }
    if let Some(slot) = waiting(directory)?.into_iter().next() { return Ok(slot); }
    for number in 2..=MAX_WINDOWS {
        if let Some(slot) = try_slot(directory, number)? { return Ok(slot); }
    }
    Err(format!("Recovery supports up to {MAX_WINDOWS} windows."))
}

fn owned(store: &mut Option<Slot>, directory: &Path) -> Result<PathBuf, String> {
    if store.is_none() { *store = Some(claim(directory)?); }
    Ok(store.as_ref().expect("a slot was claimed").path.clone())
}

fn location(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path().app_local_data_dir().map(|directory| directory.join("recovery")).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn session_load(app: tauri::AppHandle, state: State<'_, SessionStore>) -> Result<Option<Session>, String> {
    let mut store = state.0.lock().map_err(|e| e.to_string())?;
    load(&owned(&mut store, &location(&app)?)?)
}

/// Whether a closed window left unsaved edits that another window would restore.
#[tauri::command]
pub async fn session_waiting(app: tauri::AppHandle, state: State<'_, SessionStore>) -> Result<bool, String> {
    let _store = state.0.lock().map_err(|e| e.to_string())?;
    let directory = location(&app)?;
    let _claiming = claiming(&directory)?;
    Ok(!waiting(&directory)?.is_empty())
}

#[tauri::command]
pub async fn session_save(app: tauri::AppHandle, session: Session, state: State<'_, SessionStore>) -> Result<(), String> {
    let mut store = state.0.lock().map_err(|e| e.to_string())?;
    save(&owned(&mut store, &location(&app)?)?, &session)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn snapshot(content: &str) -> Session {
        Session { version: 1, root: Some("C:\\project".into()), files: vec![RecoveryFile { path: "main.py".into(), name: "main.py".into(), content: content.into(), saved: "on disk".into(), line_ending: None, image: false }], active_file: "main.py".into(), layout: serde_json::json!({}) }
    }

    #[test]
    fn preserves_unsaved_content_and_original_disk_baseline() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("recovery/session.json");
        let mut session = snapshot("unsaved ação");
        session.files[0].line_ending = Some(LineEnding::Crlf);
        save(&path, &session).unwrap();
        let restored = load(&path).unwrap().unwrap();
        assert_eq!(restored.files[0].content, "unsaved ação");
        assert_eq!(restored.files[0].saved, "on disk");
        assert!(matches!(restored.files[0].line_ending, Some(LineEnding::Crlf)));
    }

    #[test]
    fn falls_back_to_previous_valid_snapshot_when_current_is_corrupt() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("session.json");
        save(&path, &snapshot("first draft")).unwrap();
        save(&path, &snapshot("second draft")).unwrap();
        fs::write(&path, "broken JSON").unwrap();
        assert_eq!(load(&path).unwrap().unwrap().files[0].content, "first draft");
        let mut invalid = snapshot("invalid"); invalid.version = 99;
        assert!(save(&path, &invalid).is_err());
        assert_eq!(load(&path).unwrap().unwrap().files[0].content, "first draft");
    }

    #[test]
    fn windows_keep_separate_snapshots_and_restore_unsaved_edits_later() {
        let directory = tempfile::tempdir().unwrap();
        let directory = directory.path().join("recovery");
        let content = |slot: &Slot| load(&slot.path).unwrap().unwrap().files[0].content.clone();
        let first = claim(&directory).unwrap();
        save(&first.path, &snapshot("first window")).unwrap();
        let second = claim(&directory).unwrap();
        assert!(load(&second.path).unwrap().is_none());
        let third = claim(&directory).unwrap();
        save(&second.path, &snapshot("on disk")).unwrap();
        save(&third.path, &snapshot("third window")).unwrap();
        save(&third.path, &snapshot("third window again")).unwrap();
        assert_eq!(first.path, directory.join("session.json"));
        assert_eq!(content(&first), "first window");
        // Open windows are not reported as waiting.
        assert!(waiting(&directory).unwrap().is_empty());
        drop((first, second, third));

        let first = claim(&directory).unwrap();
        assert_eq!(content(&first), "first window");
        assert_eq!(waiting(&directory).unwrap().len(), 1);
        // The snapshot with unsaved edits comes before the clean one.
        let next = claim(&directory).unwrap();
        assert_eq!(content(&next), "third window again");
        assert!(waiting(&directory).unwrap().is_empty());
    }

    // The test runs its own executable as the second window, because only another process proves the lock works.
    #[test]
    fn a_window_that_ends_abruptly_releases_its_snapshot() {
        const DIRECTORY: &str = "LEVE_TEST_RECOVERY";
        if let Some(directory) = std::env::var_os(DIRECTORY) {
            let slot = claim(Path::new(&directory)).unwrap();
            save(&slot.path, &snapshot("other process")).unwrap();
            fs::write(Path::new(&directory).join("ready"), "").unwrap();
            loop { std::thread::sleep(std::time::Duration::from_secs(1)); }
        }
        let directory = tempfile::tempdir().unwrap();
        let mut other = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "session::tests::a_window_that_ends_abruptly_releases_its_snapshot"])
            .env(DIRECTORY, directory.path()).stdout(std::process::Stdio::null()).spawn().unwrap();
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(20);
        while !directory.path().join("ready").exists() && std::time::Instant::now() < deadline {
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        let while_running = claim(directory.path()).map(|slot| slot.path.clone());
        other.kill().unwrap();
        other.wait().unwrap();
        assert_eq!(while_running.unwrap(), directory.path().join("session-2.json"));
        let after = claim(directory.path()).unwrap();
        assert_eq!(after.path, directory.path().join("session.json"));
        assert_eq!(load(&after.path).unwrap().unwrap().files[0].content, "other process");
    }
}
