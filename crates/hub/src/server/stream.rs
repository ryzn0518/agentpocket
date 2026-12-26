//! NDJSON frames match apps/mobile/src/herdr/screenStream.ts. Offset units
//! are JavaScript UTF-16 code units. Never split a Unicode scalar in JSON.
use super::*;

fn patch(old: &str, new: &str) -> Option<V> {
    let mut head = 0;
    let mut at = 0;
    for (a, b) in old.chars().zip(new.chars()) {
        if a != b {
            break;
        }
        head += a.len_utf8();
        at += a.len_utf16();
    }
    let mut tail = 0;
    let mut common = at;
    for (a, b) in old[head..].chars().rev().zip(new[head..].chars().rev()) {
        if a != b {
            break;
        }
        tail += a.len_utf8();
        common += a.len_utf16();
    }
    if common < 64 {
        return None;
    }
    Some(json!({
        "at":at,
        "remove":old[head..old.len()-tail].encode_utf16().count(),
        "insert":&new[head..new.len()-tail]
    }))
}

pub(super) async fn screen_stream(State(s): State<App>, Query(v): Query<View>) -> R<Response> {
    if v.gateway_id.as_deref() != Some(s.id.as_str()) {
        return Err(STALE);
    }
    let t = v.target();
    let delay = if rex::block(&t.pane_id) { 1800 } else { 550 };
    let stream = async_stream::stream! {
        let Ok(_permit) = s.streams.try_acquire() else { return };
        let mut last = V::Null;
        let mut seq = 0u64;
        let mut sent = std::time::Instant::now();
        while let Ok(frame) = s.screen(&t,0).await {
            if frame != last {
                let mut line = frame.clone();
                if let (Some(before),Some(after)) = (last["text"].as_str(),frame["text"].as_str()) {
                    if let Some(diff) = patch(before,after) {
                        line.as_object_mut().unwrap().remove("text");
                        line["patch"] = diff;
                    }
                }
                last = frame;
                seq += 1;
                line["gateway_id"] = json!(s.id);
                line["pane_id"] = json!(t.pane_id);
                line["terminal_id"] = json!(t.terminal_id);
                line["seq"] = seq.into();
                let data = line.to_string();
                if data.len() > 2 * 1024 * 1024 { break; }
                yield Ok::<_,std::io::Error>(data + "\n");
                sent = std::time::Instant::now();
            } else if sent.elapsed().as_secs() >= 6 {
                yield Ok("\n".to_string());
                sent = std::time::Instant::now();
            }
            tokio::time::sleep(Duration::from_millis(delay)).await;
        }
    };
    Ok((
        [(header::CONTENT_TYPE, "application/x-ndjson")],
        Body::from_stream(stream),
    )
        .into_response())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn patches_reconstruct_unicode_and_redraws_on_the_phone() {
        let prefix = "行😀".repeat(32);
        let suffix = "末尾".repeat(32);
        for (a, b) in [
            ("🚲", "🚀"),
            ("进度 9%", "进度 10%"),
            ("abc", ""),
            ("", "💻"),
            ("same", "same"),
        ] {
            let old = format!("{prefix}{a}{suffix}");
            let new = format!("{prefix}{b}{suffix}");
            let diff = patch(&old, &new).unwrap();
            let mut units: Vec<_> = old.encode_utf16().collect();
            let start = diff["at"].as_u64().unwrap() as usize;
            let remove = diff["remove"].as_u64().unwrap() as usize;
            units.splice(
                start..start + remove,
                diff["insert"].as_str().unwrap().encode_utf16(),
            );
            assert_eq!(String::from_utf16(&units).unwrap(), new);
        }
        assert!(patch("foo", "bar").is_none());
        assert_eq!(
            patch(&prefix, &format!("{prefix}x")).unwrap(),
            json!({"at":96,"remove":0,"insert":"x"})
        );
    }
}
