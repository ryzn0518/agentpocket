//! Keep legacy service identifiers stable across upgrades.
use super::*;
pub(super) fn xdg(key: &str, default: PathBuf) -> PathBuf {
    std::env::var_os(key)
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .unwrap_or(default)
}
fn system() -> bool {
    unsafe { libc::geteuid() == 0 }
}
fn linux_label(p: &str) -> String {
    format!("ccdriver-host-{p}.service")
}
fn systemctl() -> Command {
    let mut c = Command::new("systemctl");
    if !system() {
        c.arg("--user");
    }
    c
}
pub(super) fn journal(p: &str) -> Result<String> {
    let mut cmd = Command::new("journalctl");
    if !system() {
        cmd.arg("--user");
    }
    run(
        cmd.args([
            "--no-pager",
            "-n",
            "100",
            "-o",
            "cat",
            "-u",
            &linux_label(p),
        ]),
        5,
    )
}
fn target(p: &str) -> String {
    format!("gui/{}/com.ccdriver.host.{p}", unsafe { libc::getuid() })
}
pub(super) fn unit(home: &Path, p: &str) -> PathBuf {
    if cfg!(target_os = "linux") {
        let base = if system() {
            PathBuf::from("/etc/systemd/system")
        } else {
            xdg("XDG_CONFIG_HOME", home.join(".config")).join("systemd/user")
        };
        return base.join(linux_label(p));
    }
    home.join(format!("Library/LaunchAgents/com.ccdriver.host.{p}.plist"))
}
pub(super) fn service(p: &str) -> Option<String> {
    if cfg!(target_os = "linux") {
        return run(
            systemctl().args([
                "show",
                "--property=LoadState,MainPID,ActiveState",
                &linux_label(p),
            ]),
            5,
        )
        .ok()
        .filter(|s| s.contains("LoadState=loaded"));
    }
    run(
        Command::new("/bin/launchctl").args(["print", &target(p)]),
        5,
    )
    .ok()
}
pub(super) fn running(info: &str) -> bool {
    info.lines()
        .any(|l| matches!(l.trim(), "state = running" | "ActiveState=active"))
}
pub(super) fn service_pid(info: &str) -> Option<u32> {
    info.lines()
        .find_map(|l| {
            l.trim()
                .strip_prefix("pid = ")
                .or_else(|| l.strip_prefix("MainPID="))
        })?
        .parse::<u32>()
        .ok()
}
pub fn control(home: &Path, p: &str, op: &str) -> Result<()> {
    let c = config(home, p)?;
    let plist = unit(home, p);
    if !c.desktop_status || !managed_unit(&plist, &c) || !matches!(op, "stop" | "start" | "restart")
    {
        return Err("此配置没有可管理的后台服务");
    }
    let info = service(p);
    if op != "stop" {
        // Managed auto-bound services can start idle while waiting for
        // one of their configured networks. Keep legacy checks intact.
        if !c.auto() || (c.version != crate::VERSION && c.networks.is_empty()) {
            let net = c
                .auto()
                .then(|| network(c.netbird_cli.as_deref()))
                .flatten();
            if !local(c.address(net.as_ref(), None)?) {
                return Err("NetBird 地址不可用");
            }
        }
        c.token()?;
    }
    if cfg!(target_os = "linux") {
        run(systemctl().args([op, &linux_label(p)]), 15)?;
    } else {
        let mut cmd = Command::new("/bin/launchctl");
        match op {
            "stop" if info.is_some() => {
                cmd.args(["bootout", &target(p)]);
            }
            "restart" if info.is_some() => {
                cmd.args(["kickstart", "-k", &target(p)]);
            }
            "start" | "restart" if info.is_none() => {
                cmd.args(["bootstrap", &format!("gui/{}", unsafe { libc::getuid() })])
                    .arg(plist);
            }
            "start" if !running(info.as_deref().unwrap_or("")) => {
                cmd.args(["kickstart", &target(p)]);
            }
            _ => return Err("运行状态已变化，请刷新后重试"),
        }
        run(&mut cmd, 12).map_err(|_| "系统未完成操作，请查看诊断和日志")?;
    }
    for _ in 0..18 {
        std::thread::sleep(Duration::from_millis(350));
        let current = service(p);
        if op == "stop" {
            if current.is_none()
                || (cfg!(target_os = "linux") && !current.as_deref().is_some_and(running))
            {
                return Ok(());
            }
        } else if current.as_deref().is_some_and(running) {
            return Ok(());
        }
    }
    Err("后台服务状态尚未确认，请稍后刷新")
}

