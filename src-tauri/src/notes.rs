//! Notes on disk: plain .md files under one root folder.
use serde::Serialize;
use std::{fs, io::Write, path::{Component, Path, PathBuf}, time::UNIX_EPOCH};

type Res<T> = Result<T, String>;
const MAX: u64 = 4 * 1024 * 1024;

#[derive(Serialize)]
pub struct Note { path: String, text: String, mtime: u64 }
#[derive(Serialize)]
pub struct Listing { notes: Vec<Note>, folders: Vec<String> }

fn err(e: std::io::Error) -> String { e.to_string() }

/// Resolve a relative note path, refusing anything that could leave the root.
pub fn safe(root: &Path, rel: &str) -> Res<PathBuf> {
    let p = Path::new(rel);
    let ok = !rel.is_empty() && !rel.contains([':', '\\', '\0']) && p.components().all(|c| matches!(c, Component::Normal(_)));
    if ok { Ok(root.join(p)) } else { Err(format!("bad path: {rel}")) }
}
fn is_md(p: &Path) -> bool {
    p.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("md") || e.eq_ignore_ascii_case("markdown"))
}
pub fn note_path(root: &Path, rel: &str) -> Res<PathBuf> {
    let p = safe(root, rel)?;
    if is_md(&p) { Ok(p) } else { Err("not a note".into()) }
}
fn mtime(p: &Path) -> Res<u64> {
    Ok(fs::metadata(p).and_then(|m| m.modified()).map_err(err)?.duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0))
}
/// Write to a temporary file first, so a crash never leaves half a note.
fn atomic(p: &Path, bytes: &[u8]) -> Res<()> {
    if let Some(d) = p.parent() { fs::create_dir_all(d).map_err(err)?; }
    let mut name = p.file_name().ok_or("bad path")?.to_os_string();
    name.push(".tmp");
    let tmp = p.with_file_name(name);
    let mut f = fs::File::create(&tmp).map_err(err)?;
    f.write_all(bytes).and_then(|_| f.sync_all()).map_err(err)?;
    drop(f);
    fs::rename(&tmp, p).map_err(|e| { let _ = fs::remove_file(&tmp); err(e) })
}

fn walk(root: &Path, rel: &str, depth: u8, out: &mut Listing) -> Res<()> {
    for e in fs::read_dir(root.join(rel)).map_err(err)?.flatten() {
        let Ok(name) = e.file_name().into_string() else { continue };
        let Ok(kind) = e.file_type() else { continue };
        let path = if rel.is_empty() { name.clone() } else { format!("{rel}/{name}") };
        if kind.is_dir() {
            let trash = path == ".trash";
            if depth == 0 || (name.starts_with('.') && !trash) || name == "node_modules" || path == "attachments" { continue }
            if !trash && !rel.starts_with(".trash") { out.folders.push(path.clone()); }
            let _ = walk(root, &path, depth - 1, out);
        } else if kind.is_file() && is_md(Path::new(&name)) {
            let full = e.path();
            if e.metadata().map(|m| m.len() > MAX).unwrap_or(true) { continue }
            // Files that are not UTF-8 are skipped, so they are never rewritten wrongly.
            if let (Ok(text), Ok(mtime)) = (fs::read_to_string(&full), mtime(&full)) { out.notes.push(Note { path, text, mtime }) }
        }
    }
    Ok(())
}
pub fn list(root: &Path) -> Res<Listing> {
    fs::create_dir_all(root).map_err(err)?;
    let mut out = Listing { notes: vec![], folders: vec![] };
    walk(root, "", 6, &mut out)?;
    Ok(out)
}
pub fn read(root: &Path, rel: &str) -> Res<String> { fs::read_to_string(note_path(root, rel)?).map_err(err) }
pub fn write(root: &Path, rel: &str, text: &str, expected: Option<u64>) -> Res<u64> {
    let p = note_path(root, rel)?;
    if let Some(x) = expected { if p.exists() && mtime(&p)? != x { return Err("conflict".into()) } }
    atomic(&p, text.as_bytes())?;
    mtime(&p)
}
pub fn move_note(root: &Path, from: &str, to: &str) -> Res<()> {
    let (a, b) = (note_path(root, from)?, note_path(root, to)?);
    // Changing only upper/lower case hits the same file on Windows, which is fine.
    if b.exists() && from.to_lowercase() != to.to_lowercase() { return Err("a note with that name already exists".into()) }
    if let Some(d) = b.parent() { fs::create_dir_all(d).map_err(err)?; }
    fs::rename(a, b).map_err(err)
}
/// Permanent deletion is only possible from the trash.
pub fn remove(root: &Path, rel: &str) -> Res<()> {
    if !rel.starts_with(".trash/") { return Err("only notes in the trash can be deleted".into()) }
    fs::remove_file(note_path(root, rel)?).map_err(err)
}
pub fn add_folder(root: &Path, rel: &str) -> Res<()> { fs::create_dir_all(safe(root, rel)?).map_err(err) }
pub fn remove_folder(root: &Path, rel: &str) -> Res<()> { fs::remove_dir(safe(root, rel)?).map_err(err) }
pub fn rename_folder(root: &Path, from: &str, to: &str) -> Res<()> {
    let (a, b) = (safe(root, from)?, safe(root, to)?);
    if b.exists() && from.to_lowercase() != to.to_lowercase() { return Err("a folder with that name already exists".into()) }
    fs::rename(a, b).map_err(err)
}
pub fn read_meta(root: &Path) -> String { fs::read_to_string(root.join(".tipan.json")).unwrap_or_default() }
pub fn write_meta(root: &Path, text: &str) -> Res<()> { atomic(&root.join(".tipan.json"), text.as_bytes()) }

