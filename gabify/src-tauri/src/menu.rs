//! Linux: Bibus e' un file solo, quindi si aggiunge da se' al menu delle app.
//! Senza questa voce Wayland non sa che icona dare alla finestra e mostra la sua.
use std::path::{Path, PathBuf};

pub const ID: &str = "com.gabibbus.bibus";

fn data_dir() -> Option<PathBuf> {
    let set = std::env::var_os("XDG_DATA_HOME").map(PathBuf::from).filter(|p| p.is_absolute());
    set.or_else(|| Some(PathBuf::from(std::env::var_os("HOME").filter(|h| !h.is_empty())?).join(".local/share")))
}

/// Valore di un .desktop: la barra inversa va raddoppiata.
fn value(p: &Path) -> Option<String> {
    let s = p.to_str().filter(|s| !s.contains(['\n', '\r', '\t']))?;
    Some(s.replace('\\', "\\\\"))
}

/// Percorso del programma come lo vuole la riga Exec (prima le virgolette, poi il valore).
fn exec(p: &Path) -> Option<String> {
    let s = p.to_str().filter(|s| !s.contains(['\n', '\r', '\t']))?;
    let mut q = String::from("\"");
    for c in s.chars() {
        if matches!(c, '"' | '`' | '$' | '\\') { q.push('\\'); }
        if c == '%' { q.push('%'); }
        q.push(c);
    }
    q.push('"');
    Some(q.replace('\\', "\\\\"))
}

fn fresh(exec: &str, tryexec: &str, icon: &str) -> String {
    format!("[Desktop Entry]\nType=Application\nName=Bibus\nGenericName=Music Player\nGenericName[it]=Lettore musicale\nComment=YouTube Music and local files\nComment[it]=YouTube Music e file locali\nExec={exec}\nTryExec={tryexec}\nIcon={icon}\nTerminal=false\nCategories=AudioVideo;Audio;Player;\nKeywords=music;musica;player;\nStartupWMClass={ID}\n")
}

/// Aggiorna solo le righe nostre: il resto puo' averlo cambiato l'utente dal menu.
fn patch(old: &str, keys: &[(&str, &str)]) -> String {
    let mut main = false;
    let mut out = String::new();
    for line in old.lines() {
        if line.starts_with('[') { main = line.trim() == "[Desktop Entry]"; }
        let hit = keys.iter().find(|(k, _)| main && line.split('=').next().map(str::trim) == Some(*k) && line.contains('='));
        match hit {
            Some((k, v)) => { out.push_str(k); out.push('='); out.push_str(v); }
            None => out.push_str(line),
        }
        out.push('\n');
    }
    out
}

fn write(path: &Path, data: &[u8]) -> std::io::Result<()> {
    if std::fs::read(path).is_ok_and(|old| old == data) { return Ok(()); }
    let dir = path.parent().unwrap();
    std::fs::create_dir_all(dir)?;
    let tmp = dir.join(format!(".bibus-{}", std::process::id()));
    std::fs::write(&tmp, data)?;
    std::fs::rename(&tmp, path)
}

/// `icon`: nome e disegno; `keep` lascia quello gia' scelto.
fn install(data: &Path, exe: &Path, icon: (&str, &[u8]), keep: bool) -> Option<()> {
    let file = data.join("applications").join(format!("{ID}.desktop"));
    let old = std::fs::read_to_string(&file).ok();
    let image = data.join("icons/bibus").join(format!("{}.png", icon.0));
    let (run, tried, picture) = (exec(exe)?, value(exe)?, value(&image)?);
    let text = match &old {
        Some(o) => {
            let mut keys = vec![("Exec", run.as_str()), ("TryExec", tried.as_str())];
            if !keep { keys.push(("Icon", picture.as_str())); }
            patch(o, &keys)
        }
        None => fresh(&run, &tried, &picture),
    };
    if !(keep && old.is_some()) { write(&image, icon.1).ok()?; }
    write(&file, text.as_bytes()).ok()
}

/// Il programma sta dove l'ha messo l'utente; se l'ha installato un pacchetto, la voce la porta lui.
fn ours() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    (!cfg!(debug_assertions) && !exe.starts_with("/usr") && !exe.to_string_lossy().ends_with(" (deleted)")).then_some(exe)
}

/// Da chiamare prima di aprire la finestra. Se qualcosa non riesce Bibus parte lo stesso.
pub fn start(icon: (&str, &[u8])) {
    // il nome con cui la finestra si presenta al sistema: deve essere quello del file .desktop
    glib::set_prgname(Some(ID));
    glib::set_application_name("Bibus");
    if let (Some(d), Some(e)) = (data_dir(), ours()) { let _ = install(&d, &e, icon, true); }
}

pub fn icon(icon: (&str, &[u8])) {
    if let (Some(d), Some(e)) = (data_dir(), ours()) { let _ = install(&d, &e, icon, false); }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn voce_nel_menu() {
        let d = std::env::temp_dir().join(format!("bibus-menu-{}", std::process::id()));
        let file = d.join("applications").join(format!("{ID}.desktop"));
        let read = || std::fs::read_to_string(&file).unwrap();
        install(&d, Path::new("/home/io/La mia musica/Bibus-linux"), ("scura", b"uno"), true).unwrap();
        assert!(read().contains("\nExec=\"/home/io/La mia musica/Bibus-linux\"\n") && read().contains("/icons/bibus/scura.png\n"));
        // icona scelta, poi un nuovo avvio da un'altra cartella: resta quella scelta, cambia il percorso
        install(&d, Path::new("/home/io/Bibus-linux"), ("chiara", b"due"), false).unwrap();
        std::fs::write(&file, read().replace("Name=Bibus\n", "Name=La mia\n") + "[Desktop Action x]\nExec=altro\n").unwrap();
        install(&d, Path::new("/opt/Bibus"), ("scura", b"uno"), true).unwrap();
        let t = read();
        assert!(t.contains("\nExec=\"/opt/Bibus\"\nTryExec=/opt/Bibus\n") && t.contains("/chiara.png\n") && t.contains("Name=La mia\n") && t.ends_with("Exec=altro\n"));
        assert_eq!(std::fs::read(d.join("icons/bibus/chiara.png")).unwrap(), b"due");
        assert_eq!(exec(Path::new("/a$b%/c")).unwrap(), "\"/a\\\\$b%%/c\"");
        let _ = std::fs::remove_dir_all(d);
    }
}
