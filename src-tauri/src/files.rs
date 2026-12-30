use std::{fs, io::{ErrorKind, Write}, path::{Component, Path, PathBuf}};
use tauri::State;
use crate::{error, workspace_root, Workspace};

pub(crate) fn linked(metadata: &fs::Metadata) -> bool {
    #[cfg(windows)] {
        use std::os::windows::fs::MetadataExt;
        metadata.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))] { metadata.file_type().is_symlink() }
}

fn valid_name(name: &str) -> Result<(), String> {
    let stem = name.split('.').next().unwrap_or("").to_ascii_uppercase();
    if name.is_empty() || name == "." || name == ".." || name.trim() != name || name.ends_with('.') || name.len() > 240
        || name.chars().any(|c| c.is_control() || "<>:\"/\\|?*".contains(c))
        || [".", "..", "CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$"].contains(&stem.as_str())
        || ((stem.starts_with("COM") || stem.starts_with("LPT")) && ["1", "2", "3", "4", "5", "6", "7", "8", "9", "¹", "²", "³"].contains(&&stem[3..])) {
        return Err("Use a valid Windows file or folder name, without path separators or reserved names.".into());
    }
    Ok(())
}

// Check each existing component, including junctions. Never mutate through links.
pub fn checked_path(root: &Path, path: &str) -> Result<PathBuf, String> {
    let mut target = root.to_path_buf();
    for part in Path::new(path).components() {
        match part {
            Component::Normal(name) => {
                let name = name.to_str().ok_or("Invalid path.")?;
                valid_name(name)?;
                target.push(name);
                if linked(&fs::symlink_metadata(&target).map_err(error)?) { return Err("Links and junctions are not supported for this operation.".into()); }
            }
            _ => return Err("The path must stay inside the project folder.".into()),
        }
    }
    let canonical = target.canonicalize().map_err(error)?;
    if !canonical.starts_with(root) { return Err("The path is outside the project folder.".into()); }
    Ok(target)
}

fn child(root: &Path, parent: &str, name: &str) -> Result<PathBuf, String> {
    valid_name(name)?;
    let parent = checked_path(root, parent)?;
    if !parent.is_dir() { return Err("The parent is not a folder.".into()); }
    Ok(parent.join(name))
}

fn relative(root: &Path, path: &Path) -> Result<String, String> {
    Ok(path.strip_prefix(root).map_err(error)?.to_string_lossy().replace('\\', "/"))
}

fn create(root: &Path, parent: &str, name: &str, directory: bool) -> Result<String, String> {
    let target = child(root, parent, name)?;
    if directory { fs::create_dir(&target).map_err(error)?; }
    else { fs::OpenOptions::new().write(true).create_new(true).open(&target).map_err(error)?; }
    relative(root, &target)
}

// MoveFileW fails if the destination exists, including a file created concurrently.
#[cfg(windows)]
fn rename_no_replace(source: &Path, target: &Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "kernel32")]
    extern "system" { fn MoveFileW(existing: *const u16, new: *const u16) -> i32; }
    let source: Vec<u16> = source.as_os_str().encode_wide().chain(Some(0)).collect();
    let target: Vec<u16> = target.as_os_str().encode_wide().chain(Some(0)).collect();
    if unsafe { MoveFileW(source.as_ptr(), target.as_ptr()) } == 0 { return Err(error(std::io::Error::last_os_error())); }
    Ok(())
}

#[cfg(not(windows))]
fn rename_no_replace(source: &Path, target: &Path) -> Result<(), String> {
    if fs::symlink_metadata(target).is_ok() { return Err("A file or folder with that name already exists.".into()); }
    fs::rename(source, target).map_err(error)
}

fn rename(root: &Path, path: &str, name: &str) -> Result<String, String> {
    let source = checked_path(root, path)?;
    if source == root { return Err("The project root cannot be renamed.".into()); }
    let parent = source.parent().ok_or("Invalid parent.")?;
    let target = child(root, &relative(root, parent)?, name)?;
    if source == target { return relative(root, &target); }
    rename_no_replace(&source, &target)?;
    relative(root, &target)
}

