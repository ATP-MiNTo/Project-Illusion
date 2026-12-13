fn main() {
    println!("cargo:rerun-if-changed=../dist");
    if !std::path::Path::new("../dist/index.html").is_file() {
        panic!("../dist/index.html is missing: run `pnpm build` at the repo root first");
    }
    tauri_build::build();
}
