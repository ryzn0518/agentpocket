//! Private desktop diagnostics. In particular, do not dial the host's own
//! NetBird IP: some VPN routes send such connections back into the tunnel.
use super::*;
use crate::Result as LocalResult;
use std::{
    fs,
    net::SocketAddr,
    os::unix::fs::{FileTypeExt, MetadataExt, PermissionsExt},
    path::{Path, PathBuf},
};
use tokio::net::UnixListener;

#[derive(Clone)]
pub struct Monitor(pub(super) App);
pub struct Listener {
    app: App,
    socket: Option<PrivateSocket>,
    address: SocketAddr,
}
pub(super) struct PrivateSocket {
    pub(super) listener: UnixListener,
    file: PathBuf,
    created: fs::Metadata,
}

impl Drop for PrivateSocket {
    fn drop(&mut self) {
        // Unlink while our listener is still open. A rapid restart must not
        // have to probe a closing listener or remove a replacement socket.
        let _ = unlink_same_socket(&self.file, &self.created);
    }
}

const BAD_PATH: &str = "本机状态接口不可用，请检查 Hub 配置目录和权限";
const UNAVAILABLE: &str = "本机 Hub 尚未就绪，请刷新或检查运行日志";
const STATUS: &str = ".ap.sock";
fn path(cfg: &Config, name: &str) -> LocalResult<PathBuf> {
    let dir = cfg.token_file.parent().ok_or(BAD_PATH)?;
    let meta = fs::symlink_metadata(dir).map_err(|_| BAD_PATH)?;
    if !meta.is_dir() || meta.uid() != unsafe { libc::geteuid() } || meta.mode() & 0o077 != 0 {
        return Err(BAD_PATH);
    }
    Ok(dir.join(name))
}
fn owned_socket(meta: &fs::Metadata) -> bool {
    meta.file_type().is_socket()
        && meta.uid() == unsafe { libc::geteuid() }
        && meta.mode() & 0o077 == 0
}
fn unlink_same_socket(file: &Path, original: &fs::Metadata) -> LocalResult<()> {
    let current = fs::symlink_metadata(file).map_err(|_| BAD_PATH)?;
    if !owned_socket(&current) || current.dev() != original.dev() || current.ino() != original.ino()
    {
        return Err(BAD_PATH);
    }
    fs::remove_file(file).map_err(|_| BAD_PATH)
}

