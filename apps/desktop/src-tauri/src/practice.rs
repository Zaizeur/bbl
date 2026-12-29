//! Dossiers de travail des mini-projets. BBL y écrit des fichiers de départ et y lit ceux de l'utilisateur ;
//! il n'en exécute jamais aucun. La webview ne donne que des chemins relatifs : la racine est choisie dans
//! une fenêtre du système et retenue ici.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;

/// Taille maximale d'un fichier lu ou écrit.
const MAX_FILE: usize = 200_000;
const MAX_FILES: usize = 30;
const READABLE: [&str; 17] =
    ["md", "txt", "csv", "json", "jsonl", "yaml", "yml", "toml", "ts", "tsx", "js", "mjs", "py", "html", "css", "sh", "ps1"];
/// Fichiers des bancs d'essai, écrits par l'app.
const TESTBED: [&str; 14] = [
    "tickets.csv", "regles.md", "consigne-depart.md", "questions.csv",
    "demandes.csv", "commandes.csv", "outils.md",
    "documents/d1-tarifs-2025.md", "documents/d2-tarifs-2026.md", "documents/d3-conditions.md", "documents/d4-adhesion.md",
    "documents/d5-note-equipe.md", "documents/d6-boutique.md", "documents/d7-message-client.md",
];
/// Les fichiers écrits par le modèle vont tous ici : un éditeur ou un agent n'y cherche pas ses réglages.
const STARTER_DIR: &str = "depart";
const WRITABLE: [&str; 3] = ["md", "txt", "csv"];
/// Noms qu'un éditeur ou un agent de code lit comme des consignes, refusés même dans `depart`.
const SPECIAL: [&str; 11] =
    ["claude", "agents", "agent", "gemini", "qwen", "warp", "crush", "skill", "conventions", "cmakelists", "requirements"];

#[derive(Debug, Deserialize)]
pub struct StarterFile {
    path: String,
    content: String,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct FileRead {
    path: String,
    content: Option<String>,
    problem: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct Workspace {
    folder: String,
    files: Vec<FileRead>,
}

fn reserved(part: &str) -> bool {
    let stem = part.split('.').next().unwrap_or("").to_ascii_lowercase();
    matches!(stem.as_str(), "con" | "prn" | "aux" | "nul")
        || (stem.len() == 4 && (stem.starts_with("com") || stem.starts_with("lpt")) && stem.as_bytes()[3].is_ascii_digit())
}

/// Un chemin relatif simple : quatre niveaux au plus, noms ASCII, ni « .. », ni lecteur, ni nom réservé de Windows.
fn relative(path: &str) -> Result<PathBuf, String> {
    let parts: Vec<&str> = path.split('/').collect();
    let ok = path.len() <= 120
        && parts.len() <= 4
        && parts.iter().all(|p| {
            !p.is_empty()
                && !p.ends_with('.')
                && !reserved(p)
                && p.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
        });
    if ok { Ok(parts.iter().collect()) } else { Err(format!("Chemin refusé : {path}")) }
}

fn extension(path: &str) -> String {
    Path::new(path).extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).unwrap_or_default()
}

fn writable(path: &str) -> Result<PathBuf, String> {
    let rel = relative(path)?;
    let starter = path.strip_prefix(STARTER_DIR).and_then(|p| p.strip_prefix('/')).and_then(|n| n.split_once('.')).is_some_and(|(stem, ext)| {
        !stem.is_empty()
            && stem.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '-' | '_'))
            && !SPECIAL.contains(&stem)
            && WRITABLE.contains(&ext)
    });
    if starter || TESTBED.contains(&path) { Ok(rel) } else { Err(format!("Fichier de départ refusé : {path}")) }
}

fn readable(path: &str) -> Result<PathBuf, String> {
    let rel = relative(path)?;
    let hidden = path.split('/').any(|p| p.starts_with('.') && p != ".claude" && p != ".mcp.json");
    if hidden || path.to_ascii_lowercase().ends_with("settings.local.json") || !READABLE.contains(&extension(path).as_str()) {
        return Err(format!("Lecture refusée : {path}"));
    }
    Ok(rel)
}

