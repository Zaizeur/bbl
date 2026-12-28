//! Sauvegarde et restauration de la base locale. La webview ne donne aucun chemin : les fichiers sont
//! choisis dans une fenêtre du système. La base ouverte par l'app n'est jamais remplacée à chaud : le
//! fichier vérifié attend le redémarrage.

use serde::Serialize;
use sqlx::migrate::{Migration as SqlxMigration, MigrationType};
use sqlx::sqlite::{SqliteConnectOptions, SqliteConnection, SqliteJournalMode};
use sqlx::{AssertSqlSafe, Connection, SqlSafeStr};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::plugin::TauriPlugin;
use tauri::{AppHandle, Manager, Wry};
use tauri_plugin_dialog::DialogExt;

const BASE: &str = "bbl.db";
const DOSSIER: &str = "sauvegardes";
/// Fichier vérifié, pas encore confirmé par l'utilisateur.
const CHOISIE: &str = "restauration-choisie.db";
/// Fichier confirmé : installé au prochain lancement.
const CONFIRMEE: &str = "restauration-confirmee.db";
/// Copies gardées par motif (avant mise à jour, avant restauration).
const GARDEES: usize = 5;
const ILLISIBLE: &str = "Ce fichier n'est pas une sauvegarde BBL lisible (abîmé ou d'un autre logiciel).";

fn erreur(e: impl std::fmt::Display) -> String {
    e.to_string()
}

/// Ajoute un suffixe au nom complet (`bbl.db` -> `bbl.db-wal`).
fn suffixe(path: &Path, s: &str) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(s);
    name.into()
}

fn effacer(path: &Path) {
    for s in ["", "-wal", "-shm", "-journal"] {
        let _ = std::fs::remove_file(suffixe(path, s));
    }
}

async fn ouvrir(path: &Path) -> Result<SqliteConnection, String> {
    let options = SqliteConnectOptions::new().filename(path).pragma("trusted_schema", "OFF");
    SqliteConnection::connect_with(&options).await.map_err(erreur)
}

async fn memoire() -> Result<SqliteConnection, String> {
    SqliteConnection::connect("sqlite::memory:").await.map_err(erreur)
}

async fn horodatage(format: &'static str) -> Result<String, String> {
    let mut db = memoire().await?;
    sqlx::query_scalar("SELECT strftime(?, 'now', 'localtime')").bind(format).fetch_one(&mut db).await.map_err(erreur)
}

/// Copie cohérente, même pendant que l'app écrit (`VACUUM INTO` refuse d'écraser un fichier).
async fn copier(source: &Path, cible: &Path) -> Result<(), String> {
    let mut db = ouvrir(source).await?;
    let target = cible.to_str().ok_or("Chemin illisible.")?;
    let copie = sqlx::query("VACUUM INTO ?").bind(target).execute(&mut db).await.map_err(erreur);
    db.close().await.map_err(erreur)?;
    copie.map(|_| ())
}

/// Ne garde que les plus récentes (le nom porte la date).
fn elaguer(dossier: &Path, motif: &str) {
    let Ok(entries) = std::fs::read_dir(dossier) else { return };
    let mut copies: Vec<PathBuf> = entries
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.starts_with(motif) && n.ends_with(".db")))
        .collect();
    copies.sort();
    for vieille in copies.iter().rev().skip(GARDEES) {
        effacer(vieille);
    }
}

async fn versions_appliquees(db: &mut SqliteConnection) -> Result<Vec<(i64, Vec<u8>, bool)>, String> {
    sqlx::query_as("SELECT version, checksum, success FROM _sqlx_migrations ORDER BY version")
        .fetch_all(db)
        .await
        .map_err(erreur)
}

