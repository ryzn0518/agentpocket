use crate::{local, network, run, valid_profile, Config, Result};
use percent_encoding::{utf8_percent_encode, NON_ALPHANUMERIC};
use qrcode::{Color, QrCode};
use serde_json::{json, Value};
use std::{
    fs,
    io::{Read, Seek, SeekFrom},
    os::unix::net::UnixStream,
    path::{Path, PathBuf},
    process::Command,
    time::Duration,
};

mod install;
mod networks;
pub use networks::{add_network, merge_network};
mod service;
use install::prepare;
pub use install::{install, InstallMode};
use service::*;
pub use service::{control, uninstall};
#[cfg(target_os = "macos")]
pub fn workspace(home: &Path, p: &str, request: Value) -> Result<Value> {
    let c = config(home, p)?;
    if !c.desktop_status || !managed_unit(&unit(home, p), &c) {
        return Err("请先在运行概览里更新本机 Hub");
    }
    let info = service(p).filter(|s| running(s)).ok_or("Hub 尚未启动")?;
    let pid = service_pid(&info).ok_or("未找到 Hub 进程")?;
    crate::server::workspace::exchange(&c, pid, request)
}
pub fn root(home: &Path) -> PathBuf {
    if cfg!(target_os = "linux") {
        return xdg("XDG_CONFIG_HOME", home.join(".config")).join("ccdriver-host");
    }
    home.join("Library/Application Support/CCDriver/host")
}
pub fn config(home: &Path, p: &str) -> Result<Config> {
    if !valid_profile(p) {
        return Err("配置名称无效");
    }
    let dir = root(home).join(p);
    let c = Config::load(&dir.join("config.json"))?;
    if c.profile != p || c.token_file != dir.join("access-token") {
        return Err("配置与令牌路径不匹配");
    }
    Ok(c)
}
pub fn profiles(home: &Path) -> Vec<String> {
    let mut names = vec![];
    if let Ok(rd) = fs::read_dir(root(home)) {
        for f in rd.flatten() {
            let name = f.file_name().to_string_lossy().into_owned();
            if f.file_type().is_ok_and(|v| v.is_dir())
                && valid_profile(&name)
                && f.path().join("config.json").is_file()
            {
                names.push(name)
            }
        }
    }
    names.sort();
    names.sort_by_cached_key(|p| !service(p).as_deref().is_some_and(running));
    names
}
// Only offer a newer, bundled service to a profile the desktop already
// controls. No network lookup and no migration from older launch formats.
fn bundled_update(c: &Config) -> Option<&'static str> {
    if !c.desktop_status || c.runtime != c.token_file.with_file_name("agentpocket-hub") {
        return None;
    }
    let installed = semver::Version::parse(&c.version).ok()?;
    let bundled = semver::Version::parse(crate::VERSION).ok()?;
    bundled
        .cmp_precedence(&installed)
        .is_gt()
        .then_some(crate::VERSION)
}

