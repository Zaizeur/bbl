//! Pilotage du Claude Code CLI installé et connecté par l'utilisateur (abonnement Pro).
//! Le harness ne voit jamais de jeton : il lance le binaire non modifié et lit sa sortie JSON.

use serde::{Deserialize, Serialize};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};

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
    pub agent: String,
    pub route: Route,
    pub system_prompt: String,
    pub input: String,
    pub json_schema: String,
}

#[derive(Debug, Clone, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub cache_read_tokens: u64,
    pub duration_ms: u64,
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
}

const ALLOWED_MODELS: [&str; 3] = ["haiku", "sonnet", "opus"];
const ALLOWED_EFFORTS: [&str; 3] = ["low", "medium", "high"];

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
        route.model.clone(),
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

/// Cherche l'exécutable dans le PATH (claude.exe, ou claude.cmd pour une installation npm).
pub fn find_claude(path_var: &str) -> Option<PathBuf> {
    let names: &[&str] = if cfg!(windows) { &["claude.exe", "claude.cmd"] } else { &["claude"] };
    std::env::split_paths(path_var)
        .flat_map(|dir| names.iter().map(move |n| dir.join(n)))
        .find(|p| p.is_file())
}

fn looks_rate_limited(text: &str) -> bool {
    let t = text.to_lowercase();
    t.contains("usage limit") || t.contains("limit reached") || t.contains("rate limit")
}

/// Lit le résultat `--output-format json` du CLI.
pub fn parse_cli_output(stdout: &str, stderr: &str) -> LlmCallResult {
    let v: serde_json::Value = match serde_json::from_str(stdout.trim()) {
        Ok(v) => v,
        Err(_) => {
            let msg = if stderr.trim().is_empty() { stdout } else { stderr };
            let error = if looks_rate_limited(msg) { "rate_limited" } else { "cli_error" };
            return LlmCallResult::Err { error: format!("{error}: {}", msg.trim()), resume_at: None };
        }
    };
    let text = v["result"].as_str().unwrap_or_default();
    if v["is_error"].as_bool().unwrap_or(false) {
        let error = if looks_rate_limited(text) { "rate_limited" } else { "cli_error" };
        return LlmCallResult::Err { error: format!("{error}: {text}"), resume_at: None };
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
        },
    }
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
        return ClaudeStatus { installed: false, version: None, logged_in: false };
    };
    let cwd = std::env::temp_dir();
    let run = |args: &[&str]| base_command(&bin, &cwd).stdin(Stdio::null()).args(args).output().ok();
    let version = run(&["--version"])
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string());
    // `claude auth status` renvoie la méthode de connexion sans exposer de jeton.
    let logged_in = run(&["auth", "status"]).map(|o| o.status.success()).unwrap_or(false);
    ClaudeStatus { installed: true, version, logged_in }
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
    let cli_args = match build_args(&args.route, &prompt_file, &args.json_schema) {
        Ok(a) => a,
        Err(e) => return err(e),
    };
    let mut child = match base_command(&bin, &tmp.0).args(&cli_args).spawn() {
        Ok(c) => c,
        Err(e) => return err(e.to_string()),
    };
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(args.input.as_bytes());
    }
    match child.wait_with_output() {
        Ok(out) => parse_cli_output(&String::from_utf8_lossy(&out.stdout), &String::from_utf8_lossy(&out.stderr)),
        Err(e) => err(e.to_string()),
    }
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
    fn lit_la_sortie_structuree_et_l_usage() {
        let out = r#"{"type":"result","is_error":false,"duration_ms":1200,"result":"","structured_output":{"a":1},
            "usage":{"input_tokens":10,"cache_creation_input_tokens":5,"cache_read_input_tokens":90,"output_tokens":20}}"#;
        let expected = LlmCallResult::Ok {
            raw: r#"{"a":1}"#.into(),
            usage: Usage { input_tokens: 15, output_tokens: 20, cache_read_tokens: 90, duration_ms: 1200 },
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
}
