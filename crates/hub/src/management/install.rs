//! The desktop and the CLI install the same standalone binary per profile.
use super::*;
use std::io::Write;
use std::os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt, PermissionsExt};
use tempfile::NamedTempFile;

#[derive(Clone, Copy, PartialEq)]
pub enum InstallMode {
    Init,    // foreground use, no OS registration
    Desktop, // registered on login, user starts it from the desktop
    Install, // register and start
    Update,  // replace a stopped installation
}
const WRITE_ERROR: &str = "无法写入 Hub 配置或程序";
pub(super) fn stage(path: &Path, data: &[u8], mode: u32) -> Result<NamedTempFile> {
    let mut file =
        NamedTempFile::new_in(path.parent().ok_or(WRITE_ERROR)?).map_err(|_| WRITE_ERROR)?;
    file.write_all(data).map_err(|_| WRITE_ERROR)?;
    file.as_file()
        .set_permissions(fs::Permissions::from_mode(mode))
        .map_err(|_| WRITE_ERROR)?;
    file.as_file().sync_all().map_err(|_| WRITE_ERROR)?;
    Ok(file)
}
pub(super) fn private_dir(dir: &Path) -> Result<()> {
    fs::DirBuilder::new()
        .mode(0o700)
        .recursive(true)
        .create(dir)
        .map_err(|_| WRITE_ERROR)?;
    let meta = fs::symlink_metadata(dir).map_err(|_| WRITE_ERROR)?;
    if !meta.is_dir() || meta.uid() != unsafe { libc::geteuid() } || meta.mode() & 0o077 != 0 {
        return Err("Hub 配置目录必须属于当前用户，权限为 0700");
    }
    Ok(())
}
pub(super) fn prepare(home: &Path, p: &str, binary: &Path, settings: Value) -> Result<()> {
    install(home, p, binary, settings, InstallMode::Desktop, None)
}
pub fn install(
    home: &Path,
    p: &str,
    binary: &Path,
    mut settings: Value,
    mode: InstallMode,
    token_source: Option<&Path>,
) -> Result<()> {
    if !valid_profile(p) || !home.is_absolute() || !binary.is_file() || !settings.is_object() {
        return Err("配置名、主目录或 Hub 程序无效");
    }
    let dir = root(home).join(p);
    let file = dir.join("config.json");
    let token = dir.join("access-token");
    let program = dir.join("agentpocket-hub");
    let agent = unit(home, p);
    let update = mode == InstallMode::Update;
    let managed = mode != InstallMode::Init;
    if !update && (dir.exists() || agent.exists()) {
        return Err("已有同名配置，请使用 start 或 update，原配置未变更");
    }
    if update {
        let old = config(home, p)?;
        old.token()?;
        if token_source.is_some() {
            return Err("更新沿用原令牌");
        }
        if agent.exists() && !managed_unit(&agent, &old) {
            return Err("现有服务文件与配置不匹配，已取消更新");
        }
        if crate::server::monitor::active(&old)
            || service(p).is_some_and(|s| running(&s) || cfg!(target_os = "macos"))
        {
            return Err("请先停止此配置的后台服务，再执行 update");
        }
    }
    settings["desktopStatus"] = json!(true);
    settings["tokenFile"] = json!(token);
    settings["runtime"] = json!(program);
    settings["version"] = json!(crate::VERSION);
    let cfg: Config = serde_json::from_value(settings).map_err(|_| "Hub 配置不完整")?;
    if cfg.profile != p {
        return Err("配置名称不匹配");
    }
    cfg.validate()?;
    if mode == InstallMode::Install {
        std::net::TcpListener::bind((cfg.bind, cfg.port))
            .map_err(|_| "此端口已占用或不可用，请指定其他端口")?;
    }
    let data = serde_json::to_vec_pretty(&cfg).map_err(|_| WRITE_ERROR)?;
    let spec = unit_data(&cfg, cfg!(target_os = "macos"))?;
    let secret = if let Some(path) = token_source {
        Config {
            token_file: path.into(),
            ..cfg.clone()
        }
        .token()?
    } else if !update {
        format!(
            "{}{}",
            uuid::Uuid::new_v4().simple(),
            uuid::Uuid::new_v4().simple()
        )
    } else {
        String::new()
    };
    let bytes = fs::read(binary).map_err(|_| "无法读取 Hub 程序")?;
    if !update {
        fs::DirBuilder::new()
            .mode(0o700)
            .recursive(true)
            .create(dir.parent().unwrap())
            .map_err(|_| WRITE_ERROR)?;
        fs::DirBuilder::new()
            .mode(0o700)
            .create(&dir)
            .map_err(|_| WRITE_ERROR)?;
    }
    private_dir(&dir)?;
    let lock = fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW)
        .open(dir.join(".install.lock"))
        .map_err(|_| WRITE_ERROR)?;
    lock.try_lock().map_err(|_| "此配置正在安装或更新")?;
    // Enrollment may have finished after the caller read the old settings.
    // Never overwrite an added network with a stale update snapshot.
    if update && config(home, p)?.networks != cfg.networks {
        return Err("网络列表已更改，请刷新后重新更新");
    }
    let mut changes = Vec::new();
    let result = (|| -> Result<()> {
        if managed {
            fs::DirBuilder::new()
                .mode(0o700)
                .recursive(true)
                .create(agent.parent().unwrap())
                .map_err(|_| WRITE_ERROR)?;
        }
        let mut plan = vec![
            (&program, bytes.as_slice(), 0o700),
            (&file, data.as_slice(), 0o600),
        ];
        if !update {
            plan.push((&token, secret.as_bytes(), 0o600));
        }
        if managed {
            plan.push((&agent, spec.as_slice(), 0o600));
        }
        for (path, body, permissions) in plan {
            let tmp = stage(path, body, permissions)?;
            let backup = if update && path.exists() {
                let meta = fs::symlink_metadata(path).map_err(|_| WRITE_ERROR)?;
                if !meta.is_file() || meta.uid() != unsafe { libc::geteuid() } {
                    return Err(WRITE_ERROR);
                }
                Some(stage(
                    path,
                    &fs::read(path).map_err(|_| WRITE_ERROR)?,
                    meta.mode() & 0o777,
                )?)
            } else {
                None
            };
            if backup.is_some() {
                tmp.persist(path).map_err(|_| WRITE_ERROR)?;
            } else {
                tmp.persist_noclobber(path).map_err(|_| WRITE_ERROR)?;
            }
            changes.push((path, backup));
        }
        config(home, p)?.token()?;
        if matches!(mode, InstallMode::Install | InstallMode::Update) {
            register(p)?;
        }
        Ok(())
    })();
    if let Err(e) = result {
        for (path, backup) in changes.into_iter().rev() {
            if let Some(tmp) = backup {
                tmp.persist(path).map_err(|_| "恢复原配置失败")?;
            } else {
                let _ = fs::remove_file(path);
            }
        }
        if !update {
            let _ = fs::remove_file(dir.join(".install.lock"));
            let _ = fs::remove_dir(&dir);
        }
        return Err(e);
    }
    if mode == InstallMode::Install {
        control(home, p, "start")?;
    }
    Ok(())
}