#[cfg(target_os = "macos")]
pub fn update_from_bundle(home: &Path, p: &str, binary: &Path) -> Result<()> {
    let c = config(home, p)?;
    if !managed_unit(&unit(home, p), &c) || bundled_update(&c).is_none() {
        return Err("没有可用的本机更新，请刷新服务状态");
    }
    // The existing updater checks the OS service and private socket again
    // and rolls back failed staging. It never stops or starts the service.
    let settings = serde_json::to_value(c).map_err(|_| "无法读取 Hub 配置")?;
    install(home, p, binary, settings, InstallMode::Update, None)
}
fn duration(info: &str) -> Option<String> {
    let pid = service_pid(info)?;
    let time = run(
        Command::new("/bin/ps").args(["-p", &pid.to_string(), "-o", "etime="]),
        2,
    )
    .ok()?;
    Some(time.trim().to_owned())
}
pub fn connection_code(name: &str, addr: &str, token: &str) -> String {
    let data = json!({"name":name,"origin":addr,"token":token}).to_string();
    format!(
        "ccdriver:v1:{}",
        utf8_percent_encode(&data, NON_ALPHANUMERIC)
    )
}
fn code(name: &str, addr: &str, token: &str) -> Result<Value> {
    let qr = QrCode::new(connection_code(name, addr, token)).map_err(|_| "无法生成配对码")?;
    let width = qr.width();
    let rows = qr
        .to_colors()
        .chunks(width)
        .map(|r| {
            r.iter()
                .map(|c| if *c == Color::Dark { '1' } else { '0' })
                .collect::<String>()
        })
        .collect::<Vec<_>>();
    Ok(json!({"rows":rows,"origin":addr,"profile":name}))
}
fn socket(p: &Option<PathBuf>) -> Option<bool> {
    p.as_ref().map(|p| UnixStream::connect(p).is_ok())
}
pub fn inspect(home: &Path, p: &str, pair: bool) -> Result<Value> {
    let c = config(home, p)?;
    let managed = c.desktop_status && managed_unit(&unit(home, p), &c);
    let info = managed.then(|| service(p)).flatten();
    let background = info.as_deref().is_some_and(running);
    let foreground = !background && c.desktop_status && crate::server::monitor::active(&c);
    let up = foreground || background;
    let net = (!c.bind.is_loopback())
        .then(|| network(c.netbird_cli.as_deref()))
        .flatten();
    let selected = c.on_network(net.as_ref());
    let active = selected
        .as_ref()
        .map_err(|e| *e)
        .and_then(|binding| binding.address(net.as_ref(), up.then_some(binding.bind)))
        .and_then(|ip| {
            if local(ip) {
                Ok(ip)
            } else {
                Err("监听地址已不属于本机")
            }
        });
    let binding = selected.as_ref().unwrap_or(&c);
    let origin = active.map(|ip| format!("http://{ip}:{}", binding.port));
    let network_matches = net.as_ref().is_some_and(|n| Some(n.address) == active.ok());
    let token = binding.token();
    let status = (|| -> Result<Value> {
        let address = std::net::SocketAddr::from((active?, binding.port));
        if !c.desktop_status {
            return Err("需要先将此配置升级为 AgentPocket Hub");
        }
        if !up {
            return Err("Hub 尚未运行");
        }
        token.as_ref().map_err(|e| *e)?;
        if foreground {
            return crate::server::monitor::inspect(binding, address, None, !pair);
        }
        let pid = info
            .as_deref()
            .and_then(service_pid)
            .ok_or("未找到 Hub 进程")?;
        crate::server::monitor::query(binding, address, pid, !pair)
    })();
    if pair {
        status?;
        if !network_matches {
            return Err("当前网络无法配对，请先检查 NetBird 和 Hub 状态");
        }
        let credential = token?;
        if binding.token()? != credential {
            return Err("凭据已更改，请重新显示配对码");
        }
        return code(&binding.profile, &origin?, &credential);
    }
    let failed = status.as_ref().err().copied();
    let v = status.unwrap_or_default();
    let offline = |name: &str| {
        v["offline"]
            .as_array()
            .is_some_and(|values| values.iter().any(|n| n == name))
    };
    let issue = failed.or_else(|| {
        if !v["stats"].is_object() {
            Some("Hub 运行中，暂时无法获取会话列表")
        } else if offline("Herdr") || offline("Rex") {
            Some("部分终端服务暂时不可用")
        } else {
            None
        }
    });
    let endpoint = |name: &str, path: &Option<PathBuf>| socket(path).map(|ok| ok && !offline(name));
    let version = v["version"].as_str().unwrap_or(&c.version);
    let update = if managed && !foreground && version == c.version {
        bundled_update(&c)
    } else {
        None
    };
    let current_network = net
        .as_ref()
        .filter(|n| n.connected)
        .and_then(|n| n.profile.as_deref());
    let waiting = up && c.auto() && active.is_err();
    Ok(json!({
        "profile":p, "running":up, "loaded":info.is_some(),
        "managed":managed && !foreground, "healthy":failed.is_none(),
        "stats":v["stats"], "version":version, "bundledUpdate":update,
        "rust":c.desktop_status,"lastClientSeconds":v["lastClientSeconds"],
        "uptime":info.as_deref().and_then(duration), "address":origin.ok(),
        "auto":c.auto(), "issue":issue,"tokenOk":token.is_ok(), "network":network_matches,
        "networks":c.network_names(),"currentNetwork":current_network,"waiting":waiting,
        "activeProfile":if network_matches && failed.is_none() { Some(&binding.profile) } else { None },
        "herdr":endpoint("Herdr",&c.socket), "rex":endpoint("Rex",&c.rex_socket)
    }))
}
// The launch logs may contain private paths, addresses or user data.
// Export only known event categories, never raw lines.
fn category(line: &str) -> Option<&'static str> {
    if line.trim().is_empty() {
        return None;
    }
    Some(
        if line.contains("EADDRINUSE") || line.contains("端口不可用") {
            "监听端口被占用或不可用"
        } else if line.contains("NetBird") || line.contains("Hub 网络") {
            "NetBird 网络不可用或配置发生变化"
        } else if line.contains("EACCES") || line.contains("权限") {
            "文件或端口访问受限"
        } else if line.contains("令牌") {
            "访问令牌异常"
        } else if line.contains("ECONNREFUSED") {
            "本机服务拒绝连接"
        } else if line.contains("ETIMEDOUT") || line.contains("超时") {
            "服务响应超时"
        } else if line.starts_with("AgentPocket ") {
            "Hub 开始监听"
        } else if line.starts_with("Herdr") {
            "加载 Herdr 配置"
        } else if line.starts_with("Rex") {
            "加载 Rex 配置"
        } else {
            "其他记录 · 内容已隐藏"
        },
    )
}
fn log_categories(text: &str) -> Vec<(&'static str, usize)> {
    let mut events: Vec<(&str, usize)> = vec![];
    for label in text.lines().rev().filter_map(category).take(100) {
        if let Some(last) = events.last_mut().filter(|e| e.0 == label) {
            last.1 += 1
        } else {
            events.push((label, 1))
        }
    }
    events
}
pub fn logs(home: &Path, p: &str) -> Result<Value> {
    config(home, p)?;
    if cfg!(target_os = "linux") {
        return Ok(json!([log_categories(&journal(p)?), []]));
    }
    let mut groups = vec![];
    for (name, legacy) in [
        ("hub.log", "gateway.log"),
        ("hub.error.log", "gateway.error.log"),
    ] {
        let dir = root(home).join(p);
        let path = if dir.join(name).exists() {
            dir.join(name)
        } else {
            dir.join(legacy)
        };
        let mut events: Vec<(&str, usize)> = vec![];
        if fs::symlink_metadata(&path).is_ok_and(|m| m.is_file()) {
            let mut f = fs::File::open(path).map_err(|_| "日志不可读")?;
            let size = f.metadata().map_err(|_| "日志不可读")?.len();
            f.seek(SeekFrom::Start(size.saturating_sub(65536)))
                .map_err(|_| "日志不可读")?;
            let mut bytes = vec![];
            f.take(65536)
                .read_to_end(&mut bytes)
                .map_err(|_| "日志不可读")?;
            events = log_categories(&String::from_utf8_lossy(&bytes));
        }
        groups.push(events)
    }
    Ok(json!(groups))
}

