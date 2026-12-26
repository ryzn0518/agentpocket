use super::*;
use serde_json::{json, Value};
use std::{
    fs,
    io::{BufRead, BufReader, Read, Write},
    net::{SocketAddr, TcpStream},
    os::unix::fs::PermissionsExt,
    sync::mpsc,
    thread,
};

fn get(addr: SocketAddr, token: &str) -> (u16, Value, TcpStream) {
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_secs(2)).unwrap();
    stream
        .set_read_timeout(Some(Duration::from_secs(3)))
        .unwrap();
    write!(stream,"GET /api/herdr/health HTTP/1.1\r\nHost: localhost\r\nAuthorization: Bearer {token}\r\nConnection: keep-alive\r\n\r\n").unwrap();
    let mut reader = BufReader::new(stream);
    let mut status = String::new();
    reader.read_line(&mut status).unwrap();
    let mut len = 0;
    loop {
        let mut line = String::new();
        assert!(reader.read_line(&mut line).unwrap() > 0);
        if line == "\r\n" {
            break;
        }
        if let Some(v) = line.to_ascii_lowercase().strip_prefix("content-length:") {
            len = v.trim().parse::<usize>().unwrap();
        }
    }
    let mut body = vec![0; len];
    reader.read_exact(&mut body).unwrap();
    (
        status.split_whitespace().nth(1).unwrap().parse().unwrap(),
        serde_json::from_slice(&body).unwrap(),
        reader.into_inner(),
    )
}

#[test]
fn same_process_rotates_credentials_and_retires_live_connections() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path();
    fs::set_permissions(dir, fs::Permissions::from_mode(0o700)).unwrap();
    let owner: Config = serde_json::from_value(json!({
        "format":2,"profile":"studio","bind":"100.80.10.20","port":8787,
        "bindMode":"auto","netbirdProfile":"Studio","desktopStatus":true,
        "tokenFile":dir.join("access-token"),"runtime":dir.join("hub"),
        "socket":dir.join("demo.sock"),"version":agentpocket_hub::VERSION,
        "networks":[{"profile":"lab","bind":"100.80.10.20","port":8787,"netbirdProfile":"Lab"}]
    }))
    .unwrap();
    let key_a = uuid::Uuid::new_v4().simple().to_string();
    let key_b = uuid::Uuid::new_v4().simple().to_string();
    for (file, key) in [("access-token", &key_a), ("access-token.lab", &key_b)] {
        fs::write(dir.join(file), key).unwrap();
        fs::set_permissions(dir.join(file), fs::Permissions::from_mode(0o600)).unwrap();
    }
    let mut addr = SocketAddr::from((Ipv4Addr::LOCALHOST, 0));
    let mut ids = std::collections::HashSet::new();
    for (profile, good, rejected) in [
        ("Studio", &key_a, &key_b),
        ("Lab", &key_b, &key_a),
        ("Studio", &key_a, &key_b),
    ] {
        let net = Network {
            profile: Some(profile.into()),
            address: owner.bind,
            connected: true,
        };
        let binding = owner.on_network(Some(&net)).unwrap();
        // Use a temporary loopback port for every generation. Never bind
        // a VPN address or open a real Herdr connection in this test.
        let listener = TcpListener::bind(addr).unwrap();
        addr = listener.local_addr().unwrap();
        let (ready, start) = mpsc::channel();
        let (stop, changed) = tokio::sync::oneshot::channel::<()>();
        let worker = thread::spawn(move || {
            serve(&binding, listener, async move {
                ready.send(()).unwrap();
                let _ = changed.await;
            })
        });
        start.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!(get(addr, rejected).0, 401);
        let (status, info, mut old) = get(addr, good);
        assert_eq!(status, 200);
        assert!(ids.insert(info["gateway_id"].as_str().unwrap().to_owned()));
        stop.send(()).unwrap();
        worker.join().unwrap().unwrap();
        assert!(matches!(old.read(&mut [0]), Ok(0)) || old.take_error().unwrap().is_some());
        assert!(!dir.join(".ap.sock").exists());
        assert!(!dir.join(".ap.ui").exists());
        let unknown = Network {
            profile: Some("Other".into()),
            ..net
        };
        assert!(resolve(&owner, Some(&unknown)).is_err());
        assert!(TcpStream::connect(addr).is_err());
    }
}

#[cfg(target_os = "macos")]
#[tokio::test]
async fn disconnected_workspace_is_local_and_releases_its_socket_when_config_changes() {
    use tokio::io::AsyncReadExt;
    let temp = tempfile::tempdir_in("/tmp").unwrap();
    let dir = temp.path();
    fs::set_permissions(dir, fs::Permissions::from_mode(0o700)).unwrap();
    let key = dir.join("access-token");
    fs::write(&key, uuid::Uuid::new_v4().simple().to_string()).unwrap();
    fs::set_permissions(&key, fs::Permissions::from_mode(0o600)).unwrap();
    let cfg: Config = serde_json::from_value(json!({
        "format":1,"profile":"studio","bind":"100.80.10.20","port":8787,
        "bindMode":"auto","netbirdProfile":"Studio","desktopStatus":true,
        "tokenFile":key,"runtime":dir.join("hub"),"socket":dir.join("demo.sock"),
        "netbirdCli":dir.join("absent"),"version":agentpocket_hub::VERSION
    }))
    .unwrap();
    let file = dir.join("config.json");
    let socket = dir.join(".ap.ui");
    let waiting = wait_with_workspace(&cfg, &file, Duration::from_millis(40));
    let probe = async {
        // join! polls the waiting future first. Change the fixture before
        // its first network check so this test never runs a real CLI.
        assert!(socket.exists());
        assert!(!dir.join(".ap.sock").exists());
        assert_eq!(
            fs::metadata(&socket).unwrap().permissions().mode() & 0o777,
            0o600
        );
        fs::write(&file, "changed").unwrap();
        let mut conn = tokio::net::UnixStream::connect(&socket).await.unwrap();
        let mut name = vec![0; conn.read_u8().await.unwrap() as usize];
        conn.read_exact(&mut name).await.unwrap();
        assert_eq!(name, b"studio");
    };
    let (done, ()) = tokio::time::timeout(Duration::from_secs(3), async {
        tokio::join!(biased; waiting,probe)
    })
    .await
    .unwrap();
    done.unwrap();
    assert!(!socket.exists());
    assert!(!dir.join(".ap.sock").exists());
}
