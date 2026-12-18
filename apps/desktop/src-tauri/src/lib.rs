/// Version de l'app exposée à la webview (sert de test de fumée de l'IPC).
#[tauri::command]
fn app_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![app_version])
        .run(tauri::generate_context!())
        .expect("échec du lancement de BBL");
}

#[cfg(test)]
mod tests {
    #[test]
    fn version_non_vide() {
        assert!(!super::app_version().is_empty());
    }
}