// First-time desktop setup only. Further networks share this service.
pub fn provision(home: &Path, binary: &Path) -> Result<String> {
    if !profiles(home).is_empty() {
        return Err("请在已有 Hub 上添加网络");
    }
    let net = network(None)
        .filter(|n| n.connected && local(n.address))
        .ok_or("请先连接 NetBird")?;
    let p = "default".to_string();
    if root(home).join(&p).exists() || unit(home, &p).exists() || service(&p).is_some() {
        return Err("已存在同名 Hub 配置，请选择已有配置");
    }
    let port = (8787..=8887)
        .find(|port| std::net::TcpListener::bind((net.address, *port)).is_ok())
        .ok_or("没有可用的 Hub 端口")?;
    let core = Some(home.join(".local/state/herdr-core/default/default.sock"));
    if socket(&core) != Some(true) {
        return Err("请先打开默认 Herdr Core 服务");
    }
    let settings = json!({"format":1,"profile":p,"bind":net.address,"port":port,"bindMode":"auto","netbirdProfile":net.profile,"socket":core});
    prepare(home, &p, binary, settings)?;
    Ok(p)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(target_os = "macos")]
    #[test]
    fn prepare_preserves_existing() {
        let temp = tempfile::tempdir().unwrap();
        let home = temp.path();
        let binary = home.join("sample");
        fs::write(&binary, b"fixture").unwrap();
        let settings = json!({"format":1,"profile":"rust-test","bind":"127.0.0.1","port":8789,"socket":home.join("fixture.sock")});
        prepare(home, "rust-test", &binary, settings.clone()).unwrap();
        let file = unit(home, "rust-test");
        let spec: Value = plist::from_file(&file).unwrap();
        assert_eq!(spec["ProgramArguments"][1], "serve");
        let saved = config(home, "rust-test").unwrap().token().unwrap();
        assert_eq!(saved.len(), 64);
        assert!(!spec.to_string().contains(&saved));
        assert!(prepare(home, "rust-test", &binary, settings).is_err());
        assert_eq!(config(home, "rust-test").unwrap().token().unwrap(), saved);
    }
    #[test]
    fn privacy_and_pairing() {
        let token = "fixture-only-do-not-use-as-a-real-token";
        let qr = code("demo", "http://100.80.10.20:8787", token).unwrap();
        assert!(!qr.to_string().contains(token));
        assert!(qr["rows"].as_array().unwrap().len() > 25);
        assert!(!category(&format!("NetBird {token}"))
            .unwrap()
            .contains(token));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn desktop_upgrades_only_an_older_stopped_managed_service() {
        use std::os::unix::{fs::PermissionsExt, net::UnixListener};
        // Short path for macOS sockaddr_un. No real job or service is created.
        let temp = tempfile::tempdir_in("/tmp").unwrap();
        let home = temp.path();
        let p = "fixture-update";
        let dir = root(home).join(p);
        let file = dir.join("config.json");
        let bundle = home.join("bundle");
        fs::write(&bundle, b"old").unwrap();
        prepare(
            home,
            p,
            &bundle,
            json!({
                "format":1, "profile":p, "bind":"127.0.0.1", "port":8789,
                "socket":home.join("demo.sock"), "rexSocket":home.join("rex.sock"),
                "rexBin":home.join("sample-rex"), "bindMode":"manual"
            }),
        )
        .unwrap();
        let c = config(home, p).unwrap();
        let original = serde_json::to_value(&c).unwrap();
        let token = c.token().unwrap();
        fs::write(&bundle, b"new").unwrap();
        for version in [
            crate::VERSION,
            "99.1.0",
            "invalid",
            &format!("{}+local", crate::VERSION),
        ] {
            let mut data = original.clone();
            data["version"] = json!(version);
            fs::write(&file, serde_json::to_vec(&data).unwrap()).unwrap();
            assert!(bundled_update(&config(home, p).unwrap()).is_none());
            assert!(update_from_bundle(home, p, &bundle).is_err());
        }
        let mut old = original.clone();
        old["version"] = json!("0.1.3");
        fs::write(&file, serde_json::to_vec(&old).unwrap()).unwrap();
        let unit = unit(home, p);
        let saved = fs::read(&unit).unwrap();
        fs::write(&unit, b"not a managed LaunchAgent").unwrap();
        assert!(update_from_bundle(home, p, &bundle).is_err());
        fs::write(&unit, saved).unwrap();
        let socket = dir.join(".ap.sock");
        let live = UnixListener::bind(&socket).unwrap();
        fs::set_permissions(&socket, fs::Permissions::from_mode(0o600)).unwrap();
        assert!(update_from_bundle(home, p, &bundle).is_err());
        assert_eq!(fs::read(&c.runtime).unwrap(), b"old");
        assert_eq!(serde_json::to_value(config(home, p).unwrap()).unwrap(), old);
        drop(live);
        let status = inspect(home, p, false).unwrap();
        assert_eq!(status["bundledUpdate"], crate::VERSION);
        assert_eq!(status["running"], false);
        assert!(!status.to_string().contains(&token));
        update_from_bundle(home, p, &bundle).unwrap();
        let after = config(home, p).unwrap();
        assert!(after.token().unwrap() == token);
        assert_eq!(serde_json::to_value(after).unwrap(), original);
        assert_eq!(fs::read(&c.runtime).unwrap(), b"new");
        let status = inspect(home, p, false).unwrap();
        assert_eq!(status["running"], false);
        assert!(status["bundledUpdate"].is_null());
    }
}
