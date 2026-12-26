mod cli;
use agentpocket_hub::{local, network, server};
use std::{env, future::IntoFuture, time::Duration};
#[tokio::main]
async fn main() -> Result<(), &'static str> {
    let args: Vec<_> = env::args().skip(1).collect();
    let Some(cfg) = cli::execute(&args)? else {
        return Ok(());
    };
    let net = cfg
        .auto()
        .then(|| network(cfg.netbird_cli.as_deref()))
        .flatten();
    let ip = cfg.address(net.as_ref(), None)?;
    if !local(ip) {
        return Err("Hub 地址不属于本机");
    }
    let (app, monitor) = server::endpoints(&cfg)?;
    let listener = tokio::net::TcpListener::bind((ip, cfg.port))
        .await
        .map_err(|_| "Hub 端口不可用")?;
    let status = monitor.bind(listener.local_addr().map_err(|_| "无法读取监听地址")?)?;
    println!("AgentPocket Hub {} 已启动", env!("CARGO_PKG_VERSION"));
    let watch = async move {
        loop {
            tokio::time::sleep(Duration::from_secs(15)).await;
            let cli = cfg.netbird_cli.clone();
            if !local(ip)
                || (cfg.auto()
                    && tokio::task::spawn_blocking(move || network(cli.as_deref()))
                        .await
                        .ok()
                        .flatten()
                        .as_ref()
                        .and_then(|n| cfg.address(Some(n), Some(ip)).ok())
                        != Some(ip))
            {
                break;
            }
        }
    };
    tokio::select! {
      r=status.run()=>r,
      _=watch=>Err("Hub 网络已改变，请重新检测"),
      r=axum::serve(listener,app).into_future()=>r.map_err(|_|"Hub 已退出")
    }
}
