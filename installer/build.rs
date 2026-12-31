use std::env;
use std::path::PathBuf;

fn main() {
    println!("cargo:rustc-check-cfg=cfg(has_embedded_payload)");
    println!("cargo:rustc-check-cfg=cfg(has_embedded_uninstaller)");
    println!("cargo:rerun-if-env-changed=POKAT_NSIS_PAYLOAD");
    println!("cargo:rerun-if-env-changed=POKAT_UNINSTALLER_PATH");
    println!("cargo:rerun-if-env-changed=POKAT_BIN_ROLE");
    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rerun-if-changed=../src-tauri/icons/icon.ico");
    println!("cargo:rerun-if-changed=assets/app-icon-256.png");
    println!("cargo:rerun-if-changed=assets/wordmark-dark-2x.png");

    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap());
    let is_uninstaller = env::var("POKAT_BIN_ROLE").as_deref() == Ok("uninstaller");

    if !is_uninstaller {
        let payload_path = env::var_os("POKAT_NSIS_PAYLOAD")
            .map(PathBuf::from)
            .unwrap_or_else(|| {
                manifest_dir
                    .join("..")
                    .join("src-tauri")
                    .join("target")
                    .join("release")
                    .join("bundle")
                    .join("nsis")
                    .join("Pokat_1.2.0_x64-nsis-core.exe")
            });

        if payload_path.exists() {
            let canonical = payload_path
                .canonicalize()
                .unwrap_or_else(|_| payload_path.clone());
            let cleaned = canonical
                .to_string_lossy()
                .trim_start_matches(r"\\?\")
                .to_string();
            println!("cargo:rerun-if-changed={cleaned}");
            println!("cargo:rustc-env=POKAT_PAYLOAD_PATH={cleaned}");
            println!("cargo:rustc-cfg=has_embedded_payload");
        }

        if let Some(uninst_path) = env::var_os("POKAT_UNINSTALLER_PATH").map(PathBuf::from) {
            if uninst_path.exists() {
                let canonical = uninst_path
                    .canonicalize()
                    .unwrap_or_else(|_| uninst_path.clone());
                let cleaned = canonical
                    .to_string_lossy()
                    .trim_start_matches(r"\\?\")
                    .to_string();
                println!("cargo:rerun-if-changed={cleaned}");
                println!("cargo:rustc-env=POKAT_UNINSTALLER_PATH={cleaned}");
                println!("cargo:rustc-cfg=has_embedded_uninstaller");
            }
        }
    }

    if env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        let mut res = tauri_winres::WindowsResource::new();
        let icon_path = manifest_dir
            .join("..")
            .join("src-tauri")
            .join("icons")
            .join("icon.ico");
        if icon_path.exists() {
            res.set_icon(&icon_path.to_string_lossy());
        }
        res.set("ProductName", "Pokat");
        res.set("CompanyName", "Pokat");
        res.set("ProductVersion", "1.2.0");
        res.set("FileVersion", "1.2.0");

        let (file_desc, orig_name, internal_name, asm_name, asm_desc) = if is_uninstaller {
            (
                "Pokat 제거 프로그램",
                "pokat-uninstall.exe",
                "pokat-uninstall",
                "Pokat.Uninstall",
                "Pokat Uninstall",
            )
        } else {
            (
                "Pokat 설치 프로그램",
                "Pokat_1.2.0_x64-setup.exe",
                "pokat-setup",
                "Pokat.Setup",
                "Pokat Setup",
            )
        };
        res.set("FileDescription", file_desc);
        res.set("OriginalFilename", orig_name);
        res.set("InternalName", internal_name);
        res.set_manifest(&format!(
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <assemblyIdentity version="1.2.0.0" processorArchitecture="amd64" name="{asm_name}" type="win32"/>
  <description>{asm_desc}</description>
  <trustInfo xmlns="urn:schemas-microsoft-com:asm.v3">
    <security>
      <requestedPrivileges>
        <requestedExecutionLevel level="asInvoker" uiAccess="false"/>
      </requestedPrivileges>
    </security>
  </trustInfo>
  <compatibility xmlns="urn:schemas-microsoft-com:compatibility.v1">
    <application>
      <supportedOS Id="{{8e0f7a12-bfb3-4fe8-b9a5-48fd50a15a9a}}"/>
    </application>
  </compatibility>
  <application xmlns="urn:schemas-microsoft-com:asm.v3">
    <windowsSettings>
      <dpiAware xmlns="http://schemas.microsoft.com/SMI/2005/WindowsSettings">true/pm</dpiAware>
      <dpiAwareness xmlns="http://schemas.microsoft.com/SMI/2016/WindowsSettings">PerMonitorV2</dpiAwareness>
    </windowsSettings>
  </application>
</assembly>"#
        ));
        if let Err(err) = res.compile() {
            panic!("tauri-winres failed: {err}");
        }
    }
}
