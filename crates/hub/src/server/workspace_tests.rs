use super::*;
use std::{fs, os::unix::fs::PermissionsExt, sync::Mutex as StdMutex};
use tokio::net::UnixListener;
use tower::ServiceExt;

async fn client(cfg: &Config, request: V) -> LocalResult<V> {
    let c = cfg.clone();
    tokio::task::spawn_blocking(move || exchange(&c, std::process::id(), request))
        .await
        .unwrap()
}

#[tokio::test]
async fn local_workspace_shares_terminal_guards_and_receipts_with_the_phone() {
    let root = tempfile::tempdir_in("/tmp").unwrap();
    let home = root.path();
    fs::set_permissions(home, fs::Permissions::from_mode(0o700)).unwrap();
    let cfg: Config = serde_json::from_value(json!({
        "format":2,"profile":"studio","bind":"100.80.10.20","port":8787,
        "bindMode":"auto","netbirdProfile":"Studio","desktopStatus":true,
        "tokenFile":home.join("access-token"),"runtime":home.join("agentpocket-hub"),
        "socket":home.join("fixture.sock"),"version":crate::VERSION,
        "networks":[{"profile":"demo","bind":"100.80.10.20","port":8787,"netbirdProfile":"Lab"}]
    }))
    .unwrap();
    cfg.validate().unwrap();
    let secret = Uuid::new_v4().simple().to_string();
    for (file, key) in [
        ("access-token", Uuid::new_v4().simple().to_string()),
        ("access-token.demo", secret.clone()),
    ] {
        fs::write(home.join(file), key).unwrap();
        fs::set_permissions(home.join(file), fs::Permissions::from_mode(0o600)).unwrap();
    }
    let selected = cfg
        .on_network(Some(&crate::Network {
            address: cfg.bind,
            connected: true,
            profile: Some("Lab".to_string()),
        }))
        .unwrap();
    let terminal = UnixListener::bind(cfg.socket.as_ref().unwrap()).unwrap();
    let state = Arc::new(StdMutex::new((
        "blocked",
        include_str!("../../../../protocol/fixtures/codex--terminal-input.txt").to_string(),
        vec![],
    )));
    let copy = state.clone();
    let rpc = tokio::spawn(async move {
        while let Ok((mut sock, _)) = terminal.accept().await {
            let mut line = String::new();
            BufReader::new(&mut sock)
                .read_line(&mut line)
                .await
                .unwrap();
            let request: V = serde_json::from_str(&line).unwrap();
            let result = {
                let mut data = copy.lock().unwrap();
                let term = json!({"address":"build/t1","created_ms":41,"pid":2,"foreground":{"pid":3},"status":{"state":data.0,"app":"codex"},"state":"live","turn":8,"status_ms":12});
                match request["method"].as_str().unwrap() {
                    "terminal.list" => {
                        json!({"terminals":[term],"machines":[{"name":"build","state":"connected"}]})
                    }
                    "rpc.discover" => json!({"methods":[]}),
                    "terminal.get" => term,
                    "terminal.read" => json!({"text":data.1}),
                    "terminal.send" | "terminal.keys" => {
                        data.2.push(request["params"].clone());
                        json!({"turn":9})
                    }
                    _ => panic!("unplanned RPC"),
                }
            };
            let line =
                json!({"jsonrpc":"2.0","id":request["id"],"result":result}).to_string() + "\n";
            sock.write_all(line.as_bytes()).await.unwrap()
        }
    });
    let (router, monitor) = endpoints(&selected).unwrap();
    let app = monitor.0.clone();
    let runner = tokio::spawn(async move { monitor.workspace().await });
    for _ in 0..100 {
        if home.join(SOCKET).exists() {
            break;
        }
        tokio::task::yield_now().await;
    }
    assert!(home.join(SOCKET).exists());
    assert!(!home.join(".ap.sock").exists());
    assert!(monitor::active(&cfg));
    assert!(exchange(&cfg, std::process::id() + 1, json!({"op":"list"})).is_err());
    assert!(client(&cfg, json!({"op":"keys","keys":["enter"]}))
        .await
        .is_err());
    let info = client(&cfg, json!({"op":"list"})).await.unwrap();
    assert!(info["ok"] == true && !info.to_string().contains(&secret));
    let a = &info["data"]["agents"][0];
    assert_eq!(a["pane_id"], "build/t1");
    let target = json!({"gateway_id":info["data"]["gateway_id"],"pane_id":a["pane_id"],"terminal_id":a["terminal_id"]});
    let screen = json!({"op":"screen","target":target});
    let mut stale = screen.clone();
    stale["target"]["gateway_id"] = "other".into();
    assert_eq!(client(&cfg, stale).await.unwrap()["code"], 409);
    let id = client(&cfg, screen.clone()).await.unwrap()["data"]["dialog"]["id"].clone();
    assert!(id.is_string());
    let previous = client(&cfg, json!({"op":"screen","target":target,"history":true}))
        .await
        .unwrap();
    assert!(previous["data"]["dialog"].is_null());
    assert!(app.last_client.lock().unwrap().is_none());
    let mut answer =
        json!({"op":"answer","target":target,"request_id":"desk-1","dialog_id":id,"option_id":"0"});
    let mut invalid = answer.clone();
    invalid["option_id"] = "2".into();
    assert_eq!(client(&cfg, invalid).await.unwrap()["code"], 400);
    let original = state.lock().unwrap().1.clone();
    state.lock().unwrap().1 = "A different request".to_owned();
    assert_eq!(client(&cfg, answer.clone()).await.unwrap()["code"], 409);
    state.lock().unwrap().1 = original;
    answer["request_id"] = "desk-2".into();
    let mut phone = target.clone();
    phone["request_id"] = "phone-1".into();
    phone["dialog_id"] = id;
    phone["option_id"] = "0".into();
    let call = Request::builder()
        .method("POST")
        .uri("/api/herdr/answer")
        .header("Authorization", format!("Bearer {secret}"))
        .header("Content-Type", "application/json")
        .body(Body::from(phone.to_string()))
        .unwrap();
    let (desktop, mobile) = tokio::join!(client(&cfg, answer.clone()), router.oneshot(call));
    let response = desktop.unwrap();
    let mobile_status = mobile.unwrap().status().as_u16();
    if response["ok"] == true {
        assert_eq!(response["data"]["submitted"], true);
        assert_eq!(mobile_status, 409);
    } else {
        assert_eq!(response["code"], 409);
        assert_eq!(mobile_status, 200);
    }
    // Even the losing attempt has a stable receipt. Replay cannot change
    // the no-longer-current dialog or send the keystroke a second time.
    assert_eq!(client(&cfg, answer).await.unwrap(), response);
    let reply = json!({"op":"reply","request_id":"draft-1","target":target,"text":"continue"});
    assert_eq!(client(&cfg, reply.clone()).await.unwrap()["code"], 409);
    state.lock().unwrap().0 = "idle";
    let mut stale_reply = reply.clone();
    stale_reply["target"]["gateway_id"] = "retired-network".into();
    assert_eq!(client(&cfg, stale_reply).await.unwrap()["code"], 409);
    let mut fresh = reply;
    fresh["request_id"] = "draft-2".into();
    assert_eq!(client(&cfg, fresh).await.unwrap()["ok"], true);
    {
        let log = &state.lock().unwrap().2;
        assert_eq!(log.len(), 2);
        assert_eq!(log[0]["keys"], json!(["y"]));
        assert_eq!(log[1]["terminal"], "build/t1");
        assert_eq!(log[1]["text"], "continue");
    }
    fs::write(&selected.token_file, Uuid::new_v4().simple().to_string()).unwrap();
    assert!(client(&cfg, screen).await.is_err());
    runner.abort();
    let _ = runner.await;
    assert!(!home.join(SOCKET).exists());
    assert!(!monitor::active(&cfg));
    rpc.abort()
}
