mod cli;
#[cfg(test)]
mod network_tests;

use agentpocket_hub::{local, network, server, Config, Network, Result};
use std::{
    env,
    future::{Future, IntoFuture},
    net::{Ipv4Addr, TcpListener},
    time::Duration,
};

const CHECK_NETWORK: Duration = Duration::from_secs(4);

fn resolve(owner: &Config, net: Option<&Network>) -> Result<(Config, Ipv4Addr)> {
    let selected = owner.on_network(net)?;
    let ip = selected.address(net, None)?;
    if !local(ip) {
        return Err("Hub 地址不属于本机");
    }
    Ok((selected, ip))
}

fn main() -> Result<()> {
    let args: Vec<_> = env::args().skip(1).collect();
    let Some(mut owner) = cli::execute(&args)? else {
        return Ok(());
    };
    let managed = owner.desktop_status && owner.auto();
    let config_file = owner.token_file.with_file_name("config.json");
    loop {
        let net = owner
            .auto()
            .then(|| network(owner.netbird_cli.as_deref()))
            .flatten();
        match resolve(&owner, net.as_ref()) {
            Ok((selected, ip)) => {
                let listener =
                    TcpListener::bind((ip, selected.port)).map_err(|_| "Hub 端口不可用")?;
                serve(&selected, listener, changed(&selected, ip))?;
                if !managed {
                    return Err("Hub 网络已改变，请重新检测");
                }
            }
            Err(error) if !managed => return Err(error),
            // Stay unloaded at the HTTP layer on unknown or disconnected
            // networks. Never fall back to a wildcard or the previous token.
            Err(_) => std::thread::sleep(CHECK_NETWORK),
        }
        // A network can be enrolled from the desktop while we are waiting.
        // Only reload a canonical managed config. Explicit foreground paths
        // must not accidentally pick up an unrelated configuration.
        if owner.runtime.parent() == owner.token_file.parent()
            && (args.first().is_some_and(|op| op == "run")
                || args
                    .get(2)
                    .is_some_and(|arg| std::path::Path::new(arg) == config_file))
        {
            let next = Config::load(&config_file)?;
            if next.profile != owner.profile
                || next.token_file != owner.token_file
                || !next.auto()
                || !next.desktop_status
            {
                return Err("Hub 配置已改变，请重新启动");
            }
            owner = next;
        }
    }
}

// Each network has its own runtime and gateway ID. Dropping just the TCP
// listener would leave old keep-alive requests and screen streams alive.
#[tokio::main]
async fn serve(
    cfg: &Config,
    listener: TcpListener,
    changed: impl Future<Output = ()>,
) -> Result<()> {
    let (app, monitor) = server::endpoints(cfg)?;
    listener
        .set_nonblocking(true)
        .map_err(|_| "无法配置监听端口")?;
    let listener = tokio::net::TcpListener::from_std(listener).map_err(|_| "无法使用监听端口")?;
    let status = monitor.bind(listener.local_addr().map_err(|_| "无法读取监听地址")?)?;
    println!("AgentPocket Hub {} 已启动", env!("CARGO_PKG_VERSION"));
    tokio::select! {
      r=status.run()=>r,
      _=changed=>Ok(()),
      r=axum::serve(listener,app).into_future()=>r.map_err(|_|"Hub 已退出")
    }
}

async fn changed(cfg: &Config, ip: Ipv4Addr) {
    loop {
        tokio::time::sleep(if cfg.auto() {
            CHECK_NETWORK
        } else {
            Duration::from_secs(15)
        })
        .await;
        if !local(ip) {
            return;
        }
        if cfg.auto() {
            let cli = cfg.netbird_cli.clone();
            let net = tokio::task::spawn_blocking(move || network(cli.as_deref()))
                .await
                .ok()
                .flatten();
            if cfg.address(net.as_ref(), Some(ip)).ok() != Some(ip) {
                return;
            }
        }
    }
}
