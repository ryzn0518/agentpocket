//! Local configuration shared by the headless service and the macOS manager.
use serde::Deserialize;
use std::{
    fs,
    net::{Ipv4Addr, UdpSocket},
    os::unix::fs::MetadataExt,
    path::{Path, PathBuf},
    process::Command,
};
pub mod management;
mod networks;
pub use networks::NetworkBinding;
pub mod server;

#[derive(Clone, Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Config {
    pub format: u8,
    pub profile: String,
    pub bind: Ipv4Addr,
    pub port: u16,
    pub socket: Option<PathBuf>,
    pub rex_bin: Option<PathBuf>,
    pub rex_socket: Option<PathBuf>,
    pub token_file: PathBuf,
    pub version: String,
    pub runtime: PathBuf,
    #[serde(rename = "netbirdCLI")]
    pub netbird_cli: Option<PathBuf>,
    pub netbird_profile: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub networks: Vec<NetworkBinding>,
    pub bind_mode: Option<String>,
    #[serde(default)]
    pub desktop_status: bool,
}
pub type Result<T> = std::result::Result<T, &'static str>;
pub fn valid_profile(s: &str) -> bool {
    (1..=32).contains(&s.len())
        && s.as_bytes()[0].is_ascii_alphanumeric()
        && s.bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || b"-_".contains(&c))
}
pub fn private(ip: Ipv4Addr) -> bool {
    ip == Ipv4Addr::LOCALHOST || matches!(ip.octets(), [100, 64..=127, _, _])
}
pub fn local(ip: Ipv4Addr) -> bool {
    private(ip) && UdpSocket::bind((ip, 0)).is_ok()
}
fn protected(path: &Path) -> Result<String> {
    let err = "请检查配置或令牌的文件权限";
    let meta = fs::symlink_metadata(path).map_err(|_| err)?;
    if !meta.is_file()
        || meta.len() > 65536
        || meta.mode() & 0o077 != 0
        || meta.uid() != unsafe { libc::geteuid() }
    {
        return Err(err);
    }
    fs::read_to_string(path).map_err(|_| err)
}

#[derive(Clone)]
pub struct Network {
    pub address: Ipv4Addr,
    pub profile: Option<String>,
    pub connected: bool,
}
impl Network {
    pub fn parse(s: &str) -> Option<Self> {
        let field = |name: &str| s.lines().find_map(|l| l.strip_prefix(name)).map(str::trim);
        let address = field("NetBird IP:")?.split('/').next()?.parse().ok()?;
        if !private(address) || address == Ipv4Addr::LOCALHOST {
            return None;
        }
        Some(Self {
            address,
            profile: field("Profile:").map(str::to_owned),
            connected: field("Management:")
                .is_none_or(|m| m.split_whitespace().next() == Some("Connected")),
        })
    }
}
pub fn network(preferred: Option<&Path>) -> Option<Network> {
    let defaults = [
        "/opt/homebrew/bin/netbird",
        "/usr/local/bin/netbird",
        "/usr/bin/netbird",
        "/usr/local/sbin/netbird",
        "/usr/sbin/netbird",
        "/Applications/NetBird.app/Contents/MacOS/netbird",
    ];
    let path = preferred
        .filter(|p| p.is_file())
        .or_else(|| defaults.iter().map(Path::new).find(|p| p.is_file()))?;
    let out = run(Command::new(path).arg("status"), 5).ok()?;
    Network::parse(&out)
}
// Never evaluate shell text. Read stdout concurrently, with a hard deadline.
pub fn run(cmd: &mut Command, secs: u64) -> Result<String> {
    use std::{io::Read, process::Stdio, time::Duration};
    use wait_timeout::ChildExt;
    let mut child = cmd
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .stdout(Stdio::piped())
        .spawn()
        .map_err(|_| "无法启动本机命令")?;
    let out = child.stdout.take().unwrap();
    let read = std::thread::spawn(move || {
        let mut s = String::new();
        out.take(1048576).read_to_string(&mut s).map(|_| s)
    });
    match child.wait_timeout(Duration::from_secs(secs)) {
        Ok(Some(status)) if status.success() => read
            .join()
            .ok()
            .and_then(|r| r.ok())
            .ok_or("无法读取命令结果"),
        Ok(Some(_)) => Err("本机命令未成功"),
        _ => {
            let _ = child.kill();
            let _ = child.wait();
            Err("本机命令超时，请重新检测")
        }
    }
}
impl Config {
    pub fn load(path: &Path) -> Result<Self> {
        let bad = "Hub 配置无效";
        let mut c: Self = serde_json::from_str(&protected(path)?).map_err(|_| bad)?;
        if c.rex_bin.is_some() && c.rex_socket.is_none() {
            c.rex_socket = c.socket.take();
        }
        c.validate()?;
        Ok(c)
    }
    pub fn validate(&self) -> Result<()> {
        let c = self;
        let bad = "Hub 配置无效";
        if !c.valid_networks()
            || !valid_profile(&c.profile)
            || !private(c.bind)
            || c.port == 0
            || !matches!(c.bind_mode.as_deref(), None | Some("manual" | "auto"))
            || (c.socket.is_none() && c.rex_socket.is_none())
            || c.rex_bin.is_some() != c.rex_socket.is_some()
            || c.socket == c.rex_socket
            || !c.token_file.is_absolute()
            || !c.runtime.is_absolute()
            || [
                c.socket.as_ref(),
                c.rex_bin.as_ref(),
                c.rex_socket.as_ref(),
                c.netbird_cli.as_ref(),
            ]
            .into_iter()
            .flatten()
            .any(|p| !p.is_absolute())
            || c.version.len() > 80
            || !c
                .version
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"._-+".contains(&c))
        {
            return Err(bad);
        }
        Ok(())
    }
    pub fn token(&self) -> Result<String> {
        let t = protected(&self.token_file)?.trim().to_string();
        if (32..=512).contains(&t.len()) && t.bytes().all(|c| c.is_ascii_graphic()) {
            Ok(t)
        } else {
            Err("令牌格式错误")
        }
    }
    pub fn auto(&self) -> bool {
        self.bind_mode.as_deref() == Some("auto")
    }
    pub fn address(&self, n: Option<&Network>, existing: Option<Ipv4Addr>) -> Result<Ipv4Addr> {
        if !self.auto() {
            return Ok(self.bind);
        }
        let n = n.ok_or("未检测到 NetBird 地址")?;
        if self
            .netbird_profile
            .as_ref()
            .map_or(self.bind != n.address, |name| {
                n.profile.as_ref() != Some(name)
            })
        {
            return Err("当前 NetBird 网络与配置不符");
        }
        if !n.connected && !(self.netbird_profile.is_some() && existing == Some(n.address)) {
            return Err("NetBird 管理连接未就绪");
        }
        Ok(n.address)
    }
}
pub const VERSION: &str = env!("CARGO_PKG_VERSION");