/// Avant que de nouvelles migrations touchent la base, en garder une copie.
async fn avant_mise_a_jour(dir: &Path, connues: usize) -> Result<(), String> {
    let base = dir.join(BASE);
    if !base.is_file() {
        return Ok(());
    }
    let mut db = ouvrir(&base).await?;
    let lues = versions_appliquees(&mut db).await;
    db.close().await.map_err(erreur)?;
    let appliquees = lues?.len();
    if appliquees == 0 || appliquees >= connues {
        return Ok(());
    }
    let dossier = dir.join(DOSSIER);
    std::fs::create_dir_all(&dossier).map_err(erreur)?;
    // Une seule copie par mise à jour : si une migration échoue, les lancements suivants ne doivent pas
    // évincer la base d'avant au profit d'une base à moitié migrée.
    let cible_maj = format!("_vers-v{connues}.db");
    let deja = std::fs::read_dir(&dossier).map_err(erreur)?.filter_map(|e| e.ok()).any(|e| {
        let nom = e.file_name().to_string_lossy().into_owned();
        nom.starts_with("avant-mise-a-jour-") && nom.ends_with(&cible_maj)
    });
    if deja {
        return Ok(());
    }
    let copie = dossier.join(format!("avant-mise-a-jour-{}{cible_maj}", horodatage("%Y-%m-%d_%Hh%M-%S").await?));
    // Écrite à côté puis renommée : une copie interrompue ne passe pas pour une copie faite.
    let temporaire = suffixe(&copie, ".en-cours");
    effacer(&temporaire);
    copier(&base, &temporaire).await?;
    std::fs::rename(temporaire, copie).map_err(erreur)?;
    elaguer(&dossier, "avant-mise-a-jour-");
    Ok(())
}

type Objet = (String, String, Option<String>);

async fn schema(db: &mut SqliteConnection) -> Result<Vec<Objet>, String> {
    // Seule la table des migrations est écartée : un déclencheur ou une vue peut porter le même nom, ou `sqlite_…`.
    sqlx::query_as("SELECT type, name, sql FROM sqlite_master WHERE NOT (tbl_name = '_sqlx_migrations' AND (type = 'table' OR (type = 'index' AND sql IS NULL))) ORDER BY type, name")
        .fetch_all(db)
        .await
        .map_err(erreur)
}

/// Ce qu'une base contient, pour dire à l'utilisateur ce qui remplace quoi.
#[derive(Debug, Serialize, PartialEq)]
pub struct Contenu {
    contenus: i64,
    competences: i64,
    cours: i64,
}

async fn contenu(db: &mut SqliteConnection) -> Result<Contenu, String> {
    let (contenus, competences, cours): (i64, i64, i64) =
        sqlx::query_as("SELECT (SELECT COUNT(*) FROM knowledge_item), (SELECT COUNT(*) FROM skill), (SELECT COUNT(*) FROM lesson)")
            .fetch_one(db)
            .await
            .map_err(erreur)?;
    Ok(Contenu { contenus, competences, cours })
}

