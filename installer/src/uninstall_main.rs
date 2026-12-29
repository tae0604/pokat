#![cfg_attr(not(test), windows_subsystem = "windows")]

fn main() {
    pokat_setup::app::run(pokat_setup::render::AppKind::Uninstaller);
}