impl PrivateSocket {
    pub(super) fn bind(cfg: &Config, name: &str) -> LocalResult<Self> {
        let file = path(cfg, name)?;
        if let Ok(meta) = fs::symlink_metadata(&file) {
            if !owned_socket(&meta)
                || !matches!(std::os::unix::net::UnixStream::connect(&file), Err(e) if e.kind() == std::io::ErrorKind::ConnectionRefused)
            {
                return Err(BAD_PATH);
            }
            unlink_same_socket(&file, &meta)?;
        }
        let listener = UnixListener::bind(&file).map_err(|_| BAD_PATH)?;
        fs::set_permissions(&file, fs::Permissions::from_mode(0o600)).map_err(|_| BAD_PATH)?;
        let created = fs::symlink_metadata(&file).map_err(|_| BAD_PATH)?;
        if !owned_socket(&created) {
            return Err(BAD_PATH);
        }
        Ok(Self {
            listener,
            file,
            created,
        })
    }
}
impl Monitor {
    pub fn bind(self, address: SocketAddr) -> LocalResult<Listener> {
        let app = self.0;
        let socket = app
            .cfg
            .desktop_status
            .then(|| PrivateSocket::bind(&app.cfg, STATUS))
            .transpose()?;
        Ok(Listener {
            app,
            socket,
            address,
        })
    }
}
fn counts(snapshot: &V) -> Option<V> {
    let agents = snapshot["agents"].as_array()?;
    let count = |name: &str| agents.iter().filter(|a| a["agent_status"] == name).count();
    let blocked = count("blocked");
    let working = count("working");
    let done = count("done");
    Some(
        json!({"total":agents.len(),"blocked":blocked,"working":working,"done":done,"other":agents.len()-working-blocked-done}),
    )
}
impl Listener {
    pub async fn run(self) -> LocalResult<()> {
        let Some(socket) = self.socket else {
            return std::future::pending().await;
        };
        let limit = Arc::new(Semaphore::new(4));
        loop {
            let (mut stream, _) = socket.listener.accept().await.map_err(|_| UNAVAILABLE)?;
            if !stream
                .peer_cred()
                .is_ok_and(|cred| cred.uid() == unsafe { libc::geteuid() })
            {
                continue;
            }
            let Ok(slot) = limit.clone().try_acquire_owned() else {
                continue;
            };
            let app = self.app.clone();
            let address = self.address;
            tokio::spawn(async move {
                let _slot = slot;
                let Ok(Ok(op @ (b'H' | b'S'))) =
                    timeout(Duration::from_secs(1), stream.read_u8()).await
                else {
                    return;
                };
                // The token never crosses the local socket. Check that the on-disk
                // credential is the one actually accepted by the HTTP listener.
                let valid = app.cfg.token().is_ok_and(|t| {
                    bool::from(app.auth.ct_eq(&Sha256::digest(format!("Bearer {t}"))))
                });
                let age = app
                    .last_client
                    .lock()
                    .ok()
                    .and_then(|v| v.map(|t| t.elapsed().as_secs()));
                let mut status = json!({
                    "pid":std::process::id(),"address":address,"profile":app.cfg.profile,
                    "version":crate::VERSION,"tokenOk":valid,"lastClientSeconds":age,
                });
                if valid && op == b'S' {
                    if let Ok(Ok(Json(data))) =
                        timeout(Duration::from_millis(4300), snapshot(State(app))).await
                    {
                        status["stats"] = json!(counts(&data));
                        status["offline"] = data["offline_backends"].clone();
                    }
                }
                let _ = timeout(
                    Duration::from_secs(1),
                    stream.write_all(status.to_string().as_bytes()),
                )
                .await;
            });
        }
    }
}
/// Match the OS service manager's PID as well as the peer of the private socket.
pub fn query(cfg: &Config, address: SocketAddr, pid: u32, summary: bool) -> LocalResult<V> {
    inspect(cfg, address, Some(pid), summary)
}
pub(crate) fn active(cfg: &Config) -> bool {
    let live = |name: &str| {
        path(cfg, name).is_ok_and(|p| {
            fs::symlink_metadata(&p).is_ok_and(|m| owned_socket(&m))
                && std::os::unix::net::UnixStream::connect(p).is_ok()
        })
    };
    // A foreground Hub waiting for NetBird can still own the local workspace.
    #[cfg(target_os = "macos")]
    if live(super::workspace::SOCKET) {
        return true;
    }
    live(STATUS)
}
// Foreground runs have no launchd/systemd PID. Always check the actual peer.
pub(super) fn connect(
    cfg: &Config,
    name: &str,
    expected_pid: Option<u32>,
) -> LocalResult<(std::os::unix::net::UnixStream, u32)> {
    use std::os::fd::AsRawFd;
    let file = path(cfg, name)?;
    if !fs::symlink_metadata(&file).is_ok_and(|m| owned_socket(&m)) {
        return Err(UNAVAILABLE);
    }
    let s = std::os::unix::net::UnixStream::connect(&file).map_err(|_| UNAVAILABLE)?;
    #[cfg(target_os = "macos")]
    let pid = {
        let mut peer: libc::pid_t = 0;
        let mut size = std::mem::size_of_val(&peer) as libc::socklen_t;
        // SAFETY: peer and size are live, correctly sized output buffers.
        if unsafe {
            libc::getsockopt(
                s.as_raw_fd(),
                libc::SOL_LOCAL,
                libc::LOCAL_PEERPID,
                std::ptr::addr_of_mut!(peer).cast(),
                &mut size,
            )
        } != 0
            || peer <= 0
        {
            return Err(UNAVAILABLE);
        }
        peer as u32
    };
    #[cfg(target_os = "linux")]
    let pid = {
        let mut cred = libc::ucred {
            pid: 0,
            uid: 0,
            gid: 0,
        };
        let mut size = std::mem::size_of_val(&cred) as libc::socklen_t;
        // SAFETY: cred is an initialized ucred and size describes its buffer.
        if unsafe {
            libc::getsockopt(
                s.as_raw_fd(),
                libc::SOL_SOCKET,
                libc::SO_PEERCRED,
                std::ptr::addr_of_mut!(cred).cast(),
                &mut size,
            )
        } != 0
            || cred.pid <= 0
            || cred.uid != unsafe { libc::geteuid() }
        {
            return Err(UNAVAILABLE);
        }
        cred.pid as u32
    };
    if expected_pid.is_some_and(|expected| pid != expected) {
        return Err("Hub 进程已变化，请刷新");
    }
    Ok((s, pid))
}
pub(crate) fn inspect(
    cfg: &Config,
    address: SocketAddr,
    expected_pid: Option<u32>,
    summary: bool,
) -> LocalResult<V> {
    use std::io::{Read, Write};
    let (mut s, pid) = connect(cfg, STATUS, expected_pid)?;
    s.set_read_timeout(Some(Duration::from_secs(if summary { 5 } else { 2 })))
        .map_err(|_| UNAVAILABLE)?;
    s.set_write_timeout(Some(Duration::from_secs(1)))
        .map_err(|_| UNAVAILABLE)?;
    s.write_all(if summary { b"S" } else { b"H" })
        .map_err(|_| UNAVAILABLE)?;
    let mut reply = vec![];
    s.take(4096)
        .read_to_end(&mut reply)
        .map_err(|_| UNAVAILABLE)?;
    let v: V = serde_json::from_slice(&reply).map_err(|_| UNAVAILABLE)?;
    if v["pid"] != pid || v["profile"] != cfg.profile || v["address"] != address.to_string() {
        return Err("Hub 监听地址或进程已改变，请刷新");
    }
    if v["tokenOk"] != true {
        return Err("配对凭据与运行中的 Hub 不一致，请重启 Hub");
    }
    Ok(v)
}
