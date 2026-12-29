//! Porta d'ingresso per Kotlin: `Core.call(comando, json)` restituisce `{"ok":…}` oppure `{"err":…}`.
//! Le chiamate bloccano: dal lato Kotlin partono sempre da un thread secondario.
use crate::{core, youtube, Shared};
use jni::{
    objects::{JClass, JString},
    sys::jstring,
    JNIEnv,
};
use serde_json::{json, Value};
use tauri::async_runtime::block_on;

fn run(cmd: &str, a: Value) -> Result<Value, String> {
    let text = |k: &str| a[k].as_str().unwrap_or_default().to_string();
    let data = text("data");
    let s: Shared = core::start(core::Dirs {
        config: data.clone().into(),
        cache: text("cache").into(),
        downloads: std::path::Path::new(&data).join("Musica"),
        music: Some(text("music")).filter(|m| !m.is_empty()).map(Into::into),
    })?;
    let to = |v: Result<Value, serde_json::Error>| v.map_err(|e| e.to_string());
    match cmd {
        "start" => Ok(json!({ "base": s.base, "token": s.token })),
        "settings" => {
            let c = s.settings.lock().unwrap();
            Ok(json!({ "ui": c.ui, "playlists": c.playlists }))
        }
        // dove leggere un brano di YouTube: il file scaricato, oppure il flusso
        "open" => {
            let id = text("id");
            if let Some(p) = s.downloaded(&id) {
                return Ok(json!({ "file": p }));
            }
            let label = block_on(s.prepare(&id, a["again"] == true))?;
            Ok(json!({ "url": format!("{}/yt?id={id}&t={}", s.base, s.token), "label": label }))
        }
        "library" => to(serde_json::to_value(s.scan())),
        "search" => to(serde_json::to_value(block_on(youtube::search(&s.rp, &text("query")))?)),
        "search_all" => to(serde_json::to_value(block_on(youtube::search_all(&s.rp, &text("query")))?)),
        "radio" => to(serde_json::to_value(block_on(youtube::radio(&s.rp, &text("id")))?)),
        "album" => to(serde_json::to_value(block_on(youtube::album(&s.rp, &text("id")))?)),
        "heard" => {
            let t: crate::Track = serde_json::from_value(a["track"].clone()).map_err(|e| e.to_string())?;
            s.heard_add(&t, a["plays"].as_u64().unwrap_or(0) as u32, a["secs"].as_u64().unwrap_or(0) as u32, &text("month"));
            Ok(Value::Null)
        }
        "heard_short" => Ok(s.heard_short(60)),
        "like" => s.like(a["track"].clone()).map(Value::from),
        "diagnose" => Ok(s.report.lock().unwrap().trim().into()),
        _ => Err(format!("comando sconosciuto: {cmd}")),
    }
}

#[no_mangle]
pub extern "system" fn Java_com_gabibbus_bibus_Core_call<'a>(mut env: JNIEnv<'a>, _: JClass<'a>, cmd: JString<'a>, arg: JString<'a>) -> jstring {
    let cmd: String = env.get_string(&cmd).map(Into::into).unwrap_or_default();
    let arg: String = env.get_string(&arg).map(Into::into).unwrap_or_default();
    let out = match run(&cmd, serde_json::from_str(&arg).unwrap_or_default()) {
        Ok(v) => json!({ "ok": v }),
        Err(e) => json!({ "err": e }),
    };
    env.new_string(out.to_string()).map(|s| s.into_raw()).unwrap_or(std::ptr::null_mut())
}