fn check_tree(path: &Path, depth: usize, remaining: &mut usize) -> Result<(), String> {
    if depth > 100 || *remaining == 0 { return Err("This folder is too large to delete here. Use Windows Explorer.".into()); }
    *remaining -= 1;
    let metadata = fs::symlink_metadata(path).map_err(error)?;
    if linked(&metadata) { return Err("Remove links or junctions with Windows Explorer before deleting this folder.".into()); }
    if metadata.is_dir() {
        for entry in fs::read_dir(path).map_err(error)? { check_tree(&entry.map_err(error)?.path(), depth + 1, remaining)?; }
    }
    Ok(())
}

/// Moves an entry to the Recycle Bin and returns its new location there.
///
/// ITransferSource::RecycleItem fails when an item cannot be recycled, for example on a network drive or
/// when it is too large. IFileOperation and SHFileOperation would delete such items permanently instead.
#[cfg(windows)]
fn recycle(path: &Path) -> Result<PathBuf, String> {
    use std::os::windows::ffi::{OsStrExt, OsStringExt};
    use windows::{core::PCWSTR, Win32::{System::Com::*, UI::Shell::*}};

    // The shell does not accept verbatim paths. Entry names were already checked by valid_name.
    let path: Vec<u16> = dunce::simplified(path).as_os_str().encode_wide().chain(Some(0)).collect();
    // A separate thread gives the shell its own COM apartment, whatever the calling thread uses.
    std::thread::spawn(move || unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE).ok()?;
        let result = (|| {
            let bin: IShellItem = SHGetKnownFolderItem(&FOLDERID_RecycleBinFolder, KF_FLAG_DEFAULT, None)?;
            let item: IShellItem = SHCreateItemFromParsingName(PCWSTR(path.as_ptr()), None)?;
            let source: ITransferSource = item.GetParent()?.BindToHandler(None, &BHID_Transfer)?;
            let recycled = source.RecycleItem(&item, &bin, TSF_NORMAL.0 as u32)?;
            let name = recycled.GetDisplayName(SIGDN_FILESYSPATH)?;
            let location = PathBuf::from(std::ffi::OsString::from_wide(name.as_wide()));
            CoTaskMemFree(Some(name.0.cast()));
            Ok(location)
        })();
        CoUninitialize();
        result
    }).join().map_err(|_| "The Recycle Bin request failed.".to_string())?.map_err(|failure: windows::core::Error| {
        format!("Could not move this to the Recycle Bin, so it was not deleted. Use Windows Explorer to delete it. ({failure})")
    })
}

fn delete(root: &Path, path: &str) -> Result<(), String> {
    let target = checked_path(root, path)?;
    if target == root { return Err("The project root cannot be deleted.".into()); }
    check_tree(&target, 0, &mut 100_000)?;
    #[cfg(windows)] {
        recycle(&target)?;
        if fs::symlink_metadata(&target).is_ok() { return Err("Windows did not move this to the Recycle Bin.".into()); }
        Ok(())
    }
    // Leve ships for Windows only. Other systems just run the tests.
    #[cfg(not(windows))]
    if target.is_dir() { fs::remove_dir_all(target).map_err(error) }
    else { fs::remove_file(target).map_err(error) }
}

pub(crate) fn current_root(state: &Workspace, expected_root: &str) -> Result<PathBuf, String> {
    let root = workspace_root(state)?;
    if dunce::simplified(&root).to_string_lossy() != expected_root { return Err("The project changed. Try the operation again.".into()); }
    Ok(root)
}

#[tauri::command]
pub async fn create_entry(parent: String, name: String, directory: bool, expected_root: String, state: State<'_, Workspace>) -> Result<String, String> {
    // Serialize workspace changes and mutations; an old request cannot touch a new project.
    let _operation = state.operations.lock().map_err(error)?;
    create(&current_root(&state, &expected_root)?, &parent, &name, directory)
}

