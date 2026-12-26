use agentpocket_hub::{local, management as hub, network, run, valid_profile, Config, Result};
use qrcode::{render::unicode::Dense1x2, QrCode};
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    env,
    io::IsTerminal,
    net::Ipv4Addr,
    os::unix::net::UnixStream,
    path::{Path, PathBuf},
    process::Command,
};

const HELP: &str = r#"AgentPocket Hub
  agentpocket-hub install [--dry-run] [options]    Install and start a profile
  agentpocket-hub init [--dry-run] [options]       Configure foreground use only
  agentpocket-hub update [--profile NAME]          Upgrade a stopped profile in place
  agentpocket-hub merge-network --profile NAME --from OTHER   Merge two stopped macOS services
  agentpocket-hub start|stop|restart|status|doctor|logs|uninstall [--profile NAME]
  agentpocket-hub pair [--profile NAME]           Show QR and code in a private terminal
  agentpocket-hub run [--profile NAME]            Start in the foreground
  agentpocket-hub serve --config FILE             Run an explicit configuration

Options: --profile NAME  --bind NETBIRD_IPV4  --port PORT  --socket HERDR_SOCKET
         --rex-bin REX_CLI  --rex-socket REX_SOCKET  --token-file PRIVATE_FILE
Without --bind, Hub detects the current NetBird network. Loopback is for local use.
"#;
const BAD: &str = "参数无效，请查看 agentpocket-hub --help";
type Options<'a> = BTreeMap<&'a str, &'a str>;
fn parse<'a>(op: &str, argv: &'a [String]) -> Result<Options<'a>> {
    let mut iter = argv.iter();
    let mut opts = Options::new();
    let create = matches!(op, "install" | "init" | "setup");
    while let Some(arg) = iter.next() {
        let key = arg.as_str();
        let value = match key {
            "--from" if op == "merge-network" => iter.next().ok_or(BAD)?.as_str(),
            "--dry-run" if create => "",
            "--profile" => iter.next().ok_or(BAD)?.as_str(),
            "--bind" | "--port" | "--socket" | "--rex-bin" | "--rex-socket" | "--token-file"
                if create =>
            {
                iter.next().ok_or(BAD)?.as_str()
            }
            _ => return Err(BAD),
        };
        if value.starts_with("--")
            || (value.is_empty() && key != "--dry-run")
            || opts.insert(key, value).is_some()
        {
            return Err(BAD);
        }
    }
    Ok(opts)
}
fn select(home: &Path, requested: Option<&&str>, create: bool) -> Result<String> {
    if let Some(p) = requested {
        return valid_profile(p).then(|| p.to_string()).ok_or(BAD);
    }
    if create {
        return Ok("default".into());
    }
    let profiles = hub::profiles(home);
    match profiles.as_slice() {
        [] => Err("尚未配置 Hub，请先执行 agentpocket-hub install"),
        [p] => Ok(p.clone()),
        _ => Err("本机有多份配置，请用 --profile 指定名称"),
    }
}
fn rex_endpoint(bin: &Path, socket: Option<&Path>) -> Result<PathBuf> {
    if !bin.is_absolute() || socket.is_some_and(|p| !p.is_absolute()) {
        return Err(BAD);
    }
    let mut cmd = Command::new(bin);
    cmd.env_remove("REX_SERVER")
        .env_remove("REX_SESSION")
        .env_remove("REX_BLOCK")
        .args(["--autostart=false", "--color=never"]);
    if let Some(p) = socket {
        cmd.arg("-S").arg(format!("unix://{}", p.display()));
    }
    let data = run(cmd.args(["server", "status", "--json"]), 4)?;
    let status: Value = serde_json::from_str(&data).map_err(|_| "无法读取 Rex 状态")?;
    status["endpoint"]
        .as_str()
        .and_then(|s| s.strip_prefix("unix://"))
        .map(PathBuf::from)
        .filter(|p| p.is_absolute() && socket.is_none_or(|s| s == p))
        .ok_or("未检测到指定的本机 Rex 服务")
}
fn settings(home: &Path, profile: &str, opts: &Options) -> Result<Value> {
    let (bind, mode, net_profile) = if let Some(ip) = opts.get("--bind") {
        (ip.parse::<Ipv4Addr>().map_err(|_| BAD)?, "manual", None)
    } else {
        let n = network(None)
            .filter(|n| n.connected)
            .ok_or("未检测到已连接的 NetBird 网络")?;
        (n.address, "auto", n.profile)
    };
    if !local(bind) {
        return Err("请使用本机的 NetBird IPv4 或 127.0.0.1");
    }
    let port = opts
        .get("--port")
        .unwrap_or(&"8787")
        .parse::<u16>()
        .ok()
        .filter(|n| *n != 0)
        .ok_or(BAD)?;
    let rex = opts.get("--rex-bin").map(PathBuf::from);
    let rex_addr = opts.get("--rex-socket").map(Path::new);
    if rex_addr.is_some() && rex.is_none() {
        return Err("--rex-socket 需要 --rex-bin");
    }
    let rex_socket = rex
        .as_deref()
        .map(|bin| rex_endpoint(bin, rex_addr))
        .transpose()?;
    let mut core = opts.get("--socket").map(PathBuf::from);
    if core.is_none() {
        let session = env::var("HC_SESSION").unwrap_or_else(|_| "default".into());
        let base = env::var_os("XDG_STATE_HOME")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .unwrap_or_else(|| home.join(".local/state"));
        let path = env::var_os("HC_SOCKET")
            .map(PathBuf::from)
            .unwrap_or_else(|| {
                base.join("herdr-core")
                    .join(&session)
                    .join(format!("{session}.sock"))
            });
        if path.is_absolute() && UnixStream::connect(&path).is_ok() {
            core = Some(path);
        }
    }
    if core.is_none() && rex.is_none() {
        return Err("请先打开 Herdr，或指定 --socket / --rex-bin");
    }
    if core.as_ref().is_some_and(|p| !p.is_absolute()) || core == rex_socket {
        return Err(BAD);
    }
    Ok(
        json!({"format":1,"profile":profile,"socket":core,"rexBin":rex,"rexSocket":rex_socket,
        "bind":bind,"bindMode":mode,"netbirdProfile":net_profile,"port":port}),
    )
}
fn pair(home: &Path, p: &str) -> Result<()> {
    if !std::io::stdout().is_terminal() {
        return Err("配对码含访问令牌，请在交互式终端中执行 pair");
    }
    let owner = hub::config(home, p)?;
    let net = owner
        .auto()
        .then(|| network(owner.netbird_cli.as_deref()))
        .flatten();
    let c = owner.on_network(net.as_ref())?;
    let token = c.token()?;
    let info = hub::inspect(home, p, true)?;
    let origin = info["origin"].as_str().ok_or(BAD)?;
    if info["profile"] != c.profile || c.token()? != token {
        return Err("令牌已改变，请重新配对");
    }
    let code = hub::connection_code(&c.profile, origin, &token);
    let qr = QrCode::new(&code).map_err(|_| "无法生成配对码")?;
    println!(
        "仅供本人扫码，请勿分享或截图。\n{}\n{}",
        qr.render::<Dense1x2>()
            .dark_color(Dense1x2::Light)
            .light_color(Dense1x2::Dark)
            .build(),
        code
    );
    Ok(())
}
pub fn execute(args: &[String]) -> Result<Option<Config>> {
    let op = args.first().map(String::as_str).unwrap_or("--help");
    match op {
        "-V" | "--version" => {
            println!("{}", agentpocket_hub::VERSION);
            return Ok(None);
        }
        "-h" | "--help" | "help" => {
            print!("{HELP}");
            return Ok(None);
        }
        "serve" if args.len() == 3 && args[1] == "--config" => {
            return Config::load(Path::new(&args[2])).map(Some)
        }
        "run" | "install" | "setup" | "init" | "update" | "status" | "doctor" | "pair"
        | "merge-network" | "start" | "stop" | "restart" | "uninstall" | "logs" => (),
        _ => return Err(BAD),
    }
    let opts = parse(op, &args[1..])?;
    let home = env::var_os("HOME")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .ok_or("未找到主目录")?;
    let p = select(
        &home,
        opts.get("--profile"),
        matches!(op, "install" | "init" | "setup"),
    )?;
    match op {
        "install" | "init" | "setup" | "update" => {
            let mode = match op {
                "init" => hub::InstallMode::Init,
                "update" => hub::InstallMode::Update,
                _ => hub::InstallMode::Install,
            };
            let data = if op == "update" {
                serde_json::to_value(hub::config(&home, &p)?).map_err(|_| BAD)?
            } else {
                settings(&home, &p, &opts)?
            };
            if opts.contains_key("--dry-run") {
                println!(
                    "AgentPocket Hub · {p} · port {} · Herdr={} · Rex={} · dry run",
                    data["port"],
                    data["socket"].is_string(),
                    data["rexBin"].is_string()
                );
                return Ok(None);
            }
            hub::install(
                &home,
                &p,
                &env::current_exe().map_err(|_| "未找到 Hub 程序")?,
                data,
                mode,
                opts.get("--token-file").map(Path::new),
            )?;
            let next = match mode {
                hub::InstallMode::Init => "run",
                hub::InstallMode::Update => "start",
                _ => "pair",
            };
            println!("AgentPocket Hub · {p}\nagentpocket-hub {next} --profile {p}");
        }
        "merge-network" => {
            if !opts.contains_key("--profile") {
                return Err(BAD);
            }
            hub::merge_network(&home, &p, opts.get("--from").ok_or(BAD)?)?;
            println!("已合并网络并移除原独立服务。启动主 Hub 后将自动匹配网络。");
        }
        "pair" => pair(&home, &p)?,
        "run" => return hub::config(&home, &p).map(Some),
        "status" | "doctor" => {
            let v = hub::inspect(&home, &p, false)?;
            println!(
                "AgentPocket Hub · {p} · {}\nrunning={} healthy={} network={} sessions={}",
                v["version"].as_str().unwrap_or("-"),
                v["running"],
                v["healthy"],
                v["network"],
                v["stats"]["total"]
            );
            if let Some(issue) = v["issue"].as_str() {
                println!("{issue}");
                if op == "doctor" {
                    return Err("请检查 Hub 状态");
                }
            }
        }
        "uninstall" => hub::uninstall(&home, &p)?,
        "logs" => println!("{}", hub::logs(&home, &p)?),
        _ => hub::control(&home, &p, op)?,
    }
    Ok(None)
}