pub(super) fn register(p: &str) -> Result<()> {
    if cfg!(target_os = "linux") {
        run(systemctl().arg("daemon-reload"), 12)?;
        run(systemctl().args(["enable", &linux_label(p)]), 12)?;
    }
    Ok(())
}
pub fn uninstall(home: &Path, p: &str) -> Result<()> {
    let c = config(home, p)?;
    let file = unit(home, p);
    if !managed_unit(&file, &c) {
        return Err("未找到此配置的托管服务");
    }
    if service(p).is_some_and(|s| running(&s) || cfg!(target_os = "macos")) {
        control(home, p, "stop")?;
    }
    if cfg!(target_os = "linux") {
        run(systemctl().args(["disable", &linux_label(p)]), 12)?;
    }
    fs::remove_file(file).map_err(|_| "移除 Hub 后台服务失败")?;
    if cfg!(target_os = "linux") {
        run(systemctl().arg("daemon-reload"), 12)?;
    }
    Ok(())
}
pub(super) fn managed_unit(file: &Path, c: &Config) -> bool {
    use std::os::unix::fs::MetadataExt;
    if !fs::symlink_metadata(file).is_ok_and(|m| {
        m.is_file()
            && m.uid() == unsafe { libc::geteuid() }
            && m.mode() & 0o022 == 0
            && m.len() < 65536
    }) {
        return false;
    }
    let Ok(data) = fs::read(file) else {
        return false;
    };
    if cfg!(target_os = "macos") {
        let Ok(spec): std::result::Result<Value, _> = plist::from_bytes(&data) else {
            return false;
        };
        spec["Label"] == format!("com.ccdriver.host.{}", c.profile)
            && spec["ProgramArguments"].as_array().is_some_and(|a| {
                (a.len() == 4 || (!c.desktop_status && a.len() == 5))
                    && a.ends_with(&[
                        json!(c.runtime),
                        json!("serve"),
                        json!("--config"),
                        json!(c.token_file.with_file_name("config.json")),
                    ])
            })
    } else {
        let (Ok(program), Ok(conf)) = (
            systemd_arg(&c.runtime),
            systemd_arg(&c.token_file.with_file_name("config.json")),
        ) else {
            return false;
        };
        let text = String::from_utf8_lossy(&data);
        let mut commands = text
            .lines()
            .filter_map(|line| line.strip_prefix("ExecStart="));
        let Some(cmd) = commands.next() else {
            return false;
        };
        if commands.next().is_some() {
            return false;
        }
        cmd == format!("{program} serve --config {conf}")
            || !c.desktop_status
                && cmd.ends_with(&format!(r#" {program} "serve" "--config" {conf}"#))
    }
}
fn systemd_arg(path: &Path) -> Result<String> {
    let raw = path
        .to_str()
        .filter(|s| !s.chars().any(char::is_control))
        .ok_or("系统服务路径无效")?;
    Ok(format!(
        r#""{}""#,
        raw.replace('\\', r#"\\"#)
            .replace('"', r#"\""#)
            .replace('%', "%%")
            .replace('$', "$$")
    ))
}
pub(super) fn unit_data(c: &Config, mac: bool) -> Result<Vec<u8>> {
    let dir = c.token_file.parent().ok_or("配置路径无效")?;
    let file = dir.join("config.json");
    if !mac {
        let program = systemd_arg(&c.runtime)?;
        let path = systemd_arg(&file)?;
        let target = if system() {
            "multi-user.target"
        } else {
            "default.target"
        };
        return Ok(format!("[Unit]\nDescription=AgentPocket Hub ({})\nAfter=network-online.target\n\n[Service]\nExecStart={program} serve --config {path}\nUMask=0077\nRestart=on-failure\nRestartSec=10\n\n[Install]\nWantedBy={target}\n",c.profile).into_bytes());
    }
    let spec = json!({
        "Label":format!("com.ccdriver.host.{}", c.profile),
        "AssociatedBundleIdentifiers":"org.agentpocket.desktop",
        "ProgramArguments":[c.runtime,"serve","--config",file],
        "WorkingDirectory":dir,"RunAtLoad":true,"KeepAlive":true,"ThrottleInterval":10,
        "Umask":63,"StandardOutPath":dir.join("hub.log"),"StandardErrorPath":dir.join("hub.error.log")
    });
    let mut buf = vec![];
    plist::to_writer_xml(&mut buf, &spec).map_err(|_| "生成 LaunchAgent 失败")?;
    Ok(buf)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn service_status_is_specific_to_a_live_process() {
        for info in [
            "\tstate = running\n\tpid = 1234\n",
            "MainPID=1234\nActiveState=active\n",
        ] {
            assert!(running(info));
            assert_eq!(service_pid(info), Some(1234));
        }
        for info in [
            "state = stopped",
            "ActiveState=inactive",
            "state = not running",
        ] {
            assert!(!running(info));
        }
    }

    #[test]
    fn both_managers_launch_the_same_executable_without_a_secret() {
        let dir = Path::new("/tmp/example space $data 100%");
        let binary = dir.join("agentpocket-hub");
        let config = dir.join("config.json");
        let c: Config = serde_json::from_value(json!({
            "format":1,"profile":"demo","version":"1","bind":"127.0.0.1","port":8787,
            "socket":dir.join("local.sock"), "runtime":binary,"tokenFile":dir.join("access-token")
        }))
        .unwrap();
        let mac: Value = plist::from_bytes(&unit_data(&c, true).unwrap()).unwrap();
        assert_eq!(mac["Label"], "com.ccdriver.host.demo");
        assert_eq!(
            mac["ProgramArguments"],
            json!([binary, "serve", "--config", config])
        );
        let linux = String::from_utf8(unit_data(&c, false).unwrap()).unwrap();
        assert!(linux.contains(r#"ExecStart="/tmp/example space $$data 100%%/agentpocket-hub" serve --config "/tmp/example space $$data 100%%/config.json""#));
        assert!(!linux.contains("access-token"));
        assert!(!mac.to_string().contains("access-token"));
        assert!(systemd_arg(Path::new("/tmp/not\na-path")).is_err());
    }
}