#[derive(serde::Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub(crate) enum SaveAsResult {
    Saved,
    Exists { expected: String },
}

fn save_as(root: &Path, path: &str, content: &str, expected: Option<&str>) -> Result<SaveAsResult, String> {
    if content.len() as u64 > crate::MAX_FILE_SIZE || content.contains('\0') {
        return Err("Save As supports text files up to 4 MB.".into());
    }
    for part in path.split('/') { valid_name(part)?; }
    let (parent, name) = path.rsplit_once('/').unwrap_or(("", path));
    let target = child(root, parent, name)?;
    if let Some(expected) = expected {
        crate::save_checked(&checked_path(root, path)?, content, expected)?;
        return Ok(SaveAsResult::Saved);
    }
    let mut temporary = tempfile::NamedTempFile::new_in(target.parent().ok_or("Invalid folder.")?).map_err(error)?;
    temporary.write_all(content.as_bytes()).map_err(error)?;
    temporary.as_file().sync_all().map_err(error)?;
    match temporary.persist_noclobber(&target) {
        Ok(_) => Ok(SaveAsResult::Saved),
        Err(failure) if failure.error.kind() == ErrorKind::AlreadyExists => {
            Ok(SaveAsResult::Exists { expected: crate::text_file(&checked_path(root, path)?)? })
        }
        Err(failure) => Err(error(failure)),
    }
}

#[tauri::command]
pub(crate) async fn save_file_as(path: String, content: String, expected: Option<String>, expected_root: String, state: State<'_, Workspace>) -> Result<SaveAsResult, String> {
    let _operation = state.operations.lock().map_err(error)?;
    save_as(&current_root(&state, &expected_root)?, &path, &content, expected.as_deref())
}

#[tauri::command]
pub async fn rename_entry(path: String, name: String, expected_root: String, state: State<'_, Workspace>) -> Result<String, String> {
    let _operation = state.operations.lock().map_err(error)?;
    rename(&current_root(&state, &expected_root)?, &path, &name)
}

