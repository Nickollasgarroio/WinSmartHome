//! Textos do backend mostrados ao usuário, nos mesmos dicionários da interface (src/locales).
//! O idioma vem da interface (`set_ui_language`); faltando uma chave, vale o inglês. Logs não passam por aqui.
use serde_json::Value;
use std::collections::HashMap;
use std::sync::{OnceLock, RwLock};

const LOCALES: &[(&str, &str)] = &[
    ("en", include_str!("../../src/locales/en.json")),
    ("pt-BR", include_str!("../../src/locales/pt-BR.json")),
    ("es", include_str!("../../src/locales/es.json")),
    ("fr", include_str!("../../src/locales/fr.json")),
    ("de", include_str!("../../src/locales/de.json")),
    ("it", include_str!("../../src/locales/it.json")),
    ("ru", include_str!("../../src/locales/ru.json")),
    ("zh-CN", include_str!("../../src/locales/zh-CN.json")),
    ("ja", include_str!("../../src/locales/ja.json")),
];

type Dict = HashMap<String, String>;

fn dicts() -> &'static HashMap<&'static str, Dict> {
    static D: OnceLock<HashMap<&'static str, Dict>> = OnceLock::new();
    D.get_or_init(|| {
        LOCALES
            .iter()
            .map(|(code, raw)| {
                let v: Value = serde_json::from_str(raw).unwrap_or_default();
                let d = v.as_object().map(|o| o.iter().filter_map(|(k, v)| Some((k.clone(), v.as_str()?.to_string()))).collect()).unwrap_or_default();
                (*code, d)
            })
            .collect()
    })
}

static LANG: RwLock<String> = RwLock::new(String::new());

pub fn set_lang(lang: &str) {
    if dicts().contains_key(lang) {
        *LANG.write().unwrap() = lang.to_string();
    }
}

pub fn lang() -> String {
    let l = LANG.read().unwrap().clone();
    if l.is_empty() { "en".into() } else { l }
}

/// Nome do idioma atual em inglês, para instruções a modelos de IA.
pub fn lang_name() -> &'static str {
    match lang().as_str() {
        "pt-BR" => "Brazilian Portuguese",
        "es" => "Spanish",
        "fr" => "French",
        "de" => "German",
        "it" => "Italian",
        "ru" => "Russian",
        "zh-CN" => "Simplified Chinese",
        "ja" => "Japanese",
        _ => "English",
    }
}

/// Texto traduzido da chave.
pub fn t(key: &str) -> String {
    let d = dicts();
    d.get(lang().as_str()).and_then(|m| m.get(key)).or_else(|| d.get("en").and_then(|m| m.get(key))).cloned().unwrap_or_else(|| key.to_string())
}

/// Texto traduzido com `{nome}` trocado pelos valores.
pub fn tf(key: &str, vars: &[(&str, &dyn std::fmt::Display)]) -> String {
    let mut s = t(key);
    for (k, v) in vars {
        s = s.replace(&format!("{{{k}}}"), &v.to_string());
    }
    s
}

#[cfg(test)]
mod tests {
    #[test]
    fn every_locale_has_the_english_keys() {
        let d = super::dicts();
        let en = &d["en"];
        for (code, dict) in d {
            let missing: Vec<_> = en.keys().filter(|k| !dict.contains_key(*k)).collect();
            assert!(missing.is_empty(), "{code} sem {missing:?}");
        }
    }
}
