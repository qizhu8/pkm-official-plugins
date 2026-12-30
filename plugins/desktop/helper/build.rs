// The name Windows shows for the helper, also on its notifications: "PKM" (pkm.rc, compiled with `llvm-rc /fo pkm.res pkm.rc`).
fn main() {
    println!("cargo:rerun-if-changed=pkm.res");
    println!("cargo:rerun-if-env-changed=PKM_HELPER_SOURCE");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        println!("cargo:rustc-link-arg-bins={}/pkm.res", std::env::var("CARGO_MANIFEST_DIR").unwrap());
    }
}