#[tauri::command]
pub async fn delete_entry(path: String, expected_root: String, state: State<'_, Workspace>) -> Result<(), String> {
    let _operation = state.operations.lock().map_err(error)?;
    delete(&current_root(&state, &expected_root)?, &path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn save_as_creates_a_copy_and_checks_for_conflicts_before_overwriting() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        create(&root, "", "src", true).unwrap();
        fs::write(root.join("src/original.txt"), "original").unwrap();
        let path = "src/cópia.md";
        assert!(matches!(save_as(&root, path, "edited", None).unwrap(), SaveAsResult::Saved));
        assert_eq!(fs::read_to_string(root.join("src/original.txt")).unwrap(), "original");
        let SaveAsResult::Exists { expected } = save_as(&root, path, "replacement", None).unwrap() else { panic!("expected a collision"); };
        assert_eq!(expected, "edited");
        fs::write(root.join(path), "external edit").unwrap();
        assert!(save_as(&root, path, "replacement", Some(&expected)).is_err());
        assert_eq!(fs::read_to_string(root.join(path)).unwrap(), "external edit");
        assert!(matches!(save_as(&root, path, "replacement", Some("external edit")).unwrap(), SaveAsResult::Saved));
        assert_eq!(fs::read_to_string(root.join(path)).unwrap(), "replacement");
        assert!(save_as(&root, "../escape.txt", "edited", None).is_err());
    }

    #[test]
    fn creates_renames_and_deletes_nested_entries_without_overwriting() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        create(&root, "", "ação", true).unwrap();
        create(&root, "ação", "main.py", false).unwrap();
        fs::write(root.join("ação/main.py"), "important").unwrap();
        assert!(create(&root, "ação", "main.py", false).is_err());
        create(&root, "ação", "other.py", false).unwrap();
        assert!(rename(&root, "ação/main.py", "other.py").is_err());
        assert_eq!(fs::read_to_string(root.join("ação/main.py")).unwrap(), "important");
        assert_eq!(rename(&root, "ação", "renamed").unwrap(), "renamed");
        assert_eq!(fs::read_to_string(root.join("renamed/main.py")).unwrap(), "important");
        delete(&root, "renamed").unwrap();
        assert!(!root.join("renamed").exists());
    }

    #[test]
    fn rejects_root_mutation_traversal_and_reserved_names() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        for name in ["", ".", "..", "../escape", "C:\\escape", "NUL.txt", "COM1", "bad.", "a:b", " a"] {
            assert!(create(&root, "", name, false).is_err(), "{name}");
        }
        assert!(delete(&root, "").is_err());
        assert!(rename(&root, "", "new").is_err());
        assert!(create(&root, "../", "escape", true).is_err());
    }

    #[cfg(windows)]
    #[test]
    fn deleted_entries_can_be_recovered_from_the_recycle_bin() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        create(&root, "", "pasta ação", true).unwrap();
        create(&root, "pasta ação", "dentro.txt", false).unwrap();
        fs::write(root.join("pasta ação/dentro.txt"), "folder content").unwrap();
        fs::write(root.join("arquivo.txt"), "file content").unwrap();
        // Verbatim paths, as the app uses.
        assert!(root.to_string_lossy().starts_with(r"\\?\"));

        let file = recycle(&checked_path(&root, "arquivo.txt").unwrap()).unwrap();
        assert!(!root.join("arquivo.txt").exists());
        assert!(file.to_string_lossy().to_ascii_lowercase().contains("$recycle.bin"), "{file:?}");
        assert_eq!(fs::read_to_string(&file).unwrap(), "file content");
        let folder = recycle(&checked_path(&root, "pasta ação").unwrap()).unwrap();
        assert!(!root.join("pasta ação").exists());
        assert_eq!(fs::read_to_string(folder.join("dentro.txt")).unwrap(), "folder content");
        fs::remove_file(file).unwrap();
        fs::remove_dir_all(folder).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn a_failed_recycle_keeps_the_entry() {
        use std::os::windows::fs::OpenOptionsExt;
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        fs::write(root.join("open.txt"), "in use").unwrap();
        // Another program holds the file without sharing it.
        let lock = fs::OpenOptions::new().read(true).share_mode(0).open(root.join("open.txt")).unwrap();
        assert!(delete(&root, "open.txt").unwrap_err().contains("was not deleted"));
        drop(lock);
        assert_eq!(fs::read_to_string(root.join("open.txt")).unwrap(), "in use");
    }

    #[cfg(windows)]
    #[test]
    fn rejects_junctions_without_touching_their_targets() {
        use std::os::windows::process::CommandExt;
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("root");
        let outside = temp.path().join("outside");
        fs::create_dir(&root).unwrap(); fs::create_dir(&outside).unwrap();
        fs::write(outside.join("keep.txt"), "keep").unwrap();
        let status = std::process::Command::new("cmd").args(["/D", "/C", "mklink", "/J"])
            .arg(root.join("link")).arg(&outside).creation_flags(0x08000000).output().unwrap();
        assert!(status.status.success(), "{:?}", status);
        let root = root.canonicalize().unwrap();
        assert!(create(&root, "link", "bad.txt", false).is_err());
        assert!(delete(&root, "link").is_err());
        assert!(rename(&root, "link/keep.txt", "gone.txt").is_err());
        fs::create_dir(root.join("parent")).unwrap();
        fs::rename(root.join("link"), root.join("parent/link")).unwrap();
        assert!(delete(&root, "parent").is_err());
        assert_eq!(fs::read_to_string(outside.join("keep.txt")).unwrap(), "keep");
        fs::remove_dir(root.join("parent/link")).unwrap();
    }
}
