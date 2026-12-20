//! Clima atual e previsão pelo Open-Meteo (sem chave). Localização automática pelo IP
//! ou cidade escolhida pelo usuário (geocodificação do Open-Meteo). Cache de 15 min.
use serde::Serialize;
use serde_json::Value;
use std::sync::Mutex;
use std::time::{Duration, Instant};

#[derive(Serialize, Clone)]
pub struct Day {
    date: String,
    code: i64,
    max: f64,
    min: f64,
    rain: i64,
}

#[derive(Serialize, Clone)]
pub struct Weather {
    place: String,
    temp: f64,
    feels: f64,
    humidity: i64,
    wind: f64,
    code: i64,
    is_day: bool,
    days: Vec<Day>,
}

static CACHE: Mutex<Option<(String, Instant, Weather)>> = Mutex::new(None);
const TTL: Duration = Duration::from_secs(15 * 60);

fn http() -> Result<reqwest::Client, String> {
    reqwest::Client::builder().user_agent("WinSmartHome").timeout(Duration::from_secs(15)).build().map_err(|e| e.to_string())
}

async fn get_json(url: &str) -> Option<Value> {
    http().ok()?.get(url).send().await.ok()?.error_for_status().ok()?.json().await.ok()
}

/// Localização aproximada pelo IP público (dois serviços, sem chave).
async fn locate_ip() -> Result<(String, f64, f64), String> {
    if let Some(v) = get_json("https://ipwho.is/").await {
        if let (Some(lat), Some(lon)) = (v["latitude"].as_f64(), v["longitude"].as_f64()) {
            return Ok((v["city"].as_str().unwrap_or("").to_string(), lat, lon));
        }
    }
    if let Some(v) = get_json("https://ipapi.co/json/").await {
        if let (Some(lat), Some(lon)) = (v["latitude"].as_f64(), v["longitude"].as_f64()) {
            return Ok((v["city"].as_str().unwrap_or("").to_string(), lat, lon));
        }
    }
    crate::log::warn("weather", "Automatic location failed");
    Err(crate::i18n::t("rs.weatherNoLocation"))
}

async fn geocode(city: &str, lang: &str) -> Result<(String, f64, f64), String> {
    let url = reqwest::Url::parse_with_params("https://geocoding-api.open-meteo.com/v1/search", &[("name", city), ("count", "1"), ("language", lang), ("format", "json")]).map_err(|e| e.to_string())?;
    let v = get_json(url.as_str()).await.ok_or_else(|| crate::i18n::t("rs.weatherUnavailable"))?;
    let r = &v["results"][0];
    match (r["latitude"].as_f64(), r["longitude"].as_f64()) {
        (Some(lat), Some(lon)) => Ok((r["name"].as_str().unwrap_or(city).to_string(), lat, lon)),
        _ => {
            crate::log::warn("weather", "City not found");
            Err(crate::i18n::tf("rs.weatherCityNotFound", &[("city", &city)]))
        }
    }
}

/// Clima atual e próximos 3 dias. `city` vazio = automático. `lang` para o nome da cidade.
#[tauri::command]
pub async fn weather_get(city: String, lang: String) -> Result<Weather, String> {
    let key = city.trim().to_lowercase();
    if let Some((k, at, w)) = CACHE.lock().unwrap().as_ref() {
        if *k == key && at.elapsed() < TTL {
            crate::log::debug("weather", "Using cached weather");
            return Ok(w.clone());
        }
    }
    let t0 = Instant::now();
    crate::log::info("weather", if key.is_empty() { "Fetching weather (automatic location)".to_string() } else { "Fetching weather (manual city)".to_string() });
    let lang2: String = lang.chars().take(2).collect();
    let (place, lat, lon) = if key.is_empty() { locate_ip().await? } else { geocode(city.trim(), &lang2).await? };
    let url = format!(
        "https://api.open-meteo.com/v1/forecast?latitude={lat:.3}&longitude={lon:.3}&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,is_day&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=3"
    );
    let v = get_json(&url).await.ok_or_else(|| {
        crate::log::error("weather", "Open-Meteo unavailable");
        crate::i18n::t("rs.weatherUnavailable")
    })?;
    let c = &v["current"];
    let d = &v["daily"];
    let days = (0..3)
        .filter_map(|i| {
            Some(Day {
                date: d["time"][i].as_str()?.to_string(),
                code: d["weather_code"][i].as_i64().unwrap_or(0),
                max: d["temperature_2m_max"][i].as_f64()?,
                min: d["temperature_2m_min"][i].as_f64()?,
                rain: d["precipitation_probability_max"][i].as_i64().unwrap_or(0),
            })
        })
        .collect();
    let w = Weather {
        place,
        temp: c["temperature_2m"].as_f64().unwrap_or(0.0),
        feels: c["apparent_temperature"].as_f64().unwrap_or(0.0),
        humidity: c["relative_humidity_2m"].as_i64().unwrap_or(0),
        wind: c["wind_speed_10m"].as_f64().unwrap_or(0.0),
        code: c["weather_code"].as_i64().unwrap_or(0),
        is_day: c["is_day"].as_i64().unwrap_or(1) == 1,
        days,
    };
    crate::log::info("weather", format!("Weather updated in {} ms (code {}, {:.0} C)", t0.elapsed().as_millis(), w.code, w.temp));
    *CACHE.lock().unwrap() = Some((key, Instant::now(), w.clone()));
    Ok(w)
}