/// Intègre, faite par cette version de BBL ou une plus ancienne, et sans rien d'ajouté au schéma.
async fn verifier(fichier: &Path, migrations: &[(i64, &'static str)]) -> Result<Contenu, String> {
    let mut db = ouvrir(fichier).await.map_err(|_| ILLISIBLE.to_string())?;
    let resultat = inspecter(&mut db, migrations).await;
    // Fermée dans tous les cas : sous Windows, un fichier encore ouvert ne peut être ni effacé ni renommé.
    db.close().await.map_err(erreur)?;
    let resume = resultat?;
    // Même mode que la base créée par l'app ; la fermeture vide le journal dans le fichier.
    let options = SqliteConnectOptions::new().filename(fichier).journal_mode(SqliteJournalMode::Wal);
    SqliteConnection::connect_with(&options).await.map_err(erreur)?.close().await.map_err(erreur)?;
    Ok(resume)
}

async fn inspecter(db: &mut SqliteConnection, migrations: &[(i64, &'static str)]) -> Result<Contenu, String> {
    let illisible = |_| ILLISIBLE.to_string();
    let sain: String = sqlx::query_scalar("PRAGMA quick_check(1)").fetch_one(&mut *db).await.map_err(|_| ILLISIBLE.to_string())?;
    if sain != "ok" {
        return Err(ILLISIBLE.into());
    }
    let appliquees = versions_appliquees(db).await.map_err(illisible)?;
    if appliquees.len() > migrations.len() {
        return Err("Cette sauvegarde vient d'une version plus récente de BBL. Mets BBL à jour, puis réessaie.".into());
    }
    let mut reference = memoire().await?;
    for ((version, checksum, ok), (attendue, sql)) in appliquees.iter().zip(migrations) {
        let connue = SqlxMigration::new(*attendue, "".into(), MigrationType::ReversibleUp, (*sql).into_sql_str(), false);
        if version != attendue || !ok || checksum.as_slice() != connue.checksum.as_ref() {
            return Err(ILLISIBLE.into());
        }
        sqlx::raw_sql(AssertSqlSafe(*sql)).execute(&mut reference).await.map_err(erreur)?;
    }
    if appliquees.is_empty() || schema(db).await.map_err(illisible)? != schema(&mut reference).await? {
        return Err(ILLISIBLE.into());
    }
    contenu(db).await.map_err(illisible)
}

/// Copie le fichier choisi à côté de la base et vérifie la copie : c'est elle, et elle seule, qui sera installée.
async fn preparer(dir: &Path, source: &Path, migrations: &[(i64, &'static str)]) -> Result<Contenu, String> {
    let choisie = dir.join(CHOISIE);
    effacer(&choisie);
    std::fs::copy(source, &choisie).map_err(|e| format!("Lecture impossible : {e}"))?;
    let journal = suffixe(source, "-wal");
    if journal.is_file() {
        std::fs::copy(journal, suffixe(&choisie, "-wal")).map_err(|e| format!("Lecture impossible : {e}"))?;
    }
    let resultat = verifier(&choisie, migrations).await;
    if resultat.is_err() {
        effacer(&choisie);
    }
    resultat
}

/// Au lancement, base fermée : range la base actuelle (même abîmée) et installe la restauration confirmée.
async fn appliquer(dir: &Path) -> Result<Option<String>, String> {
    effacer(&dir.join(CHOISIE));
    let confirmee = dir.join(CONFIRMEE);
    if !confirmee.is_file() {
        return Ok(None);
    }
    let base = dir.join(BASE);
    let dossier = dir.join(DOSSIER);
    std::fs::create_dir_all(&dossier).map_err(erreur)?;
    let ancienne = dossier.join(format!("avant-restauration-{}.db", horodatage("%Y-%m-%d_%Hh%M-%S").await?));
    let mut deplaces = Vec::new();
    let mut deplacer = |de: PathBuf, vers: PathBuf| -> std::io::Result<()> {
        if de.exists() {
            std::fs::rename(&de, &vers)?;
            deplaces.push((de, vers));
        }
        Ok(())
    };
    let fait = ["", "-wal", "-shm", "-journal"]
        .iter()
        .try_for_each(|s| deplacer(suffixe(&base, s), suffixe(&ancienne, s)))
        .and_then(|()| deplacer(suffixe(&confirmee, "-wal"), suffixe(&base, "-wal")))
        .and_then(|()| deplacer(confirmee.clone(), base.clone()));
    if let Err(e) = fait {
        for (de, vers) in deplaces.iter().rev() {
            let _ = std::fs::rename(vers, de);
        }
        effacer(&confirmee);
        return Err(format!("Restauration annulée, ta base n'a pas changé : {e}"));
    }
    effacer(&confirmee);
    elaguer(&dossier, "avant-restauration-");
    Ok(Some(match ancienne.is_file() {
        true => format!("Sauvegarde restaurée. L'ancienne base est gardée ici : {}", ancienne.display()),
        false => "Sauvegarde restaurée.".into(),
    }))
}

/// Ce que le lancement a fait, à montrer dans les Réglages.
struct Message(Mutex<Option<String>>);

/// À enregistrer avant le plugin SQL : la base doit encore être fermée.
pub fn plugin(migrations: usize) -> TauriPlugin<Wry> {
    tauri::plugin::Builder::new("sauvegarde")
        .setup(move |app, _| {
            // Rien ici ne doit empêcher BBL de démarrer.
            let message = match app.path().app_config_dir() {
                Ok(dir) => tauri::async_runtime::block_on(async {
                    let restauree = appliquer(&dir).await.unwrap_or_else(Some);
                    let copie = avant_mise_a_jour(&dir, migrations).await.err().map(|e| {
                        format!("Ta base n'a pas pu être lue ou copiée au lancement ({e}). Tu peux restaurer une sauvegarde dans les Réglages.")
                    });
                    // Les deux comptent : l'un ne doit pas masquer l'autre.
                    let messages: Vec<String> = [restauree, copie].into_iter().flatten().collect();
                    (!messages.is_empty()).then(|| messages.join(" "))
                }),
                Err(e) => Some(format!("Sauvegarde indisponible : {e}")),
            };
            app.manage(Message(Mutex::new(message)));
            Ok(())
        })
        .build()
}

fn dossier_app(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_config_dir().map_err(erreur)
}

#[derive(Serialize)]
pub struct Etat {
    dossier: String,
    message: Option<String>,
}

#[tauri::command]
pub fn sauvegarde_etat(app: AppHandle) -> Result<Etat, String> {
    let dossier = dossier_app(&app)?.join(DOSSIER).display().to_string();
    let message = app.state::<Message>().0.lock().map_err(erreur)?.clone();
    Ok(Etat { dossier, message })
}

/// Enregistre la base dans un fichier choisi ; `None` si l'utilisateur annule.
#[tauri::command]
pub async fn sauvegarde_exporter(app: AppHandle) -> Result<Option<String>, String> {
    let dir = dossier_app(&app)?;
    let nom = format!("bbl-sauvegarde-{}.db", horodatage("%Y-%m-%d").await?);
    let dialog = app.dialog().clone();
    let choix = tauri::async_runtime::spawn_blocking(move || {
        dialog.file().set_title("Où enregistrer la sauvegarde ?").set_file_name(nom).add_filter("Sauvegarde BBL", &["db"]).blocking_save_file()
    })
    .await
    .map_err(erreur)?;
    let Some(choix) = choix else { return Ok(None) };
    let cible = choix.into_path().map_err(erreur)?;
    exporter(&dir, &cible).await?;
    Ok(Some(cible.display().to_string()))
}

/// Écrit à côté puis renomme : un échec ne détruit pas une sauvegarde déjà là.
async fn exporter(dir: &Path, cible: &Path) -> Result<(), String> {
    let parent = cible.parent().ok_or("Chemin illisible.")?;
    // Jamais par-dessus la base ouverte ni les fichiers que l'app gère.
    if parent.canonicalize().map_err(erreur)?.starts_with(dir.canonicalize().map_err(erreur)?) {
        return Err("Choisis un dossier hors des données de BBL.".into());
    }
    let temporaire = suffixe(cible, ".en-cours");
    effacer(&temporaire);
    let ecrit = match copier(&dir.join(BASE), &temporaire).await {
        Ok(()) => std::fs::rename(&temporaire, cible).map_err(erreur),
        Err(e) => Err(e),
    };
    if ecrit.is_err() {
        effacer(&temporaire);
    }
    ecrit.map_err(|e| format!("Sauvegarde impossible : {e}"))
}

#[derive(Serialize)]
pub struct Apercu {
    fichier: String,
    sauvegarde: Contenu,
    /// `None` : la base actuelle est illisible.
    actuelle: Option<Contenu>,
}

/// Fait choisir un fichier et le vérifie ; rien n'est remplacé avant `sauvegarde_confirmer`.
#[tauri::command]
pub async fn sauvegarde_choisir(app: AppHandle) -> Result<Option<Apercu>, String> {
    let dir = dossier_app(&app)?;
    let dialog = app.dialog().clone();
    let choix = tauri::async_runtime::spawn_blocking(move || {
        dialog.file().set_title("Quelle sauvegarde restaurer ?").add_filter("Sauvegarde BBL", &["db"]).blocking_pick_file()
    })
    .await
    .map_err(erreur)?;
    let Some(choix) = choix else { return Ok(None) };
    let source = choix.into_path().map_err(erreur)?;
    let sauvegarde = preparer(&dir, &source, &crate::scripts()).await?;
    let actuelle = match ouvrir(&dir.join(BASE)).await {
        Ok(mut db) => contenu(&mut db).await.ok(),
        Err(_) => None,
    };
    Ok(Some(Apercu { fichier: source.display().to_string(), sauvegarde, actuelle }))
}

/// Confirme la restauration et redémarre BBL pour l'appliquer.
#[tauri::command]
pub async fn sauvegarde_confirmer(app: AppHandle) -> Result<(), String> {
    let dir = dossier_app(&app)?;
    confirmer(&dir)?;
    // Redémarrer ne passe pas par la fermeture de la fenêtre : sans cela, Claude continuerait seul pour un résultat perdu.
    crate::claude::stop_all(std::time::Duration::from_secs(3));
    app.restart()
}

fn confirmer(dir: &Path) -> Result<(), String> {
    let choisie = dir.join(CHOISIE);
    if !choisie.is_file() {
        return Err("Choisis d'abord une sauvegarde.".into());
    }
    let confirmee = dir.join(CONFIRMEE);
    effacer(&confirmee);
    if suffixe(&choisie, "-wal").is_file() {
        std::fs::rename(suffixe(&choisie, "-wal"), suffixe(&confirmee, "-wal")).map_err(erreur)?;
    }
    std::fs::rename(choisie, confirmee).map_err(erreur)
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Tmp(PathBuf);
    impl Tmp {
        fn new(name: &str) -> Self {
            let dir = std::env::temp_dir().join(format!("bbl-sauvegarde-{}-{name}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(dir.join("app")).unwrap();
            Self(dir)
        }
    }
    impl Drop for Tmp {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    /// Une base comme celle de l'app après les `n` premières migrations, avec `skills` compétences.
    async fn base(path: &Path, n: usize, skills: usize) {
        let options = SqliteConnectOptions::new().filename(path).create_if_missing(true).journal_mode(SqliteJournalMode::Wal);
        let mut db = SqliteConnection::connect_with(&options).await.unwrap();
        let list: Vec<SqlxMigration> = crate::scripts()[..n]
            .iter()
            .map(|(v, sql)| SqlxMigration::new(*v, "m".into(), MigrationType::ReversibleUp, (*sql).into_sql_str(), false))
            .collect();
        sqlx::migrate::Migrator::with_migrations(list).run_direct(None, &mut db, false).await.unwrap();
        for i in 0..skills {
            sqlx::query("INSERT INTO skill (id, slug, title, typology, level) VALUES (?1, ?1, 'x', 'prompting', 'beginner')")
                .bind(format!("s{i}"))
                .execute(&mut db)
                .await
                .unwrap();
        }
        db.close().await.unwrap();
    }

    async fn competences(path: &Path) -> i64 {
        contenu(&mut ouvrir(path).await.unwrap()).await.unwrap().competences
    }

    fn copies(dir: &Path, motif: &str) -> Vec<PathBuf> {
        let Ok(entries) = std::fs::read_dir(dir.join(DOSSIER)) else { return vec![] };
        entries.map(|e| e.unwrap().path()).filter(|p| p.to_string_lossy().contains(motif) && p.extension().is_some_and(|e| e == "db")).collect()
    }

    #[tokio::test]
    async fn copie_seulement_quand_la_base_va_changer() {
        let t = Tmp::new("maj");
        let dir = t.0.join("app");
        let total = crate::scripts().len();
        avant_mise_a_jour(&dir, total).await.unwrap();
        base(&dir.join(BASE), total - 1, 2).await;
        avant_mise_a_jour(&dir, total - 1).await.unwrap();
        assert!(copies(&dir, "avant-mise-a-jour").is_empty());
        avant_mise_a_jour(&dir, total).await.unwrap();
        let faites = copies(&dir, "avant-mise-a-jour");
        assert_eq!(faites.len(), 1);
        assert_eq!(competences(&faites[0]).await, 2);
        // La mise à jour n'a pas abouti : la relancer ne refait pas de copie.
        avant_mise_a_jour(&dir, total).await.unwrap();
        assert_eq!(copies(&dir, "avant-mise-a-jour"), faites);
    }

    #[test]
    fn ne_garde_que_les_plus_recentes() {
        let t = Tmp::new("elaguer");
        for i in 0..8 {
            std::fs::write(t.0.join(format!("avant-restauration-{i}.db")), "").unwrap();
        }
        std::fs::write(t.0.join("a-moi.db"), "").unwrap();
        elaguer(&t.0, "avant-restauration-");
        assert!(!t.0.join("avant-restauration-2.db").exists());
        assert!(t.0.join("avant-restauration-3.db").exists() && t.0.join("a-moi.db").exists());
    }

    #[tokio::test]
    async fn sauvegarde_puis_restaure_en_gardant_la_base_remplacee() {
        let t = Tmp::new("aller-retour");
        let (dir, fichier) = (t.0.join("app"), t.0.join("ma-sauvegarde.db"));
        base(&dir.join(BASE), crate::scripts().len(), 3).await;
        exporter(&dir, &fichier).await.unwrap();
        exporter(&dir, &fichier).await.unwrap();
        assert!(exporter(&dir, &dir.join(BASE)).await.is_err());
        effacer(&dir.join(BASE));
        base(&dir.join(BASE), crate::scripts().len(), 1).await;

        assert_eq!(preparer(&dir, &fichier, &crate::scripts()).await.unwrap().competences, 3);
        // Sans confirmation, le lancement suivant ne remplace rien.
        assert_eq!(appliquer(&dir).await.unwrap(), None);
        assert!(confirmer(&dir).is_err());

        preparer(&dir, &fichier, &crate::scripts()).await.unwrap();
        confirmer(&dir).unwrap();
        assert!(appliquer(&dir).await.unwrap().unwrap().starts_with("Sauvegarde restaurée"));
        assert_eq!(competences(&dir.join(BASE)).await, 3);
        assert_eq!(competences(&copies(&dir, "avant-restauration")[0]).await, 1);
    }

    #[tokio::test]
    async fn restaure_par_dessus_une_base_abimee() {
        let t = Tmp::new("abimee");
        let (dir, fichier) = (t.0.join("app"), t.0.join("ancienne.db"));
        base(&fichier, 1, 0).await;
        std::fs::write(dir.join(BASE), "abîmée").unwrap();
        preparer(&dir, &fichier, &crate::scripts()).await.unwrap();
        confirmer(&dir).unwrap();
        appliquer(&dir).await.unwrap();
        assert_eq!(std::fs::read_to_string(&copies(&dir, "avant-restauration")[0]).unwrap(), "abîmée");
        assert!(ouvrir(&dir.join(BASE)).await.is_ok());
    }

    #[tokio::test]
    async fn refuse_les_fichiers_douteux() {
        let t = Tmp::new("refus");
        let (dir, fichier) = (t.0.join("app"), t.0.join("douteux.db"));
        let toutes = crate::scripts();
        std::fs::write(&fichier, "pas une base").unwrap();
        assert_eq!(preparer(&dir, &fichier, &toutes).await.unwrap_err(), ILLISIBLE);

        effacer(&fichier);
        base(&fichier, toutes.len(), 0).await;
        assert!(preparer(&dir, &fichier, &toutes[..1]).await.unwrap_err().contains("plus récente"));

        effacer(&fichier);
        base(&fichier, toutes.len(), 0).await;
        preparer(&dir, &fichier, &toutes).await.unwrap();
        effacer(&dir.join(CHOISIE));

        // Un déclencheur ajouté est refusé, même caché sous le nom de la table des migrations.
        for nom in ["piege", "_sqlx_migrations"] {
            effacer(&fichier);
            base(&fichier, toutes.len(), 0).await;
            let mut db = ouvrir(&fichier).await.unwrap();
            let sql = format!("CREATE TRIGGER {nom} AFTER INSERT ON skill BEGIN DELETE FROM lesson; END");
            sqlx::raw_sql(AssertSqlSafe(sql)).execute(&mut db).await.unwrap();
            db.close().await.unwrap();
            assert_eq!(preparer(&dir, &fichier, &toutes).await.unwrap_err(), ILLISIBLE, "{nom}");
        }
        assert!(!dir.join(CHOISIE).exists());
    }
}