/// Nom de dossier sûr tiré du titre du projet.
fn folder_name(title: &str) -> String {
    let mut out = String::from("bbl");
    for word in title.split(|c: char| !c.is_ascii_alphanumeric()).filter(|w| !w.is_empty()) {
        if out.len() + word.len() > 50 {
            break;
        }
        out.push('-');
        out.push_str(&word.to_ascii_lowercase());
    }
    out
}

/// Crée un sous-dossier qui n'existait pas et y écrit les fichiers, tous contrôlés avant la première écriture.
fn create_in(parent: &Path, title: &str, files: &[StarterFile]) -> Result<PathBuf, String> {
    if files.len() > MAX_FILES || files.iter().any(|f| f.content.len() > MAX_FILE) {
        return Err("Fichiers de départ trop lourds.".into());
    }
    let targets = files.iter().map(|f| Ok((writable(&f.path)?, &f.content))).collect::<Result<Vec<_>, String>>()?;
    let base = folder_name(title);
    let root = (1..=50)
        .map(|n| parent.join(if n == 1 { base.clone() } else { format!("{base}-{n}") }))
        .find_map(|dir| match std::fs::create_dir(&dir) {
            Ok(()) => Some(Ok(dir)),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => None,
            Err(e) => Some(Err(format!("Création du dossier impossible : {e}"))),
        })
        .unwrap_or_else(|| Err("Trop de dossiers portent déjà ce nom.".into()))?;
    for (rel, content) in targets {
        let write = || -> std::io::Result<()> {
            let target = root.join(&rel);
            std::fs::create_dir_all(target.parent().unwrap_or(&root))?;
            std::fs::OpenOptions::new().write(true).create_new(true).open(&target)?.write_all(content.as_bytes())
        };
        write().map_err(|e| format!("Écriture de {} impossible : {e}", rel.display()))?;
    }
    Ok(root)
}

/// Ajoute à un dossier déjà créé un fichier de banc qui manque à sa racine. Rien n'est écrasé, aucun lien suivi.
fn complete_in(root: &Path, files: &[StarterFile]) -> Result<(), String> {
    for f in files.iter().filter(|f| TESTBED.contains(&f.path.as_str()) && !f.path.contains('/') && f.content.len() <= MAX_FILE) {
        let written = std::fs::OpenOptions::new().write(true).create_new(true).open(root.join(&f.path)).and_then(|mut o| o.write_all(f.content.as_bytes()));
        match written {
            Err(e) if e.kind() != std::io::ErrorKind::AlreadyExists => return Err(format!("Écriture de {} impossible : {e}", f.path)),
            _ => {}
        }
    }
    Ok(())
}

fn read_one(root: &Path, path: &str) -> Result<Option<String>, String> {
    let target = root.join(readable(path)?);
    let Ok(real) = target.canonicalize() else { return Ok(None) };
    // Un lien symbolique ou une jonction ne doit pas faire sortir du dossier.
    if !real.starts_with(root.canonicalize().map_err(|e| e.to_string())?) {
        return Err("Ce fichier mène hors du dossier du projet.".into());
    }
    if !real.is_file() {
        return Err("Ce n'est pas un fichier.".into());
    }
    let mut buf = Vec::new();
    std::fs::File::open(&real)
        .and_then(|f| f.take(MAX_FILE as u64 + 1).read_to_end(&mut buf))
        .map_err(|e| format!("Lecture impossible : {e}"))?;
    if buf.len() > MAX_FILE {
        return Err(format!("Fichier trop lourd (plus de {} Ko).", MAX_FILE / 1000));
    }
    decode(buf).map(Some)
}

/// Caractères 0x80 à 0x9F de Windows-1252 ; les autres octets valent leur numéro Unicode. `\0` : non attribué,
/// ou absent d'un texte français alors que c'est « é », « ç », « ê » ou « è » en CP850 (« CSV (MS-DOS) » d'Excel).
const CP1252: [char; 32] = [
    '€', '\0', '\0', 'ƒ', '„', '…', '†', '\0', '\0', '‰', '\0', '‹', 'Œ', '\0', 'Ž', '\0',
    '\0', '‘', '’', '“', '”', '•', '–', '—', '˜', '™', 'š', '›', 'œ', '\0', 'ž', 'Ÿ',
];

