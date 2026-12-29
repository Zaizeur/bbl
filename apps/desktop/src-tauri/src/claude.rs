//! Pilotage du Claude Code CLI installé et connecté par l'utilisateur (abonnement Pro).
//! Le harness ne voit jamais de jeton : il lance le binaire non modifié et lit sa sortie JSON.

use serde::{Deserialize, Serialize};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Route {
    pub model: String,
    pub effort: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)] // `agent` servira aux traces côté Rust (PR5).
pub struct LlmCallArgs {
    pub call_id: String,
    pub agent: String,
    pub route: Route,
    pub system_prompt: String,
    pub input: String,
    pub json_schema: String,
    pub images: Vec<Image>,
    /// Présent : WebSearch et WebFetch, lecture limitée à ces hôtes (Vérificateur web).
    pub web_domains: Option<Vec<String>>,
}

/// Image jointe à l'appel (morceau d'une capture d'écran), en base64.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Image {
    pub media_type: String,
    pub data: String,
}

const MAX_IMAGES: usize = 20;
const MAX_IMAGE_CHARS: usize = 30_000_000;

/// Message utilisateur au format `--input-format stream-json` : le texte puis les images.
/// Passer les images dans le message évite de donner à Claude un outil de lecture de fichiers.
pub fn image_message(input: &str, images: &[Image]) -> Result<String, String> {
    if images.len() > MAX_IMAGES || images.iter().map(|i| i.data.len()).sum::<usize>() > MAX_IMAGE_CHARS {
        return Err("images trop nombreuses ou trop lourdes".into());
    }
    let mut content = vec![serde_json::json!({ "type": "text", "text": input })];
    for i in images {
        if !["image/png", "image/jpeg"].contains(&i.media_type.as_str()) {
            return Err(format!("type d'image non pris en charge : {}", i.media_type));
        }
        content.push(serde_json::json!({ "type": "image", "source": { "type": "base64", "media_type": i.media_type, "data": i.data } }));
    }
    let message = serde_json::json!({ "type": "user", "message": { "role": "user", "content": content } });
    Ok(format!("{message}\n"))
}

/// Ligne « result » d'une sortie `stream-json` ; sans elle, la sortie telle quelle (erreur de lancement).
pub fn result_line(stdout: &str) -> &str {
    stdout
        .lines()
        .rev()
        .find(|l| serde_json::from_str::<serde_json::Value>(l).is_ok_and(|v| v["type"] == "result"))
        .unwrap_or(stdout)
}

#[derive(Debug, Clone, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub cache_read_tokens: u64,
    pub duration_ms: u64,
    /// Identifiant réel du modèle servi, lu dans `modelUsage`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(untagged)]
