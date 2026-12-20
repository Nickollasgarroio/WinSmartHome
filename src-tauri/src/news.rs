//! Manchetes de feeds RSS ou Atom configuráveis, lidas como vieram (sem resumo por IA, para não inventar fatos).
use serde::Serialize;
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// Cache de 10 min por lista de feeds: a segunda pergunta responde na hora.
static CACHE: Mutex<Option<(String, Instant, Vec<Headline>)>> = Mutex::new(None);

#[derive(Serialize, Clone)]
pub struct Headline {
    title: String,
    source: String,
    link: String,
}

/// Texto entre `<tag ...>` e `</tag>`, sem CDATA e com entidades decodificadas.
fn tag(block: &str, name: &str) -> Option<String> {
    let start = block.find(&format!("<{name}"))?;
    let open_end = start + block[start..].find('>')? + 1;
    if block[start..open_end].ends_with("/>") {
        return None;
    }
    let close = open_end + block[open_end..].find(&format!("</{name}>"))?;
    let raw = block[open_end..close].trim();
    let raw = raw.strip_prefix("<![CDATA[").and_then(|r| r.strip_suffix("]]>")).unwrap_or(raw);
    Some(decode(raw).trim().to_string())
}

/// `href` do primeiro `<link .../>` (Atom).
fn atom_link(block: &str) -> Option<String> {
    let start = block.find("<link")?;
    let end = start + block[start..].find('>')?;
    let attrs = &block[start..end];
    let h = attrs.find("href=\"")? + 6;
    Some(decode(&attrs[h..h + attrs[h..].find('"')?]))
}

fn decode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(i) = rest.find('&') {
        out.push_str(&rest[..i]);
        rest = &rest[i..];
        let Some(semi) = rest.find(';').filter(|&n| n <= 10) else {
            out.push('&');
            rest = &rest[1..];
            continue;
        };
        let ent = &rest[1..semi];
        let ch = match ent {
            "amp" => Some('&'),
            "lt" => Some('<'),
            "gt" => Some('>'),
            "quot" => Some('"'),
            "apos" => Some('\''),
            "nbsp" => Some(' '),
            _ if ent.starts_with("#x") => u32::from_str_radix(&ent[2..], 16).ok().and_then(char::from_u32),
            _ if ent.starts_with('#') => ent[1..].parse().ok().and_then(char::from_u32),
            _ => None,
        };
        match ch {
            Some(c) => out.push(c),
            None => out.push_str(&rest[..=semi]),
        }
        rest = &rest[semi + 1..];
    }
    out.push_str(rest);
    // Algumas fontes mandam HTML dentro do título
    let mut plain = String::new();
    let mut in_tag = false;
    for c in out.chars() {
        match c {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => plain.push(c),
            _ => {}
        }
    }
    plain
}

fn parse(xml: &str, feed_url: &str) -> Vec<Headline> {
    let channel = tag(xml, "title").unwrap_or_else(|| feed_url.to_string());
    let marker = if xml.contains("<item") { "<item" } else { "<entry" };
    xml.split(marker)
        .skip(1)
        .filter_map(|block| {
            let title = tag(block, "title").filter(|t| !t.is_empty())?;
            let link = tag(block, "link").filter(|l| l.starts_with("http")).or_else(|| atom_link(block)).unwrap_or_default();
            let source = tag(block, "source").unwrap_or_else(|| channel.clone());
            // o Google Notícias repete a fonte no fim do título ("Manchete - G1")
            let title = title.strip_suffix(&format!(" - {source}")).map(str::to_string).unwrap_or(title);
            Some(Headline { title, source, link })
        })
        .collect()
}

/// Manchetes dos feeds, intercaladas entre as fontes, até `limit`.
#[tauri::command]
pub async fn news_headlines(feeds: Vec<String>, limit: usize) -> Result<Vec<Headline>, String> {
    let key = feeds.join("\n");
    if let Some((k, at, items)) = CACHE.lock().unwrap().as_ref() {
        if *k == key && at.elapsed() < Duration::from_secs(600) {
            crate::log::info("news", format!("Headlines from cache ({} items)", items.len()));
            return Ok(items.iter().take(limit).cloned().collect());
        }
    }
    let http = reqwest::Client::builder().user_agent("WinSmartHome").timeout(Duration::from_secs(8)).build().map_err(|e| e.to_string())?;
    let t0 = Instant::now();
    crate::log::info("news", format!("Fetching {} feed(s)", feeds.len()));
    // feeds em paralelo: o tempo total é o do feed mais lento, não a soma
    let tasks: Vec<_> = feeds.iter().filter(|u| u.starts_with("http")).cloned().map(|url| {
        let http = http.clone();
        tauri::async_runtime::spawn(async move {
            match http.get(&url).send().await.and_then(|r| r.error_for_status()) {
                Ok(res) => match res.text().await {
                    Ok(xml) => {
                        let items = parse(&xml, &url);
                        crate::log::info("news", format!("Feed read: {} items from {}", items.len(), reqwest::Url::parse(&url).ok().and_then(|u| u.host_str().map(String::from)).unwrap_or_default()));
                        Some(items)
                    }
                    Err(e) => { crate::log::warn("news", format!("Feed body failed: {e}")); None }
                },
                Err(e) => { crate::log::warn("news", format!("Feed failed: {}", e.status().map(|s| s.to_string()).unwrap_or_else(|| "connection".into()))); None }
            }
        })
    }).collect();
    let mut lists = Vec::new();
    for task in tasks {
        if let Ok(Some(items)) = task.await {
            lists.push(items);
        }
    }
    let mut out = Vec::new();
    let mut i = 0;
    while out.len() < limit && lists.iter().any(|l| i < l.len()) {
        for l in &lists {
            if let Some(h) = l.get(i) {
                if out.len() < limit {
                    out.push(h.clone());
                }
            }
        }
        i += 1;
    }
    if out.is_empty() {
        crate::log::warn("news", "No headlines found");
        return Err(crate::i18n::t("rs.newsUnavailable"));
    }
    crate::log::info("news", format!("{} headlines in {} ms", out.len(), t0.elapsed().as_millis()));
    *CACHE.lock().unwrap() = Some((key, Instant::now(), out.clone()));
    Ok(out)
}

#[cfg(test)]
mod tests {
    #[test]
    fn parses_rss_and_atom() {
        let rss = r#"<rss><channel><title>Feed</title><item><title><![CDATA[Chuva forte &amp; ventos]]></title><link>https://a.b/1</link><source url="x">G1</source></item></channel></rss>"#;
        let h = super::parse(rss, "u");
        assert_eq!(h[0].title, "Chuva forte & ventos");
        assert_eq!(h[0].source, "G1");
        let atom = r#"<feed><title>Atom</title><entry><title type="html">Caf&#233; &lt;b&gt;quente&lt;/b&gt;</title><link href="https://c.d/2"/></entry></feed>"#;
        let h = super::parse(atom, "u");
        assert_eq!(h[0].title, "Café quente");
        assert_eq!(h[0].link, "https://c.d/2");
    }
}