/// Texte en Windows-1252, ou `None` si des octets n'y ont pas de sens (fichier binaire, autre encodage).
fn cp1252(buf: &[u8]) -> Option<String> {
    // « é » ou « ’ » écrits en UTF-8 : fichier aux deux encodages (ajout en ANSI), à moitié illisible dans les deux cas.
    if buf.windows(2).any(|w| matches!(w, [0xC3, 0x80..=0xBF] | [0xE2, 0x80])) {
        return None;
    }
    buf.iter()
        .map(|&b| match b {
            0..=8 | 0x0E..=0x1F | 0x7F => None,
            0x80..=0x9F => Some(CP1252[usize::from(b - 0x80)]).filter(|c| *c != '\0'),
            _ => Some(char::from(b)),
        })
        .collect()
}

/// UTF-8 ; UTF-16 avec sa marque (redirection de Windows PowerShell) ; sinon Windows-1252, ce qu'écrivent
/// le CSV d'Excel et `Set-Content` sur un Windows français.
fn decode(buf: Vec<u8>) -> Result<String, String> {
    let utf16 = |unit: fn([u8; 2]) -> u16| {
        let units: Vec<u16> = buf[2..].chunks_exact(2).map(|b| unit([b[0], b[1]])).collect();
        String::from_utf16_lossy(&units)
    };
    match buf.as_slice() {
        [0xFF, 0xFE, ..] => Ok(utf16(u16::from_le_bytes)),
        [0xFE, 0xFF, ..] => Ok(utf16(u16::from_be_bytes)),
        _ => String::from_utf8(buf).or_else(|e| cp1252(e.as_bytes()).ok_or_else(|| "Encodage non reconnu : enregistre ce fichier en UTF-8.".into())),
    }
}

fn read_in(root: &Path, paths: &[String]) -> Vec<FileRead> {
    paths
        .iter()
        .take(MAX_FILES)
        .map(|p| match read_one(root, p) {
            Ok(content) => FileRead { path: p.clone(), content, problem: None },
            Err(problem) => FileRead { path: p.clone(), content: None, problem: Some(problem) },
        })
        .collect()
}

/// Dossiers choisis par l'utilisateur, par projet. Seul Rust écrit ce fichier.
static REGISTRY: Mutex<()> = Mutex::new(());

fn registry_file(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("ateliers.json"))
}

