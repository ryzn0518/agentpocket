//! Add a NetBird identity to an existing macOS service without registering
//! another LaunchAgent. No automatic enrollment on network changes.
use super::*;
use crate::{networks::named, NetworkBinding};
use std::os::unix::fs::OpenOptionsExt;
use tempfile::NamedTempFile;

const WRITE: &str = "无法保存网络配置，原配置未更改";
const RESTORE: &str = "无法恢复旧服务，请检查 Hub 目录下的 .merged- 备份";
fn locked(home: &Path, p: &str) -> Result<(Config, fs::File)> {
    if !cfg!(target_os = "macos") || !valid_profile(p) {
        return Err("仅支持本机托管的 macOS Hub");
    }
    let dir = root(home).join(p);
    if !dir.is_dir() {
        return Err("未找到 Hub 服务");
    }
    install::private_dir(&dir)?;
    let lock = fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(false)
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW)
        .open(dir.join(".install.lock"))
        .map_err(|_| WRITE)?;
    lock.try_lock().map_err(|_| "此配置正在更新")?;
    let c = config(home, p)?;
    if !c.auto()
        || !c.desktop_status
        || !c.netbird_profile.as_deref().is_some_and(named)
        || c.runtime != dir.join("agentpocket-hub")
        || !managed_unit(&unit(home, p), &c)
    {
        return Err("需要已命名的 NetBird 网络和受管 Hub");
    }
    c.token()?;
    Ok((c, lock))
}

fn prepare_binding(mut c: Config, entry: NetworkBinding) -> Result<(NamedTempFile, PathBuf)> {
    if c.version != crate::VERSION {
        return Err("请先将主 Hub 更新到当前版本");
    }
    if !valid_profile(&entry.profile) {
        return Err("网络配置名无效");
    }
    if c.network_names().contains(&entry.netbird_profile.as_str()) {
        return Err("该网络已添加");
    }
    let token = c
        .token_file
        .with_file_name(format!("access-token.{}", entry.profile));
    c.networks.push(entry);
    c.format = 2;
    c.validate()?;
    if token.try_exists().map_err(|_| WRITE)? {
        return Err("目标网络令牌已存在");
    }
    let file = c.token_file.with_file_name("config.json");
    let body = serde_json::to_vec_pretty(&c).map_err(|_| WRITE)?;
    if body.len() > 65536 {
        return Err("网络配置过多");
    }
    Ok((install::stage(&file, &body, 0o600)?, token))
}

pub fn add_network(home: &Path, p: &str, expected: &str) -> Result<()> {
    let (c, _lock) = locked(home, p)?;
    let net = network(c.netbird_cli.as_deref())
        .filter(|n| n.connected && local(n.address))
        .ok_or("请先连接 NetBird")?;
    enroll(home, c, expected, net)
}

fn enroll(home: &Path, c: Config, expected: &str, net: crate::Network) -> Result<()> {
    if !named(expected) || net.profile.as_deref() != Some(expected) {
        return Err("当前网络已改变，请刷新后确认");
    }
    if profiles(home)
        .iter()
        .filter_map(|name| config(home, name).ok())
        .any(|cfg| cfg.network_names().contains(&expected))
    {
        return Err("此网络已有配置，请使用已有配置");
    }
    let profile = (2..)
        .map(|i| format!("network-{i}"))
        .find(|name| name != &c.profile && !c.networks.iter().any(|b| &b.profile == name))
        .unwrap();
    let entry = NetworkBinding {
        profile,
        netbird_profile: expected.to_owned(),
        bind: net.address,
        port: c.port,
    };
    let file = c.token_file.with_file_name("config.json");
    let (prepared, dest) = prepare_binding(c, entry)?;
    let key = format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    );
    install::stage(&dest, key.as_bytes(), 0o600)?
        .persist_noclobber(&dest)
        .map_err(|_| WRITE)?;
    if prepared.persist(file).is_err() {
        fs::remove_file(dest).map_err(|_| RESTORE)?;
        return Err(WRITE);
    }
    Ok(())
}

