//! Local shortcuts only. The webview cannot supply an executable, arguments or URL.
use objc2_app_kit::NSWorkspace;
use objc2_foundation::{NSBundle, NSString, NSURL};
use serde_json::Value;
use std::path::{Path, PathBuf};

const APP_ID: &str = "io.netbird.client";
const GUIDE: &str = "https://docs.netbird.io/get-started/install/macos";

fn application(home: &Path) -> Option<PathBuf> {
    let workspace = NSWorkspace::sharedWorkspace();
    let registered = workspace
        .URLForApplicationWithBundleIdentifier(&NSString::from_str(APP_ID))
        .filter(|url| url.isFileURL())
        .and_then(|url| url.path())
        .map(|s| PathBuf::from(s.to_string()));
    // A fresh installation may not yet have been registered with Launch Services.
    [
        PathBuf::from("/Applications/NetBird.app"),
        home.join("Applications/NetBird.app"),
    ]
    .into_iter()
    .chain(registered)
    .find(|path| is_client(path))
}
fn is_client(path: &Path) -> bool {
    if !path.is_absolute()
        || path.extension().is_none_or(|ext| ext != "app")
        || path.components().any(|c| c.as_os_str() == ".Trash")
        || !path.is_dir()
    {
        return false;
    }
    let Some(path) = path.to_str() else {
        return false;
    };
    let url = NSURL::fileURLWithPath(&NSString::from_str(path));
    NSBundle::bundleWithURL(&url).is_some_and(|app| {
        app.bundleIdentifier()
            .is_some_and(|id| id.to_string() == APP_ID)
            && app
                .executablePath()
                .is_some_and(|exe| Path::new(&exe.to_string()).is_file())
    })
}
pub fn shortcut(home: &Path, op: &str) -> Result<Value, &'static str> {
    let url = match op {
        "netBirdInstalled" => return Ok(Value::Bool(application(home).is_some())),
        "openNetBird" => {
            let app = application(home).ok_or("找不到 NetBird 应用，请重新检查安装。")?;
            NSURL::fileURLWithPath(&NSString::from_str(
                app.to_str().ok_or("无法读取 NetBird 路径")?,
            ))
        }
        "installGuide" => {
            NSURL::URLWithString(&NSString::from_str(GUIDE)).ok_or("安装指南地址无效")?
        }
        _ => return Err("不支持此操作"),
    };
    if !NSWorkspace::sharedWorkspace().openURL(&url) {
        return Err(if op == "openNetBird" {
            "无法打开 NetBird，请检查应用是否完整。"
        } else {
            "无法打开安装指南，请检查默认浏览器。"
        });
    }
    Ok(Value::Null)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_arbitrary_shortcut_targets() {
        let directory = Path::new("/tmp");
        assert!(shortcut(directory, "https://example.org").is_err());
        assert!(shortcut(directory, "/bin/sh").is_err());
        assert!(!is_client(directory));
        assert!(!is_client(Path::new("NetBird.app")));
        assert!(!is_client(Path::new("/Applications/Finder.app")));
    }
    #[test]
    fn detects_installed_client_without_opening_it() {
        let detected = shortcut(Path::new("/tmp"), "netBirdInstalled").unwrap();
        assert!(detected.is_boolean());
        if Path::new("/Applications/NetBird.app/Contents/MacOS/netbird-ui").is_file() {
            assert_eq!(detected, true);
        }
    }
}
