//! The local Mac client uses the same Service (including the write lock,
//! dialog checks and request receipts) as the phone. No second TCP listener.
//! Keep the status-only .ap.sock protocol isolated from terminal contents.
use super::*;
use crate::Result as LocalResult;
use monitor::{Monitor, PrivateSocket};
use std::io::{Read, Write};

pub(super) const SOCKET: &str = ".ap.ui";
const UNAVAILABLE: &str = "工作台暂时无法连接，请检查 Hub 是否已启动并更新";
const LIMIT: usize = 96 * 1024;
const RESPONSE_LIMIT: usize = 8 * 1024 * 1024;
const PENDING: &str = "未确认操作结果，请先核对终端，勿重复提交";

#[cfg(test)]
#[path = "workspace_tests.rs"]
mod tests;

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Session {
    gateway_id: String,
    pane_id: String,
    terminal_id: String,
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
enum Action {
    List,
    Screen {
        target: Session,
        #[serde(default)]
        history: bool,
    },
    Reply {
        target: Session,
        request_id: String,
        text: String,
    },
    Answer {
        target: Session,
        request_id: String,
        dialog_id: String,
        option_id: String,
    },
    Menu {
        target: Session,
        request_id: String,
        menu_id: String,
        choice: V,
    },
}

impl Action {
    fn mutating(&self) -> bool {
        !matches!(self, Action::List | Action::Screen { .. })
    }
}

// This is deliberately narrower than the phone protocol. The WebView cannot
// specify a socket, URL, token, raw keys or a persistent grant.
async fn dispatch(app: App, action: Action) -> R<V> {
    let (op, target, id, mut data) = match action {
        Action::List => return Ok(snapshot(State(app)).await?.0),
        Action::Screen { target, history } => {
            if target.gateway_id != app.id {
                return Err(STALE);
            }
            let t = Target {
                pane_id: target.pane_id,
                terminal_id: target.terminal_id,
            };
            return app.screen(&t, if history { 400 } else { 0 }).await;
        }
        Action::Reply {
            target,
            request_id,
            text,
        } => {
            if text.trim().is_empty()
                || text.encode_utf16().count() > 8000
                || text
                    .chars()
                    .any(|c| c.is_control() && !matches!(c, '\n' | '\t'))
            {
                return Err(BAD);
            }
            ("reply", target, request_id, json!({"text":text}))
        }
        Action::Answer {
            target,
            request_id,
            dialog_id,
            option_id,
        } => {
            if !matches!(option_id.as_str(), "0" | "1") {
                return Err(BAD);
            }
            (
                "answer",
                target,
                request_id,
                json!({"dialog_id":dialog_id,"option_id":option_id}),
            )
        }
        Action::Menu {
            target,
            request_id,
            menu_id,
            choice,
        } => (
            "menu",
            target,
            request_id,
            json!({"menu_id":menu_id,"choice":choice}),
        ),
    };
    data["gateway_id"] = target.gateway_id.into();
    data["pane_id"] = target.pane_id.into();
    data["terminal_id"] = target.terminal_id.into();
    data["request_id"] = id.into();
    Ok(submit(app, op.into(), data).await?.0)
}

impl Monitor {
    pub async fn workspace(&self) -> LocalResult<()> {
        let app = &self.0;
        if !app.cfg.desktop_status {
            return std::future::pending().await;
        }
        let socket = PrivateSocket::bind(&app.cfg, SOCKET)?;
        let slots = Arc::new(Semaphore::new(8));
        loop {
            let (stream, _) = socket.listener.accept().await.map_err(|_| UNAVAILABLE)?;
            if !stream
                .peer_cred()
                .is_ok_and(|c| c.uid() == unsafe { libc::geteuid() })
            {
                continue;
            }
            let Ok(slot) = slots.clone().try_acquire_owned() else {
                continue;
            };
            let app = app.clone();
            tokio::spawn(async move {
                let _slot = slot;
                let _ = handle(app, stream).await;
            });
        }
    }
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Envelope {
    authorization: String,
    request: Action,
}

async fn handle(app: App, mut stream: UnixStream) -> R<()> {
    // The native client verifies the OS-assigned peer PID before taking the
    // profile hint. The hint can only select an existing local credential.
    let msg = timeout(Duration::from_secs(2), async {
        let profile = app.cfg.profile.as_bytes();
        stream
            .write_u8(profile.len() as u8)
            .await
            .map_err(|_| BAD)?;
        stream.write_all(profile).await.map_err(|_| BAD)?;
        let size = stream.read_u32().await.map_err(|_| BAD)? as usize;
        if size > LIMIT {
            return Err(BAD);
        }
        let mut bytes = vec![0; size];
        stream.read_exact(&mut bytes).await.map_err(|_| BAD)?;
        serde_json::from_slice::<Envelope>(&bytes).map_err(|_| BAD)
    })
    .await
    .map_err(|_| BAD)??;
    if !bool::from(
        app.auth
            .ct_eq(&Sha256::digest(msg.authorization.as_bytes())),
    ) {
        return Err(BAD);
    }
    let result = match dispatch(app, msg.request).await {
        Ok(data) => json!({"ok":true,"data":data}),
        Err(Fail(code, message, definite)) => {
            json!({"ok":false,"code":code,"message":message,"uncertain":!definite})
        }
    };
    let bytes = serde_json::to_vec(&result).map_err(|_| BAD)?;
    if bytes.len() > RESPONSE_LIMIT {
        return Err(BAD);
    }
    timeout(Duration::from_secs(3), stream.write_all(&bytes))
        .await
        .map_err(|_| BAD)?
        .map_err(|_| BAD)
}

// The selected token goes only to a private, same-user endpoint owned by the
// launchd job. It is never put into a Tauri argument, error, or log line.
pub(crate) fn exchange(c: &Config, pid: u32, request: V) -> LocalResult<V> {
    let request: Action = serde_json::from_value(request).map_err(|_| BAD.1)?;
    let write = request.mutating();
    let (mut socket, _) = monitor::connect(c, SOCKET, Some(pid)).map_err(|_| UNAVAILABLE)?;
    socket
        .set_read_timeout(Some(Duration::from_secs(2)))
        .map_err(|_| UNAVAILABLE)?;
    socket
        .set_write_timeout(Some(Duration::from_secs(2)))
        .map_err(|_| UNAVAILABLE)?;
    let mut len = [0u8];
    socket.read_exact(&mut len).map_err(|_| UNAVAILABLE)?;
    let mut name = vec![0; len[0] as usize];
    socket.read_exact(&mut name).map_err(|_| UNAVAILABLE)?;
    let hint = std::str::from_utf8(&name).map_err(|_| UNAVAILABLE)?;
    let mut selected = c.clone();
    if hint != c.profile {
        let entry = c
            .networks
            .iter()
            .find(|e| e.profile == hint)
            .ok_or(UNAVAILABLE)?;
        selected.token_file = c
            .token_file
            .with_file_name(format!("access-token.{}", entry.profile));
    }
    let msg = Envelope {
        authorization: format!("Bearer {}", selected.token()?),
        request,
    };
    let bytes = serde_json::to_vec(&msg).map_err(|_| BAD.1)?;
    if bytes.len() > LIMIT {
        return Err(BAD.1);
    }
    socket
        .set_read_timeout(Some(Duration::from_secs(if write { 96 } else { 16 })))
        .map_err(|_| UNAVAILABLE)?;
    let failed = if write { PENDING } else { UNAVAILABLE };
    socket
        .write_all(&(bytes.len() as u32).to_be_bytes())
        .map_err(|_| UNAVAILABLE)?;
    socket.write_all(&bytes).map_err(|_| failed)?;
    let mut out = Vec::new();
    socket
        .take(RESPONSE_LIMIT as u64 + 1)
        .read_to_end(&mut out)
        .map_err(|_| failed)?;
    if out.len() > RESPONSE_LIMIT {
        return Err(failed);
    }
    serde_json::from_slice(&out).map_err(|_| failed)
}
