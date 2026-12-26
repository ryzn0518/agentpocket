// A long poll carries only a sequence hint. Never forward event payloads.
use super::*;
#[derive(Deserialize)]
pub(super) struct Cursor {
    #[serde(default)]
    cursor: String,
}
pub(super) async fn events(State(s): State<App>, Query(q): Query<Cursor>) -> R<Json<V>> {
    if q.cursor.len() > 16 || !q.cursor.bytes().all(|b| b.is_ascii_digit()) {
        return Err(BAD);
    }
    let _permit = s.events.try_acquire().map_err(|_| BUSY)?;
    let mut socket = UnixStream::connect(s.cfg.socket.as_ref().ok_or(STALE)?)
        .await
        .map_err(|_| DOWN)?;
    let id = Uuid::new_v4().to_string();
    let request = json!({"jsonrpc":"2.0","id":id,"method":"events.subscribe","params":{}});
    socket
        .write_all(format!("{request}\n").as_bytes())
        .await
        .map_err(|_| DOWN)?;
    let mut buf = BufReader::new(socket);
    let mut connected = false;
    let seq = timeout(Duration::from_secs(10), async {
        loop {
            let mut line = Vec::new();
            (&mut buf)
                .take(16 * 1024 * 1024)
                .read_until(b'\n', &mut line)
                .await
                .map_err(|_| DOWN)?;
            if line.last() != Some(&b'\n') {
                return Err(DOWN);
            }
            let v: V = serde_json::from_slice(&line).map_err(|_| DOWN)?;
            if v["jsonrpc"] != "2.0" || !v["error"].is_null() {
                return Err(DOWN);
            }
            let n = if !connected {
                if v["id"] != id
                    || !v["result"]["terminals"].is_array()
                    || !v["result"]["channel"].is_null()
                {
                    return Err(DOWN);
                }
                connected = true;
                &v["result"]["seq"]
            } else {
                if !v["id"].is_null()
                    || !matches!(v["method"].as_str(), Some("event" | "missed" | "heartbeat"))
                {
                    return Err(DOWN);
                }
                &v["params"]["seq"]
            };
            let cursor = n.as_u64().ok_or(DOWN)?.to_string();
            if cursor != q.cursor || v["method"] == "missed" {
                return Ok(cursor);
            }
        }
    })
    .await;
    let (cursor, changed) = match seq {
        Ok(x) => (x?, true),
        Err(_) if connected => (q.cursor, false),
        _ => return Err(DOWN),
    };
    Ok(Json(
        json!({"gateway_id":s.id,"changed":changed,"cursor":cursor,"connected":true}),
    ))
}