pub enum LlmCallResult {
    Ok { raw: String, usage: Usage },
    Err {
        error: String,
        #[serde(rename = "resumeAt", skip_serializing_if = "Option::is_none")]
        resume_at: Option<String>,
    },
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaudeStatus {
    pub installed: bool,
    pub version: Option<String>,
    pub logged_in: bool,
    pub auth_method: Option<String>,
    pub api_key_in_env: bool,
}

/// Lit `claude auth status --json` (le code de sortie vaut 0 même sans connexion).
pub fn parse_auth_status(stdout: &str) -> (bool, Option<String>) {
    let v: serde_json::Value = serde_json::from_str(stdout.trim()).unwrap_or_default();
    let method = v["authMethod"].as_str().filter(|m| *m != "none").map(str::to_string);
    (v["loggedIn"].as_bool().unwrap_or(false), method)
}

/// Une clé API dans l'environnement passe avant l'abonnement (et serait facturée). On la signale sans la retirer.
fn api_key_in_env() -> bool {
    ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"].iter().any(|k| std::env::var(k).is_ok_and(|v| !v.trim().is_empty()))
}

const ALLOWED_MODELS: [&str; 3] = ["haiku", "sonnet", "opus"];
const ALLOWED_EFFORTS: [&str; 5] = ["low", "medium", "high", "xhigh", "max"];

/// Version précise demandée pour chaque réglage. L'alias seul suit la version du CLI installé : le 2.1.319 lit
/// « sonnet » comme 5.5 et « opus » comme 5.5. À garder égal à `EXPECTED_MODELS` (settings/models.ts).
const PINNED_MODELS: [(&str, &str); 3] =
    [("haiku", "claude-haiku-5-5"), ("sonnet", "claude-sonnet-5-6"), ("opus", "claude-opus-5-6")];

/// Autres fournisseurs que l'API d'Anthropic : leurs identifiants diffèrent, l'alias les laisse choisir.
const THIRD_PARTY: [&str; 4] =
    ["CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY", "CLAUDE_CODE_USE_MANTLE"];

/// Valeur de `--model` : la version précise, sauf si l'utilisateur a réglé l'alias lui-même ou passe par un autre fournisseur.
fn model_id(alias: &str, env: impl Fn(&str) -> Option<String>) -> String {
    let set = |k: &str| env(k).is_some_and(|v| !v.trim().is_empty());
    let own = set(&format!("ANTHROPIC_DEFAULT_{}_MODEL", alias.to_uppercase())) || THIRD_PARTY.iter().any(|k| set(k));
    match PINNED_MODELS.iter().find(|(a, _)| *a == alias) {
        Some((_, id)) if !own => (*id).into(),
        _ => alias.into(),
    }
}

/// Bloc `env` des réglages de Claude Code : ses variables comptent autant que celles du système.
fn settings_env(json: &str, key: &str) -> Option<String> {
    let v: serde_json::Value = serde_json::from_str(json).ok()?;
    v["env"][key].as_str().map(str::to_string)
}

fn user_env(key: &str) -> Option<String> {
    std::env::var(key).ok().or_else(|| {
        let dir = std::env::var_os("CLAUDE_CONFIG_DIR").map(PathBuf::from).or_else(|| {
            std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(|h| PathBuf::from(h).join(".claude"))
        })?;
        settings_env(&std::fs::read_to_string(dir.join("settings.json")).ok()?, key)
    })
}

/// Le compte, le fournisseur ou le CLI refuse la version demandée (404, ou message qui met le modèle en cause).
fn model_refused(stdout: &str) -> bool {
    let v: serde_json::Value = serde_json::from_str(stdout.trim()).unwrap_or_default();
    let text = v["result"].as_str().unwrap_or_default().to_lowercase();
    v["is_error"].as_bool() == Some(true)
        && match v["api_error_status"].as_u64() {
            Some(404) => true,
            Some(400) => text.contains("model"),
            _ => text.contains("issue with the selected model"),
        }
}

/// Arguments du CLI : un seul tour, JSON validé par schéma, aucun outil ni MCP, pas de session sauvegardée.
pub fn build_args(route: &Route, prompt_file: &Path, json_schema: &str) -> Result<Vec<String>, String> {
    if !ALLOWED_MODELS.contains(&route.model.as_str()) {
        return Err(format!("modèle inconnu : {}", route.model));
    }
    if !ALLOWED_EFFORTS.contains(&route.effort.as_str()) {
        return Err(format!("effort inconnu : {}", route.effort));
    }
    Ok(vec![
        "-p".into(),
        "--model".into(),
        model_id(&route.model, user_env),
        "--effort".into(),
        route.effort.clone(),
        "--output-format".into(),
        "json".into(),
        "--json-schema".into(),
        json_schema.into(),
        "--tools".into(),
        "".into(),
        "--strict-mcp-config".into(),
        "--no-session-persistence".into(),
        "--system-prompt-file".into(),
        prompt_file.to_string_lossy().into_owned(),
    ])
}

const MAX_DOMAINS: usize = 40;

/// Donne les deux seuls outils web à un appel, la lecture étant limitée aux hôtes listés.
/// `dontAsk` refuse tout le reste au lieu d'attendre une confirmation que personne ne verrait, et aucun fichier
/// de réglages n'est chargé, sinon une règle `WebFetch` large de l'utilisateur élargirait la liste.
pub fn use_web(args: &mut Vec<String>, domains: &[String]) -> Result<(), String> {
    let is_host = |d: &str| {
        d.contains('.') && !d.starts_with('.') && !d.ends_with('.')
            && d.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '.' || c == '-')
    };
    if domains.is_empty() || domains.len() > MAX_DOMAINS || !domains.iter().all(|d| is_host(d)) {
        return Err("liste de domaines invalide".into());
    }
    if let Some(i) = args.iter().position(|a| a == "--tools") {
        args[i + 1] = "WebSearch,WebFetch".into();
    }
    args.extend(["--setting-sources".into(), "".into(), "--permission-mode".into(), "dontAsk".into(), "--allowedTools".into(), "WebSearch".into()]);
    args.extend(domains.iter().map(|d| format!("WebFetch(domain:{d})")));
    Ok(())
}