fn load_registry(file: &Path) -> Result<HashMap<String, PathBuf>, String> {
    match std::fs::read(file) {
        Ok(b) => serde_json::from_slice(&b).map_err(|e| format!("Liste des dossiers illisible : {e}")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(HashMap::new()),
        Err(e) => Err(format!("Liste des dossiers illisible : {e}")),
    }
}

fn remember(file: &Path, project_id: &str, root: &Path) -> Result<(), String> {
    let _guard = REGISTRY.lock().unwrap_or_else(|e| e.into_inner());
    let mut all = load_registry(file)?;
    all.insert(project_id.into(), root.into());
    let write = || -> std::io::Result<()> {
        std::fs::create_dir_all(file.parent().unwrap_or(Path::new(".")))?;
        // Écrit à côté puis renommé : une coupure ne laisse pas une liste à moitié écrite.
        let tmp = file.with_extension("tmp");
        std::fs::write(&tmp, serde_json::to_vec(&all)?)?;
        std::fs::rename(&tmp, file)
    };
    write().map_err(|e| format!("Enregistrement du dossier impossible : {e}"))
}

/// Dossier d'un projet, s'il existe encore.
fn root_of(file: &Path, project_id: &str) -> Result<Option<PathBuf>, String> {
    Ok(load_registry(file)?.remove(project_id).filter(|p| p.is_dir()))
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn practice_create(app: tauri::AppHandle, project_id: String, name: String, files: Vec<StarterFile>) -> Result<Option<String>, String> {
    blocking(move || {
        let registry = registry_file(&app)?;
        if let Some(root) = root_of(&registry, &project_id)? {
            complete_in(&root, &files)?;
            return Ok(Some(root.display().to_string()));
        }
        let Some(parent) = app.dialog().file().set_title("Où créer le dossier du projet ?").blocking_pick_folder() else {
            return Ok(None);
        };
        let root = create_in(&parent.into_path().map_err(|e| e.to_string())?, &name, &files)?;
        remember(&registry, &project_id, &root)?;
        Ok(Some(root.display().to_string()))
    })
    .await
}

#[tauri::command]
pub async fn practice_read(app: tauri::AppHandle, project_id: String, paths: Vec<String>) -> Result<Option<Workspace>, String> {
    blocking(move || {
        Ok(root_of(&registry_file(&app)?, &project_id)?
            .map(|root| Workspace { folder: root.display().to_string(), files: read_in(&root, &paths) }))
    })
    .await
}

/// Ouvre le dossier dans l'explorateur : programme fixe, chemin retenu par Rust.
#[tauri::command]
pub async fn practice_open(app: tauri::AppHandle, project_id: String) -> Result<(), String> {
    blocking(move || {
        let root = root_of(&registry_file(&app)?, &project_id)?.ok_or("Le dossier de ce projet est introuvable.")?;
        #[cfg(windows)]
        let program = PathBuf::from(std::env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into())).join("explorer.exe");
        #[cfg(not(windows))]
        let program = PathBuf::from("xdg-open");
        std::process::Command::new(program).arg(root).spawn().map(|_| ()).map_err(|e| format!("Ouverture impossible : {e}"))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Tmp(PathBuf);
    impl Tmp {
        fn new(name: &str) -> Self {
            let dir = std::env::temp_dir().join(format!("bbl-atelier-{}-{name}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }
    }
    impl Drop for Tmp {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
    fn starter(path: &str) -> StarterFile {
        StarterFile { path: path.into(), content: "x".into() }
    }

    #[test]
    fn refuse_les_chemins_qui_sortent_ou_piegent() {
        for p in ["../a.md", "a/../b.md", "/etc/a.md", "C:/a.md", "a\\b.md", "", "a//b.md", "nul.md", "COM1.txt", "a.md.", "a/b/c/d/e.md", "é.md", "a.md:x"] {
            assert!(relative(p).is_err(), "{p}");
        }
        assert!(relative("resultats/avant.csv").is_ok());
    }

    #[test]
    fn le_depart_ne_contient_ni_code_ni_reglage_d_agent() {
        for p in [
            "a.md", "depart/a.js", "depart/a.json", "depart/a", "depart/b/a.md", "depart/.x.md", "depart/agents.md", "depart/agents.override.md",
            "depart/AGENTS.md", "depart/cmakelists.txt", "CMakeLists.txt", "AGENTS.override.md", ".claude/x.md", "departs/a.md",
        ] {
            assert!(writable(p).is_err(), "{p}");
        }
        assert!(writable("depart/notes-client.md").is_ok());
        assert!(writable("regles.md").is_ok());
        assert!(writable("documents/d7-message-client.md").is_ok());
        assert!(writable("documents/autre.md").is_err());
    }

    #[test]
    fn lit_les_reglages_du_projet_mais_pas_les_secrets() {
        assert!(readable(".claude/settings.json").is_ok());
        for p in [".env", ".env.md", ".git/a.txt", ".claude/settings.local.json", "a.exe"] {
            assert!(readable(p).is_err(), "{p}");
        }
    }

    #[test]
    fn cree_un_dossier_neuf_sans_toucher_a_l_existant() {
        let t = Tmp::new("creation");
        let a = create_in(&t.0, "Régler l'effort !", &[starter("regles.md"), starter("depart/b.csv")]).unwrap();
        let b = create_in(&t.0, "Régler l'effort !", &[]).unwrap();
        assert_eq!(a.file_name().unwrap(), "bbl-r-gler-l-effort");
        assert_eq!(b.file_name().unwrap(), "bbl-r-gler-l-effort-2");
        assert!(a.join("depart/b.csv").is_file());
        // Un seul fichier refusé : rien n'est créé.
        assert!(create_in(&t.0, "autre", &[starter("regles.md"), starter("../b.md")]).is_err());
        assert!(!t.0.join("bbl-autre").exists());
    }

    #[test]
    fn complete_un_dossier_sans_rien_ecraser() {
        let t = Tmp::new("complete");
        complete_in(&t.0, &[starter("regles.md"), starter("../b.md"), starter("depart/a.md")]).unwrap();
        assert!(t.0.join("regles.md").is_file() && !t.0.join("depart").exists());
        std::fs::write(t.0.join("regles.md"), "annoté").unwrap();
        complete_in(&t.0, &[starter("regles.md")]).unwrap();
        assert_eq!(std::fs::read_to_string(t.0.join("regles.md")).unwrap(), "annoté");
    }

    #[test]
    fn lit_les_fichiers_presents_et_signale_les_autres() {
        let t = Tmp::new("lecture");
        std::fs::write(t.0.join("a.md"), "bonjour").unwrap();
        std::fs::write(t.0.join("gros.md"), "x".repeat(MAX_FILE + 1)).unwrap();
        let r = read_in(&t.0, &["a.md".into(), "absent.md".into(), "gros.md".into(), "../a.md".into()]);
        assert_eq!(r[0], FileRead { path: "a.md".into(), content: Some("bonjour".into()), problem: None });
        assert_eq!(r[1], FileRead { path: "absent.md".into(), content: None, problem: None });
        assert!(r[2].problem.as_ref().unwrap().contains("trop lourd"));
        assert!(r[3].problem.as_ref().unwrap().contains("refusé"));
    }

    #[test]
    fn decode_powershell_et_excel_mais_pas_un_binaire() {
        assert_eq!(decode(vec![0xFF, 0xFE, b'i', 0, b'd', 0]).unwrap(), "id");
        assert_eq!(decode(vec![0xFE, 0xFF, 0, b'i']).unwrap(), "i");
        assert_eq!(decode("é".into()).unwrap(), "é");
        // « CSV (séparateur : point-virgule) » d'Excel et Set-Content, sur un Windows français.
        assert_eq!(decode(b"id;probl\xE8me\r\n1;l\x92\x9Cuvre \x80".to_vec()).unwrap(), "id;problème\r\n1;l’œuvre €");
        assert!(decode(vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0]).unwrap_err().contains("UTF-8"));
        assert!(decode(vec![b'a', 0x81]).is_err());
        // Guillemets français avec espace insécable : ces octets ressemblent à de l'UTF-8 sans en être.
        assert_eq!(decode(b"\xAB\xA0valid\xE9\xA0\xBB, \xE9".to_vec()).unwrap(), "«\u{a0}validé\u{a0}», é");
        // « CSV (MS-DOS) » d'Excel, puis un ajout en ANSI à un fichier UTF-8.
        assert!(decode(b"qualit\x82".to_vec()).is_err());
        assert!(decode(b"\xC3\xA9t\xC3\xA9 puis \xE9t\xE9".to_vec()).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn un_lien_symbolique_ne_fait_pas_sortir_du_dossier() {
        let (t, dehors) = (Tmp::new("lien"), Tmp::new("dehors"));
        std::fs::write(dehors.0.join("secret.txt"), "secret").unwrap();
        std::os::unix::fs::symlink(&dehors.0, t.0.join("lien")).unwrap();
        let r = read_in(&t.0, &["lien/secret.txt".into()]);
        assert_eq!(r[0].content, None);
        assert!(r[0].problem.as_ref().unwrap().contains("hors du dossier"));
    }

    #[test]
    fn retient_le_dossier_d_un_projet_tant_qu_il_existe() {
        let t = Tmp::new("registre");
        let file = t.0.join("data/ateliers.json");
        let root = create_in(&t.0, "projet", &[]).unwrap();
        assert_eq!(root_of(&file, "p").unwrap(), None);
        remember(&file, "p", &root).unwrap();
        remember(&file, "q", &t.0).unwrap();
        assert_eq!(root_of(&file, "p").unwrap(), Some(root.clone()));
        std::fs::remove_dir_all(&root).unwrap();
        assert_eq!(root_of(&file, "p").unwrap(), None);
    }
}
