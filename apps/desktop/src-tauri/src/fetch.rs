//! Téléchargement d'une page pour l'import (commande `http_fetch`). Seule sortie réseau de BBL avec les appels de Claude Code.

use serde::Serialize;
use std::time::Duration;

/// Taille maximale d'un corps téléchargé (au-delà, l'import est refusé).
pub const MAX_BODY: usize = 10 * 1024 * 1024;
pub const TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FetchResult {
    pub status: u16,
    pub body: String,
    pub final_url: String,
}

/// Seuls http et https sont acceptés (pas de file://, data:, etc.).
pub fn validate_url(url: &str) -> Result<reqwest::Url, String> {
    let u = reqwest::Url::parse(url.trim()).map_err(|_| format!("Adresse invalide : {url}"))?;
    match u.scheme() {
        "http" | "https" => Ok(u),
        s => Err(format!("Protocole non pris en charge : {s} (http ou https seulement)")),
    }
}

pub fn client() -> reqwest::Client {
    reqwest::Client::builder()
        .timeout(TIMEOUT)
        .redirect(reqwest::redirect::Policy::limited(10))
        .user_agent(concat!("BBL/", env!("CARGO_PKG_VERSION"), " (import manuel)"))
        .build()
        .expect("client HTTP")
}

pub async fn fetch(client: &reqwest::Client, url: &str, max_body: usize) -> Result<FetchResult, String> {
    let url = validate_url(url)?;
    let mut res = client.get(url).send().await.map_err(|e| {
        if e.is_timeout() {
            "Délai dépassé (30 s) en téléchargeant la page.".to_string()
        } else {
            format!("Téléchargement impossible : {e}")
        }
    })?;
    if res.content_length().is_some_and(|n| n as usize > max_body) {
        return Err(format!("Page trop lourde (plus de {} Mo).", max_body / (1024 * 1024)));
    }
    let status = res.status().as_u16();
    let final_url = res.url().to_string();
    let mut body = Vec::new();
    while let Some(chunk) = res.chunk().await.map_err(|e| format!("Lecture interrompue : {e}"))? {
        if body.len() + chunk.len() > max_body {
            return Err(format!("Page trop lourde (plus de {} Mo).", max_body / (1024 * 1024)));
        }
        body.extend_from_slice(&chunk);
    }
    Ok(FetchResult { status, body: String::from_utf8_lossy(&body).into_owned(), final_url })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    /// Petit serveur local : renvoie une redirection puis une page.
    fn serve(responses: Vec<String>) -> String {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = format!("http://{}", l.local_addr().unwrap());
        std::thread::spawn(move || {
            for r in responses {
                let (mut s, _) = l.accept().unwrap();
                let mut buf = [0u8; 2048];
                let _ = s.read(&mut buf);
                let _ = s.write_all(r.as_bytes());
            }
        });
        addr
    }

    #[test]
    fn refuse_les_protocoles_autres_que_http() {
        assert!(validate_url("https://www.anthropic.com/news").is_ok());
        assert!(validate_url("file:///etc/passwd").unwrap_err().contains("non pris en charge"));
        assert!(validate_url("pas une url").is_err());
    }

    #[tokio::test]
    async fn suit_la_redirection_et_rend_l_url_finale() {
        let page = "<h1>Bonjour</h1>";
        let addr = serve(vec![
            "HTTP/1.1 301 Moved\r\nLocation: /article\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".into(),
            format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{page}", page.len()),
        ]);
        let r = fetch(&client(), &format!("{addr}/court"), MAX_BODY).await.unwrap();
        assert_eq!(r, FetchResult { status: 200, body: page.into(), final_url: format!("{addr}/article") });
    }

    #[tokio::test]
    async fn refuse_une_page_trop_lourde() {
        let addr = serve(vec![format!("HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n{}", "x".repeat(2000))]);
        let e = fetch(&client(), &addr, 1000).await.unwrap_err();
        assert!(e.contains("trop lourde"), "{e}");
    }

    #[tokio::test]
    async fn decompresse_une_page_envoyee_en_gzip() {
        // « <rss>bonjour</rss> » compressé : des serveurs l'envoient ainsi même sans l'avoir demandé.
        let gz: [u8; 35] = [31, 139, 8, 0, 0, 0, 0, 0, 2, 255, 179, 41, 42, 46, 182, 75, 202, 207, 203, 202, 47, 45, 178, 209, 7, 113, 0, 58, 249, 5, 183, 18, 0, 0, 0];
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/flux.xml", l.local_addr().unwrap());
        std::thread::spawn(move || {
            let (mut s, _) = l.accept().unwrap();
            let _ = s.read(&mut [0u8; 2048]);
            let _ = s.write_all(format!("HTTP/1.1 200 OK\r\nContent-Encoding: gzip\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", gz.len()).as_bytes());
            let _ = s.write_all(&gz);
        });
        assert_eq!(fetch(&client(), &url, MAX_BODY).await.unwrap().body, "<rss>bonjour</rss>");
    }
}