/// Entrée et sortie ligne par ligne, seule façon de joindre des images à `claude -p`.
pub fn use_stream_json(args: &mut Vec<String>) {
    if let Some(i) = args.iter().position(|a| a == "--output-format") {
        args[i + 1] = "stream-json".into();
    }
    args.extend(["--input-format".into(), "stream-json".into(), "--verbose".into()]);
}

/// Cherche l'exécutable dans le PATH (claude.exe, ou claude.cmd pour une installation npm).
pub fn find_claude(path_var: &str) -> Option<PathBuf> {
    let names: &[&str] = if cfg!(windows) { &["claude.exe", "claude.cmd"] } else { &["claude"] };
    std::env::split_paths(path_var)
        .flat_map(|dir| names.iter().map(move |n| dir.join(n)))
        .find(|p| p.is_file())
}

fn looks_rate_limited(text: &str) -> bool {
    let t = text.to_lowercase();
    t.contains("usage limit")
        || t.contains("limit reached")
        || t.contains("rate limit")
        // Messages réels du CLI 2.1.355 : « You've hit your 5-hour limit », « weekly limit », « Opus limit ».
        || (t.contains("hit your") && t.contains("limit"))
}

/// Codes fiables renvoyés par le CLI quand l'abonnement est épuisé (HTTP 429, `usage_limit_reached`).
fn is_rate_limit_payload(v: &serde_json::Value) -> bool {
    v["api_error_status"].as_u64() == Some(429)
        || v["api_error"].as_str() == Some("usage_limit_reached")
        || v["api_error_type"].as_str() == Some("rate_limit_error")
}

/// Convertit un nombre de jours depuis 1970-01-01 en (année, mois, jour) (algorithme de H. Hinnant).
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (yoe + era * 400 + i64::from(m <= 2), m, d)
}

/// Lit « resets 5:28pm (UTC) » et renvoie la prochaine occurrence en ISO 8601.
/// Seul le fuseau UTC est interprété ; sinon `None` et la file applique son délai croissant.
pub fn parse_reset(text: &str, now_secs: u64) -> Option<String> {
    let t = text.to_lowercase();
    let rest = &t[t.find("resets ")? + 7..];
    if !rest.contains("(utc)") {
        return None;
    }
    let time = rest.split_whitespace().next()?;
    let (clock, pm) = if let Some(c) = time.strip_suffix("pm") {
        (c, true)
    } else {
        (time.strip_suffix("am")?, false)
    };
    let (h, m) = match clock.split_once(':') {
        Some((h, m)) => (h.parse::<u64>().ok()?, m.parse::<u64>().ok()?),
        None => (clock.parse::<u64>().ok()?, 0),
    };
    if !(1..=12).contains(&h) || m > 59 {
        return None;
    }
    let hour = (h % 12) + if pm { 12 } else { 0 };
    let day = now_secs / 86_400;
    let mut target = day * 86_400 + hour * 3600 + m * 60;
    if target <= now_secs {
        target += 86_400;
    }
    let (y, mo, d) = civil_from_days((target / 86_400) as i64);
    let sod = target % 86_400;
    Some(format!("{y:04}-{mo:02}-{d:02}T{:02}:{:02}:00Z", sod / 3600, (sod % 3600) / 60))
}

fn now_secs() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// Lit le résultat `--output-format json` du CLI.
pub fn parse_cli_output(stdout: &str, stderr: &str) -> LlmCallResult {
    parse_cli_output_at(stdout, stderr, now_secs())
}