pub fn merge_network(home: &Path, owner: &str, source: &str) -> Result<()> {
    if owner == source {
        return Err("主服务与来源服务不能相同");
    }
    let (primary, _primary_lock) = locked(home, owner)?;
    let (old, _old_lock) = locked(home, source)?;
    if !old.networks.is_empty()
        || old.socket != primary.socket
        || old.rex_bin != primary.rex_bin
        || old.rex_socket != primary.rex_socket
        || old.netbird_cli != primary.netbird_cli
    {
        return Err("只能合并使用相同终端和 NetBird 客户端的单网络服务");
    }
    if service(owner).is_some()
        || service(source).is_some()
        || crate::server::monitor::active(&primary)
        || crate::server::monitor::active(&old)
    {
        return Err("请先停止要合并的两个 Hub");
    }
    let file = primary.token_file.with_file_name("config.json");
    let entry = NetworkBinding {
        profile: old.profile,
        netbird_profile: old.netbird_profile.ok_or(WRITE)?,
        bind: old.bind,
        port: old.port,
    };
    let (prepared, dest) = prepare_binding(primary, entry)?;
    let dir = root(home).join(source);
    let spec = unit(home, source);
    // The old directory and registration stay outside both discovery paths
    // for rollback. Move the original secret, never print or regenerate it.
    let backup = tempfile::Builder::new()
        .prefix(".merged-")
        .tempdir_in(root(home))
        .map_err(|_| WRITE)?;
    fs::set_permissions(
        backup.path(),
        std::os::unix::fs::PermissionsExt::from_mode(0o700),
    )
    .map_err(|_| WRITE)?;
    let backup = backup.keep();
    let retired = backup.join("service");
    let job = backup.join("launch-agent.disabled");
    let secret = retired.join("access-token");
    fs::rename(&spec, &job).map_err(|_| WRITE)?;
    let result = (|| {
        fs::rename(&dir, &retired).map_err(|_| WRITE)?;
        // Refuse to clobber a token if a concurrent operation created it.
        fs::hard_link(&secret, &dest).map_err(|_| WRITE)?;
        if prepared.persist(file).is_err() {
            fs::remove_file(&dest).map_err(|_| RESTORE)?;
            return Err(WRITE);
        }
        Ok(())
    })();
    if let Err(err) = result {
        if retired.exists() {
            fs::rename(&retired, &dir).map_err(|_| RESTORE)?;
        }
        fs::rename(job, spec).map_err(|_| RESTORE)?;
        return Err(err);
    }
    fs::remove_file(secret).map_err(|_| "合并成功，旧备份仍有令牌链接")?;
    Ok(())
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;
    use crate::Network;
    fn fixture(home: &Path, id: &str, network: &str, socket: &str) {
        let executable = home.join("fixture");
        fs::write(&executable, b"synthetic executable").unwrap();
        prepare(
            home,
            id,
            &executable,
            json!({
                "format":1,"profile":id,"bind":"100.80.10.20","port":8787,
                "netbirdProfile":network,"bindMode":"auto","socket":home.join(socket)
            }),
        )
        .unwrap();
    }
    #[test]
    fn enrollment_requires_confirmation_and_survives_a_stale_update() {
        let tmp = tempfile::tempdir().unwrap();
        let home = tmp.path();
        let id = "sample-enroll";
        fixture(home, id, "Studio", "demo.sock");
        let (c, _lock) = locked(home, id).unwrap();
        let stale = serde_json::to_value(&c).unwrap();
        let net = Network {
            address: c.bind,
            connected: true,
            profile: Some("New network".to_owned()),
        };
        assert!(enroll(home, c.clone(), "Other", net.clone()).is_err());
        assert!(config(home, id).unwrap().networks.is_empty());
        let job = fs::read(unit(home, id)).unwrap();
        let first = c.token().unwrap();
        enroll(home, c, "New network", net.clone()).unwrap();
        let c = config(home, id).unwrap();
        let key = c.on_network(Some(&net)).unwrap().token().unwrap();
        assert!(key != first && c.token().unwrap() == first);
        assert!(enroll(home, c, "New network", net.clone()).is_err());
        drop(_lock);
        assert!(install(
            home,
            id,
            &home.join("fixture"),
            stale,
            InstallMode::Update,
            None
        )
        .is_err());
        let stored = config(home, id).unwrap();
        assert!(stored.on_network(Some(&net)).unwrap().token().unwrap() == key);
        assert_eq!(profiles(home), vec![id]);
        assert_eq!(fs::read(unit(home, id)).unwrap(), job);
    }
    #[test]
    fn merge_keeps_both_pairings_through_service_update() {
        let tmp = tempfile::tempdir().unwrap();
        let home = tmp.path();
        let a = "sample-merge-a";
        let b = "sample-merge-b";
        fixture(home, a, "Studio", "demo.sock");
        fixture(home, b, "Lab", "demo.sock");
        let first = config(home, a).unwrap().token().unwrap();
        let second = config(home, b).unwrap().token().unwrap();
        let spec = fs::read(unit(home, a)).unwrap();
        merge_network(home, a, b).unwrap();
        assert_eq!(profiles(home), vec![a]);
        assert!(!unit(home, b).exists());
        assert!(!root(home).join(b).exists());
        assert_eq!(fs::read(unit(home, a)).unwrap(), spec);
        let cfg = config(home, a).unwrap();
        let before = serde_json::to_value(&cfg).unwrap();
        assert!(!before.to_string().contains(&second));
        install(
            home,
            a,
            &home.join("fixture"),
            before,
            InstallMode::Update,
            None,
        )
        .unwrap();
        let cfg = config(home, a).unwrap();
        assert_eq!(cfg.network_names(), ["Studio", "Lab"]);
        assert!(cfg.token().unwrap() == first);
        let lab = Network {
            address: cfg.bind,
            profile: Some("Lab".into()),
            connected: true,
        };
        let selected = cfg.on_network(Some(&lab)).unwrap();
        assert!(selected.token().unwrap() == second && first != second);
        fs::remove_file(&selected.token_file).unwrap();
        assert!(cfg.on_network(Some(&lab)).unwrap().token().is_err());
        assert!(cfg.token().unwrap() == first);
    }
    #[test]
    fn unrelated_or_duplicate_networks_do_not_modify_either_service() {
        let tmp = tempfile::tempdir().unwrap();
        let home = tmp.path();
        let primary = "sample-locked-a";
        fixture(home, primary, "Studio", "a.sock");
        let before = fs::read(root(home).join(primary).join("config.json")).unwrap();
        for (id, network, socket) in [
            ("sample-locked-b", "Lab", "b.sock"),
            ("sample-locked-c", "Studio", "a.sock"),
            ("sample-locked-d", "Lab", "a.sock"),
        ] {
            fixture(home, id, network, socket);
            let c = config(home, id).unwrap();
            let old = c.token().unwrap();
            let job = fs::read(unit(home, id)).unwrap();
            if id.ends_with('d') {
                fs::write(
                    root(home).join(primary).join(format!("access-token.{id}")),
                    b"exists",
                )
                .unwrap();
            }
            assert!(merge_network(home, primary, id).is_err());
            assert!(config(home, id).unwrap().token().unwrap() == old);
            assert_eq!(fs::read(unit(home, id)).unwrap(), job);
            assert_eq!(
                fs::read(root(home).join(primary).join("config.json")).unwrap(),
                before
            );
        }
    }
}
