mod backup;
mod claude;
mod fetch;
mod practice;

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::Manager;
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_sql::{Migration, MigrationKind};

/// Version de l'app exposée à la webview (sert de test de fumée de l'IPC).
#[tauri::command]
fn app_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

/// État de Claude Code : installé, version, connecté (sans jamais lire de jeton).
#[tauri::command]
async fn claude_status() -> claude::ClaudeStatus {
    tauri::async_runtime::spawn_blocking(claude::status).await.unwrap_or(claude::ClaudeStatus {
        installed: false,
        version: None,
        logged_in: false,
        auth_method: None,
        api_key_in_env: false,
    })
}

/// Un appel LLM via `claude -p` ; la webview valide ensuite la sortie avec Zod.
#[tauri::command]
async fn llm_call(
    call_id: String,
    agent: String,
    route: claude::Route,
    system_prompt: String,
    input: String,
    json_schema: String,
    images: Option<Vec<claude::Image>>,
    web_domains: Option<Vec<String>>,
) -> claude::LlmCallResult {
    let images = images.unwrap_or_default();
    let args = claude::LlmCallArgs { call_id, agent, route, system_prompt, input, json_schema, images, web_domains };
    let result = tauri::async_runtime::spawn_blocking(move || claude::call(args))
        .await
        .unwrap_or_else(|e| claude::LlmCallResult::Err { error: format!("cli_error: {e}"), resume_at: None });
    // Fermeture en cours : répondre « annulé » ferait clore ou échouer la tâche. Restée « running », elle sera rejouée.
    if claude::closing() {
        std::future::pending::<()>().await;
    }
    result
}

/// Arrête un appel `llm_call` en cours (bouton Annuler, tâche retirée de la file).
#[tauri::command]
fn llm_cancel(call_id: String) -> bool {
    claude::cancel(&call_id)
}

/// Télécharge une page pour l'import (http/https, 30 s, 10 Mo au plus).
#[tauri::command]
async fn http_fetch(url: String) -> Result<fetch::FetchResult, String> {
    fetch::fetch(&fetch::client(), &url, fetch::MAX_BODY).await
}

/// Vrai quand le build embarque la clé publique et l'adresse des mises à jour (ajoutées par la CI de publication).
#[tauri::command]
fn updates_configured(app: tauri::AppHandle) -> bool {
    has_updater(app.config())
}

fn has_updater(config: &tauri::Config) -> bool {
    config.plugins.0.contains_key("updater")
}

/// Une seule question à la fois, même si la croix est cliquée deux fois.
static ASKING: AtomicBool = AtomicBool::new(false);

/// Fermer pendant que Claude travaille : la personne choisit, puis ses appels sont arrêtés proprement.
fn ask_before_closing(window: tauri::Window) {
    if ASKING.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = window.clone();
    window
        .dialog()
        .message("Claude travaille encore. Si tu fermes maintenant, ce travail est perdu : les tâches en file seront refaites à la prochaine ouverture, sur ton abonnement.")
        .title("Fermer BBL ?")
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancelCustom("Fermer quand même".into(), "Laisser Claude finir".into()))
        .parent(&window)
        .show(move |quit| {
            ASKING.store(false, Ordering::SeqCst);
            if quit {
                claude::stop_all(Duration::from_secs(3));
                let _ = app.destroy();
            }
        });
}

/// Base locale de l'app ; les migrations versionnées viennent de packages/contracts.
pub const DB_URL: &str = "sqlite:bbl.db";

fn migrations() -> Vec<Migration> {
    vec![
        Migration {
            version: 1,
            description: "schema_initial",
            sql: include_str!("../../../../packages/contracts/migrations/001_init.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 2,
            description: "pourquoi_ca_te_concerne",
            sql: include_str!("../../../../packages/contracts/migrations/002_relevance_reason.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 3,
            description: "mini_projets",
            sql: include_str!("../../../../packages/contracts/migrations/003_practice.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 4,
            description: "reglages",
            sql: include_str!("../../../../packages/contracts/migrations/004_app_setting.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 5,
            description: "liens refuses",
            sql: include_str!("../../../../packages/contracts/migrations/005_skill_link_refused.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 6,
            description: "lecture par parties",
            sql: include_str!("../../../../packages/contracts/migrations/006_item_part.sql"),
            kind: MigrationKind::Up,
        },
    ]
}

/// Numéro et SQL de chaque migration, pour vérifier une sauvegarde.
fn scripts() -> Vec<(i64, &'static str)> {
    migrations().iter().map(|m| (m.version, m.sql)).collect()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let context = tauri::generate_context!();
    let mut builder = tauri::Builder::default()
        // En premier : un second lancement (lien bbl://) passe la main à la fenêtre déjà ouverte.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_deep_link::init())
        // Avant le plugin SQL : la restauration et la copie d'avant mise à jour se font base fermée.
        .plugin(backup::plugin(migrations().len()))
        .plugin(tauri_plugin_sql::Builder::default().add_migrations(DB_URL, migrations()).build())
        // Utilisé par Rust seulement : aucune permission de dialogue n'est donnée à la webview.
        .plugin(tauri_plugin_dialog::init())
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if claude::busy() {
                    api.prevent_close();
                    ask_before_closing(window.clone());
                }
            }
        });
    // Sans sa configuration, le plugin ferait échouer le lancement : il n'est chargé que s'il est configuré.
    if has_updater(context.config()) {
        builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    }
    builder
        .invoke_handler(tauri::generate_handler![app_version, claude_status, llm_call, llm_cancel, http_fetch, updates_configured, practice::practice_create, practice::practice_read, practice::practice_open, backup::sauvegarde_etat, backup::sauvegarde_exporter, backup::sauvegarde_choisir, backup::sauvegarde_confirmer])
        .run(context)
        .expect("échec du lancement de BBL");
}

#[cfg(test)]
mod tests {
    /// Un fichier ajouté dans packages/contracts/migrations doit aussi être embarqué ici, dans l'ordre.
    #[test]
    fn toutes_les_migrations_sont_embarquees() {
        let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/../../../packages/contracts/migrations");
        let files = std::fs::read_dir(dir).unwrap().count() as i64;
        let versions: Vec<i64> = super::migrations().iter().map(|m| m.version).collect();
        assert_eq!(versions, (1..=files).collect::<Vec<_>>());
    }

    #[test]
    fn version_non_vide() {
        assert!(!super::app_version().is_empty());
    }
}