pub fn parse_cli_output_at(stdout: &str, stderr: &str, now: u64) -> LlmCallResult {
    let v: serde_json::Value = match serde_json::from_str(stdout.trim()) {
        Ok(v) => v,
        Err(_) => {
            let msg = if stderr.trim().is_empty() { stdout } else { stderr };
            let error = if looks_rate_limited(msg) { "rate_limited" } else { "cli_error" };
            let msg = if msg.trim().is_empty() { "Claude Code n’a rien renvoyé" } else { msg.trim() };
            return LlmCallResult::Err { error: format!("{error}: {msg}"), resume_at: parse_reset(msg, now) };
        }
    };
    let text = v["result"].as_str().unwrap_or_default();
    if v["is_error"].as_bool().unwrap_or(false) {
        if is_rate_limit_payload(&v) || looks_rate_limited(text) {
            return LlmCallResult::Err { error: format!("rate_limited: {text}"), resume_at: parse_reset(text, now) };
        }
        let errors = v["errors"]
            .as_array()
            .map(|a| a.iter().filter_map(|e| e.as_str()).collect::<Vec<_>>().join(" ; "))
            .unwrap_or_default();
        let detail = [text, errors.as_str(), v["subtype"].as_str().unwrap_or_default()]
            .into_iter()
            .find(|s| !s.trim().is_empty())
            .unwrap_or("erreur inconnue de Claude Code");
        // Le CLI a déjà relancé plusieurs fois en interne : la sortie ne respecte pas le schéma.
        let schema = v["terminal_reason"].as_str() == Some("structured_output_retry_exhausted")
            || v["subtype"].as_str().is_some_and(|s| s.contains("structured_output"));
        let error = if schema { "invalid_schema" } else { "cli_error" };
        return LlmCallResult::Err { error: format!("{error}: {detail}"), resume_at: None };
    }
    let raw = match &v["structured_output"] {
        serde_json::Value::Null => text.to_string(),
        s => s.to_string(),
    };
    let u = &v["usage"];
    let n = |k: &str| u[k].as_u64().unwrap_or(0);
    LlmCallResult::Ok {
        raw,
        usage: Usage {
            input_tokens: n("input_tokens") + n("cache_creation_input_tokens"),
            output_tokens: n("output_tokens"),
            cache_read_tokens: n("cache_read_input_tokens"),
            duration_ms: v["duration_ms"].as_u64().unwrap_or(0),
            model: main_model(&v["modelUsage"]),
        },
    }
}

/// Modèle qui a produit le plus de texte : la lecture d'une page web en sollicite un second, plus petit.
fn main_model(usage: &serde_json::Value) -> Option<String> {
    usage.as_object()?.iter().max_by_key(|(_, u)| u["outputTokens"].as_u64().unwrap_or(0)).map(|(m, _)| m.clone())
}

static COUNTER: AtomicU64 = AtomicU64::new(0);

/// Dossier temporaire vide, supprimé à la fin de l'appel.
struct TempDir(PathBuf);
impl TempDir {
    fn new() -> std::io::Result<Self> {
        let n = COUNTER.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("bbl-{}-{n}", std::process::id()));
        std::fs::create_dir_all(&dir)?;
        Ok(Self(dir))
    }
}
impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn base_command(bin: &Path, cwd: &Path) -> Command {
    let mut cmd = Command::new(bin);
    cmd.current_dir(cwd)
        .env("CLAUDE_CODE_DISABLE_CLAUDE_MDS", "1")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    cmd
}

pub fn status() -> ClaudeStatus {
    let Some(bin) = find_claude(&std::env::var("PATH").unwrap_or_default()) else {
        return ClaudeStatus { installed: false, version: None, logged_in: false, auth_method: None, api_key_in_env: api_key_in_env() };
    };
    let cwd = std::env::temp_dir();
    let run = |args: &[&str]| base_command(&bin, &cwd).stdin(Stdio::null()).args(args).output().ok();
    let version = run(&["--version"])
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string());
    // `claude auth status` renvoie la méthode de connexion sans exposer de jeton.
    let (logged_in, auth_method) = run(&["auth", "status", "--json"])
        .map(|o| parse_auth_status(&String::from_utf8_lossy(&o.stdout)))
        .unwrap_or((false, None));
    ClaudeStatus { installed: true, version, logged_in, auth_method, api_key_in_env: api_key_in_env() }
}

