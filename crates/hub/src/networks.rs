//! One service owns the terminal endpoints. Only the selected NetBird
//! connection supplies the HTTP address, pairing label and credential.
use crate::{private, valid_profile, Config, Network, Result};
use serde::{Deserialize, Serialize};
use std::{collections::HashSet, net::Ipv4Addr};

#[derive(Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NetworkBinding {
    pub profile: String,
    pub netbird_profile: String,
    pub bind: Ipv4Addr,
    pub port: u16,
}

pub(crate) fn named(name: &str) -> bool {
    !name.trim().is_empty()
        && name.trim() == name
        && name.len() <= 256
        && !name.chars().any(char::is_control)
}

impl Config {
    pub(crate) fn valid_networks(&self) -> bool {
        if self.networks.is_empty() {
            return self.format == 1;
        }
        // Older binaries must refuse this format instead of silently dropping
        // the extra credentials on update. Unnamed networks cannot share a Hub.
        let Some(primary) = self.netbird_profile.as_deref() else {
            return false;
        };
        if self.format != 2
            || !self.auto()
            || !self.desktop_status
            || !named(primary)
            || self.bind.is_loopback()
            || self.networks.len() > 32
            || self.token_file.file_name().and_then(|s| s.to_str()) != Some("access-token")
        {
            return false;
        }
        let mut ids = HashSet::from([self.profile.as_str()]);
        let mut names = HashSet::from([primary]);
        self.networks.iter().all(|entry| {
            valid_profile(&entry.profile)
                && named(&entry.netbird_profile)
                && entry.port != 0
                && private(entry.bind)
                && !entry.bind.is_loopback()
                && ids.insert(&entry.profile)
                && names.insert(&entry.netbird_profile)
        })
    }

    pub fn network_names(&self) -> Vec<&str> {
        self.netbird_profile
            .iter()
            .chain(self.networks.iter().map(|entry| &entry.netbird_profile))
            .map(String::as_str)
            .collect()
    }

    // The owner and all extra tokens live in the same private directory as
    // the status socket. A network name is never used as a path.
    pub fn on_network(&self, net: Option<&Network>) -> Result<Self> {
        let mut selected = self.clone();
        if !self.networks.is_empty() {
            self.validate()?;
            let name = net
                .and_then(|n| n.profile.as_deref())
                .ok_or("未检测到 NetBird 网络名称")?;
            if self.netbird_profile.as_deref() != Some(name) {
                let binding = self
                    .networks
                    .iter()
                    .find(|entry| entry.netbird_profile == name)
                    .ok_or("当前 NetBird 网络未添加到 Hub")?;
                selected.profile.clone_from(&binding.profile);
                selected.bind = binding.bind;
                selected.port = binding.port;
                selected.netbird_profile = Some(name.to_owned());
                selected.token_file = self
                    .token_file
                    .with_file_name(format!("access-token.{}", binding.profile));
            }
            selected.networks.clear();
            selected.format = 1;
        }
        Ok(selected)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn config() -> Config {
        serde_json::from_value(json!({
          "format":2,"profile":"studio","version":"1","runtime":"/tmp/hub",
          "bind":"100.80.10.20","bindMode":"auto","netbirdProfile":"Studio",
          "port":8787,"socket":"/tmp/demo.sock","tokenFile":"/tmp/access-token",
          "desktopStatus":true,"networks":[{"profile":"lab","netbirdProfile":"Lab","bind":"100.80.10.20","port":8888}]
        })).unwrap()
    }
    #[test]
    fn overlapping_addresses_are_never_used_as_network_identity() {
        let cfg = config();
        let mut net = Network {
            address: cfg.bind,
            profile: Some("Studio".into()),
            connected: true,
        };
        let a = cfg.on_network(Some(&net)).unwrap();
        assert_eq!(a.profile, "studio");
        assert_eq!(a.token_file, cfg.token_file);
        net.profile = Some("Lab".into());
        assert!(a.address(Some(&net), Some(net.address)).is_err());
        let b = cfg.on_network(Some(&net)).unwrap();
        assert_eq!(b.profile, "lab");
        assert_eq!(b.port, 8888);
        assert_eq!(b.token_file.file_name().unwrap(), "access-token.lab");
        assert_eq!(b.socket, a.socket);
        net.address = "100.80.10.31".parse().unwrap();
        assert_eq!(b.address(Some(&net), None).unwrap(), net.address);
        net.connected = false;
        assert!(b.address(Some(&net), None).is_err());
        net.connected = true;
        for profile in [None, Some("Unknown".into()), Some("lab".into())] {
            net.profile = profile;
            assert!(cfg.on_network(Some(&net)).is_err());
        }
        assert!(cfg.on_network(None).is_err());
    }
    #[test]
    fn ambiguous_networks_and_invalid_paths_are_rejected() {
        let cfg = config();
        cfg.validate().unwrap();
        for change in [
            json!({"profile":"studio"}),
            json!({"profile":"../outside"}),
            json!({"netbirdProfile":"Studio"}),
            json!({"netbirdProfile":""}),
            json!({"port":0}),
            json!({"bind":"0.0.0.0"}),
            json!({"bind":"127.0.0.1"}),
        ] {
            let mut value = serde_json::to_value(&cfg).unwrap();
            value["networks"][0]
                .as_object_mut()
                .unwrap()
                .extend(change.as_object().unwrap().clone());
            assert!(serde_json::from_value::<Config>(value)
                .unwrap()
                .validate()
                .is_err());
        }
        let mut legacy = cfg;
        legacy.format = 1;
        assert!(legacy.validate().is_err());
        legacy.networks.clear();
        legacy.validate().unwrap();
        assert!(serde_json::to_value(&legacy)
            .unwrap()
            .get("networks")
            .is_none());
    }
}