fn image_path(root: &Path, rel: &str) -> Res<PathBuf> {
    let p = safe(root, rel)?;
    let ok = p.extension().and_then(|e| e.to_str()).is_some_and(|e| ["png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "bmp"].contains(&e.to_lowercase().as_str()));
    if rel.starts_with("attachments/") && ok { Ok(p) } else { Err("not an image".into()) }
}
pub fn save_image(root: &Path, name: &str, bytes: &[u8]) -> Res<()> { atomic(&image_path(root, &format!("attachments/{name}"))?, bytes) }
pub fn read_image(root: &Path, rel: &str) -> Res<Vec<u8>> { fs::read(image_path(root, rel)?).map_err(err) }

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn lifecycle() {
        let d = tempfile::tempdir().unwrap(); let r = d.path();
        let t = write(r, "Work/टिपण.md", "# टिपण\n", None).unwrap();
        assert_eq!(write(r, "Work/टिपण.md", "x", Some(t + 5)).unwrap_err(), "conflict");
        assert_eq!(read(r, "Work/टिपण.md").unwrap(), "# टिपण\n");
        write(r, "b.md", "b", None).unwrap();
        assert!(move_note(r, "b.md", "Work/टिपण.md").is_err());
        move_note(r, "b.md", "B.md").unwrap();
        assert!(remove(r, "B.md").is_err());
        move_note(r, "B.md", ".trash/B.md").unwrap();
        let l = list(r).unwrap();
        assert_eq!((l.notes.len(), l.folders), (2, vec!["Work".to_string()]));
        remove(r, ".trash/B.md").unwrap();
        assert!(remove_folder(r, "Work").is_err());
        rename_folder(r, "Work", "Office").unwrap();
        assert_eq!(read(r, "Office/टिपण.md").unwrap(), "# टिपण\n");
        add_folder(r, "Work").unwrap();
        assert!(rename_folder(r, "Office", "Work").is_err());
        assert!(rename_folder(r, "Office", "../Work").is_err());
        save_image(r, "a.png", &[1, 2]).unwrap();
        assert_eq!(read_image(r, "attachments/a.png").unwrap(), vec![1, 2]);
        assert!(save_image(r, "a.exe", &[1]).is_err());
    }
    #[test]
    fn cannot_escape_root() {
        for p in ["../x.md", "/etc/x.md", "a/../../x.md", "C:/x.md", "..\\x.md", "C:x.md", "a.md:stream.md", ""] { assert!(note_path(Path::new("root"), p).is_err(), "{p}") }
    }
}