pub fn call(args: LlmCallArgs) -> LlmCallResult {
    let err = |e: String| LlmCallResult::Err { error: format!("cli_error: {e}"), resume_at: None };
    let Some(bin) = find_claude(&std::env::var("PATH").unwrap_or_default()) else {
        return err("Claude Code introuvable".into());
    };
    let tmp = match TempDir::new() {
        Ok(t) => t,
        Err(e) => return err(e.to_string()),
    };
    let prompt_file = tmp.0.join("system.md");
    if let Err(e) = std::fs::write(&prompt_file, &args.system_prompt) {
        return err(e.to_string());
    }
    let mut cli_args = match build_args(&args.route, &prompt_file, &args.json_schema) {
        Ok(a) => a,
        Err(e) => return err(e),
    };
    if let Some(domains) = &args.web_domains {
        if let Err(e) = use_web(&mut cli_args, domains) {
            return err(e);
        }
    }
    let stdin_data = if args.images.is_empty() {
        args.input
    } else {
        use_stream_json(&mut cli_args);
        match image_message(&args.input, &args.images) {
            Ok(m) => m,
            Err(e) => return err(e),
        }
    };
    // Inscrit avant de lancer : une fermeture voit l'appel, ou l'appel voit la fermeture.
    let cancel = Arc::new(AtomicBool::new(false));
    running().lock().unwrap().insert(args.call_id.clone(), cancel.clone());
    let cancelled = || LlmCallResult::Err { error: "cancelled: appel annulé".into(), resume_at: None };
    let streamed = !args.images.is_empty();
    let result = loop {
        let mut child = match base_command(&bin, &tmp.0).args(&cli_args).spawn() {
            Ok(c) if !closing() => c,
            Ok(mut c) => {
                stop(&mut c);
                break Err(Stop::Cancelled);
            }
            Err(e) => break Err(Stop::Failed(e.to_string())),
        };
        // Dans un fil à part : une entrée lourde (images) ne doit pas bloquer la lecture des sorties ni l'annulation.
        if let Some(mut stdin) = child.stdin.take() {
            let data = stdin_data.clone();
            std::thread::spawn(move || {
                let _ = stdin.write_all(data.as_bytes());
            });
        }
        let result = wait_with_timeout(child, CALL_TIMEOUT, &cancel)
            .map(|(out, errs)| (if streamed { result_line(&out).to_string() } else { out }, errs));
        // Version précise refusée : une seule relance avec l'alias. L'écran Réglages montre le modèle qui a répondu.
        match &result {
            Ok((out, _)) if model_refused(out) && use_alias(&mut cli_args, &args.route.model) => continue,
            _ => break result,
        }
    };
    running().lock().unwrap().remove(&args.call_id);
    match result {
        Ok((stdout, stderr)) => parse_cli_output(&stdout, &stderr),
        Err(Stop::Cancelled) => cancelled(),
        Err(Stop::Failed(e)) => err(e),
    }
}

/// Remplace la version précise par l'alias ; faux si c'était déjà l'alias.
fn use_alias(args: &mut [String], alias: &str) -> bool {
    match args.iter().position(|a| a == "--model") {
        Some(i) if args[i + 1] != alias => {
            args[i + 1] = alias.into();
            true
        }
        _ => false,
    }
}

/// Appels en cours, par identifiant, avec leur drapeau d'annulation.
fn running() -> &'static Mutex<HashMap<String, Arc<AtomicBool>>> {
    static RUNNING: OnceLock<Mutex<HashMap<String, Arc<AtomicBool>>>> = OnceLock::new();
    RUNNING.get_or_init(Default::default)
}

/// Demande l'arrêt d'un appel ; false s'il est déjà terminé ou inconnu.
pub fn cancel(call_id: &str) -> bool {
    match running().lock().unwrap().get(call_id) {
        Some(flag) => {
            flag.store(true, Ordering::Relaxed);
            true
        }
        None => false,
    }
}

/// Vrai tant qu'un appel à Claude est en cours.
pub fn busy() -> bool {
    !running().lock().unwrap().is_empty()
}

static CLOSING: AtomicBool = AtomicBool::new(false);

/// L'app est en train de se fermer : plus aucun résultat ne doit revenir à la webview.
pub fn closing() -> bool {
    CLOSING.load(Ordering::SeqCst)
}

/// Fermeture : arrête tous les appels et attend (au plus `max`) que leurs processus soient tués.
/// Sans cela, sous Windows, Claude Code continuerait seul et userait l'abonnement pour un résultat jeté.
pub fn stop_all(max: Duration) {
    CLOSING.store(true, Ordering::SeqCst);
    running().lock().unwrap().values().for_each(|flag| flag.store(true, Ordering::Relaxed));
    let deadline = Instant::now() + max;
    while busy() && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(50));
    }
}

/// Arrête le processus et, sous Windows, ses enfants : avec une installation npm, `claude.cmd` lance node.
fn stop(child: &mut Child) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let root = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into());
        let _ = Command::new(Path::new(&root).join("System32").join("taskkill.exe"))
            .args(["/T", "/F", "/PID", &child.id().to_string()])
            .creation_flags(0x0800_0000)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
    let _ = child.kill();
    let _ = child.wait();
}

#[derive(Debug, PartialEq)]
pub enum Stop {
    Cancelled,
    Failed(String),
}

/// Délai maximal d'un appel : au-delà, le processus est arrêté et l'appel échoue proprement.
pub const CALL_TIMEOUT: Duration = Duration::from_secs(10 * 60);

/// Attend la fin du processus en lisant ses sorties dans des fils séparés (pas de blocage sur un tube plein).
pub fn wait_with_timeout(mut child: Child, timeout: Duration, cancel: &AtomicBool) -> Result<(String, String), Stop> {
    let read = |pipe: Option<Box<dyn Read + Send>>| {
        std::thread::spawn(move || {
            let mut buf = Vec::new();
            if let Some(mut p) = pipe {
                let _ = p.read_to_end(&mut buf);
            }
            String::from_utf8_lossy(&buf).into_owned()
        })
    };
    let out = read(child.stdout.take().map(|p| Box::new(p) as Box<dyn Read + Send>));
    let errs = read(child.stderr.take().map(|p| Box::new(p) as Box<dyn Read + Send>));
    let deadline = Instant::now() + timeout;
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if cancel.load(Ordering::Relaxed) => {
                stop(&mut child);
                return Err(Stop::Cancelled);
            }
            Ok(None) if Instant::now() >= deadline => {
                stop(&mut child);
                return Err(Stop::Failed(format!("délai dépassé ({} s), appel arrêté", timeout.as_secs())));
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(100)),
            Err(e) => return Err(Stop::Failed(e.to_string())),
        }
    }
    Ok((out.join().unwrap_or_default(), errs.join().unwrap_or_default()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn args_sans_outils_ni_session() {
        let r = Route { model: "sonnet".into(), effort: "low".into() };
        let a = build_args(&r, Path::new("p.md"), "{}").unwrap();
        assert!(a.windows(2).any(|w| w[0] == "--tools" && w[1].is_empty()));
        assert!(a.contains(&"--no-session-persistence".to_string()));
        assert!(build_args(&Route { model: "gpt".into(), effort: "low".into() }, Path::new("p"), "{}").is_err());
    }

    #[test]
    fn images_dans_le_message_sans_donner_d_outil() {
        let r = Route { model: "sonnet".into(), effort: "low".into() };
        let mut a = build_args(&r, Path::new("p.md"), "{}").unwrap();
        use_stream_json(&mut a);
        assert!(a.windows(2).any(|w| w[0] == "--output-format" && w[1] == "stream-json"));
        assert!(a.windows(2).any(|w| w[0] == "--input-format" && w[1] == "stream-json"));
        assert!(a.windows(2).any(|w| w[0] == "--tools" && w[1].is_empty()));
        let png = Image { media_type: "image/png".into(), data: "aGk=".into() };
        let line = image_message("Lis \"ceci\"\nstp", &[png.clone()]).unwrap();
        assert_eq!(line.trim_end().lines().count(), 1);
        let v: serde_json::Value = serde_json::from_str(&line).unwrap();
        assert_eq!(v["message"]["content"][0]["text"], "Lis \"ceci\"\nstp");
        assert_eq!(v["message"]["content"][1]["source"]["data"], "aGk=");
        assert!(image_message("x", &[Image { media_type: "text/html".into(), data: String::new() }]).is_err());
        assert!(image_message("x", &vec![png; 21]).is_err());
    }

    #[test]
    fn web_limite_aux_deux_outils_et_aux_hotes_listes() {
        let r = Route { model: "sonnet".into(), effort: "low".into() };
        let mut a = build_args(&r, Path::new("p.md"), "{}").unwrap();
        use_web(&mut a, &["docs.mistral.ai".into()]).unwrap();
        assert!(a.windows(2).any(|w| w[0] == "--tools" && w[1] == "WebSearch,WebFetch"));
        assert!(a.windows(2).any(|w| w[0] == "--permission-mode" && w[1] == "dontAsk"));
        assert_eq!(a[a.len() - 2..], ["WebSearch".to_string(), "WebFetch(domain:docs.mistral.ai)".to_string()]);
        assert!(a.windows(2).any(|w| w[0] == "--setting-sources" && w[1].is_empty()));
        for bad in ["*", "*.com", "a.com) Bash(*", "localhost", "A.com", ".com"] {
            assert!(use_web(&mut a.clone(), &[bad.into()]).is_err(), "{bad}");
        }
        assert!(use_web(&mut a, &[]).is_err());
    }

    #[test]
    fn demande_la_version_precise_sauf_reglage_de_l_utilisateur() {
        let none = |_: &str| None;
        assert_eq!(model_id("sonnet", none), "claude-sonnet-5-6");
        assert_eq!(model_id("opus", none), "claude-opus-5-6");
        assert_eq!(model_id("haiku", none), "claude-haiku-5-5");
        let pinned = |k: &str| (k == "ANTHROPIC_DEFAULT_SONNET_MODEL").then(|| "x".to_string());
        assert_eq!(model_id("sonnet", pinned), "sonnet");
        assert_eq!(model_id("opus", pinned), "claude-opus-5-6");
        let bedrock = |k: &str| (k == "CLAUDE_CODE_USE_BEDROCK").then(|| "1".to_string());
        assert_eq!(model_id("opus", bedrock), "opus");
    }

    #[test]
    fn version_refusee_relance_une_fois_avec_l_alias() {
        assert!(model_refused(r#"{"is_error":true,"api_error_status":404,"result":""}"#));
        assert!(model_refused(r#"{"is_error":true,"result":"There's an issue with the selected model (x)."}"#));
        assert!(model_refused(r#"{"is_error":true,"api_error_status":400,"result":"The provided model identifier is invalid."}"#));
        assert!(!model_refused(r#"{"is_error":true,"api_error_status":400,"result":"prompt is too long"}"#));
        assert!(!model_refused(r#"{"is_error":true,"api_error_status":429,"result":"Opus model limit"}"#));
        assert_eq!(settings_env(r#"{"env":{"CLAUDE_CODE_USE_VERTEX":"1"}}"#, "CLAUDE_CODE_USE_VERTEX").as_deref(), Some("1"));
        assert_eq!(settings_env("{}", "CLAUDE_CODE_USE_VERTEX"), None);
        assert!(!model_refused(r#"{"is_error":false,"result":"issue with the selected model"}"#));
        let mut a = vec!["--model".to_string(), "claude-sonnet-5-6".to_string()];
        assert!(use_alias(&mut a, "sonnet"));
        assert_eq!(a[1], "sonnet");
        assert!(!use_alias(&mut a, "sonnet"));
    }

    #[test]
    fn le_modele_retenu_est_celui_qui_a_ecrit_le_plus() {
        let u = serde_json::json!({ "claude-haiku-5-5": { "outputTokens": 30 }, "claude-sonnet-5-6": { "outputTokens": 400 } });
        assert_eq!(main_model(&u).as_deref(), Some("claude-sonnet-5-6"));
    }

    #[test]
    fn lit_le_resultat_dans_une_sortie_stream_json() {
        let out = "{\"type\":\"system\"}\n{\"type\":\"result\",\"is_error\":false,\"result\":\"ok\"}\n";
        assert!(matches!(parse_cli_output(result_line(out), ""), LlmCallResult::Ok { raw, .. } if raw == "ok"));
        assert_eq!(result_line("panne"), "panne");
    }

    #[test]
    fn efforts_du_contrat_acceptes() {
        for effort in ["low", "medium", "high", "xhigh", "max"] {
            let a = build_args(&Route { model: "opus".into(), effort: effort.into() }, Path::new("p"), "{}").unwrap();
            assert!(a.windows(2).any(|w| w[0] == "--effort" && w[1] == effort));
        }
        assert!(build_args(&Route { model: "opus".into(), effort: "ultra".into() }, Path::new("p"), "{}").is_err());
    }

    #[test]
    fn lit_la_sortie_structuree_et_l_usage() {
        let out = r#"{"type":"result","is_error":false,"duration_ms":1200,"result":"","structured_output":{"a":1},
            "usage":{"input_tokens":10,"cache_creation_input_tokens":5,"cache_read_input_tokens":90,"output_tokens":20}}"#;
        let expected = LlmCallResult::Ok {
            raw: r#"{"a":1}"#.into(),
            usage: Usage { input_tokens: 15, output_tokens: 20, cache_read_tokens: 90, duration_ms: 1200, model: None },
        };
        assert_eq!(parse_cli_output(out, ""), expected);
    }

    #[test]
    fn detecte_la_limite_d_abonnement() {
        let out = r#"{"type":"result","is_error":true,"result":"Claude usage limit reached. Your limit will reset at 5pm"}"#;
        match parse_cli_output(out, "") {
            LlmCallResult::Err { error, .. } => assert!(error.starts_with("rate_limited")),
            other => panic!("{other:?}"),
        }
        match parse_cli_output("", "spawn failed") {
            LlmCallResult::Err { error, .. } => assert!(error.starts_with("cli_error")),
            other => panic!("{other:?}"),
        }
    }

    // Sorties réelles du CLI 2.1.355 face à un faux serveur (audit du 22 déc.).
    const NOW: u64 = 1_766_480_400; // 2025-12-23T09:00:00Z

    #[test]
    fn vraies_limites_5h_hebdo_opus_avec_heure_de_reprise() {
        for f in [
            include_str!("../fixtures/cli/out-limit5.json"),
            include_str!("../fixtures/cli/out-limit7.json"),
            include_str!("../fixtures/cli/out-limito.json"),
        ] {
            match parse_cli_output_at(f, "", NOW) {
                LlmCallResult::Err { error, resume_at } => {
                    assert!(error.starts_with("rate_limited"), "{error}");
                    assert_eq!(resume_at.as_deref(), Some("2025-12-23T17:28:00Z"));
                }
                other => panic!("{other:?}"),
            }
        }
    }

    #[test]
    fn schema_epuise_donne_une_erreur_lisible() {
        match parse_cli_output_at(include_str!("../fixtures/cli/out-bad.json"), "", NOW) {
            LlmCallResult::Err { error, .. } => {
                assert!(error.starts_with("invalid_schema: "), "{error}");
                assert!(error.len() > "invalid_schema: ".len() + 5);
            }
            other => panic!("{other:?}"),
        }
        assert!(matches!(parse_cli_output_at(include_str!("../fixtures/cli/out-ok.json"), "", NOW), LlmCallResult::Ok { .. }));
    }

    #[test]
    fn heure_de_reprise() {
        assert_eq!(parse_reset("resets 5:28pm (UTC)", NOW).as_deref(), Some("2025-12-23T17:28:00Z"));
        // Heure déjà passée aujourd'hui : demain.
        assert_eq!(parse_reset("resets 8am (UTC)", NOW).as_deref(), Some("2025-12-24T08:00:00Z"));
        assert_eq!(parse_reset("resets 12am (UTC)", NOW).as_deref(), Some("2025-12-24T00:00:00Z"));
        // Fuseau non UTC : la file applique son délai croissant.
        assert_eq!(parse_reset("resets 5pm (Europe/Paris)", NOW), None);
        assert_eq!(parse_reset("pas d'heure", NOW), None);
    }

    #[cfg(unix)]
    #[test]
    fn delai_maximal_arrete_le_processus() {
        let child = Command::new("sleep").arg("5").stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().unwrap();
        let t = Instant::now();
        let r = wait_with_timeout(child, Duration::from_millis(300), &AtomicBool::new(false));
        assert!(matches!(r, Err(Stop::Failed(e)) if e.contains("délai dépassé")));
        assert!(t.elapsed() < Duration::from_secs(2));
    }

    #[cfg(unix)]
    #[test]
    fn annulation_arrete_le_processus() {
        let child = Command::new("sleep").arg("5").stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().unwrap();
        let flag = Arc::new(AtomicBool::new(false));
        running().lock().unwrap().insert("c1".into(), flag.clone());
        assert!(cancel("c1"));
        assert!(!cancel("inconnu"));
        let t = Instant::now();
        assert_eq!(wait_with_timeout(child, Duration::from_secs(10), &flag), Err(Stop::Cancelled));
        assert!(t.elapsed() < Duration::from_secs(2));
    }

    #[test]
    fn la_fermeture_arrete_les_appels_en_cours() {
        let child = Command::new("sleep").arg("20").stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().unwrap();
        let flag = Arc::new(AtomicBool::new(false));
        running().lock().unwrap().insert("fermeture".into(), flag.clone());
        assert!(busy());
        let call = std::thread::spawn(move || {
            let result = wait_with_timeout(child, CALL_TIMEOUT, &flag);
            running().lock().unwrap().remove("fermeture");
            result
        });
        let start = Instant::now();
        stop_all(Duration::from_secs(1));
        assert_eq!(call.join().unwrap(), Err(Stop::Cancelled));
        assert!(closing() && start.elapsed() < Duration::from_secs(10));
    }

    #[test]
    fn statut_de_connexion_lu_dans_le_json() {
        let none = r#"{"loggedIn": false, "authMethod": "none", "apiProvider": "firstParty"}"#;
        assert_eq!(parse_auth_status(none), (false, None));
        let pro = r#"{"loggedIn": true, "authMethod": "claude.ai"}"#;
        assert_eq!(parse_auth_status(pro), (true, Some("claude.ai".into())));
        assert_eq!(parse_auth_status("pas du json"), (false, None));
    }

    #[test]
    fn vrai_nom_du_modele_dans_l_usage() {
        match parse_cli_output_at(include_str!("../fixtures/cli/out-ok.json"), "", NOW) {
            LlmCallResult::Ok { usage, .. } => assert_eq!(usage.model.as_deref(), Some("claude-haiku-5-5")),
            other => panic!("{other:?}"),
        }
    }
}
