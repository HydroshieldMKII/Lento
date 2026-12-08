use super::super::system::{Hardware, field, hw_params};

#[test]
fn reads_what_the_hardware_runs_at() {
    let open = "access: MMAP_INTERLEAVED\nformat: S24_3LE\nsubformat: STD\nchannels: 2\nrate: 96000 (96000/1)\nperiod_size: 256\n";
    assert_eq!(
        hw_params("Wireless · USB Audio".into(), open),
        Some(Hardware { name: "Wireless · USB Audio".into(), rate: 96_000, format: "S24_3LE".into(), channels: 2 })
    );
    assert_eq!(hw_params("x".into(), "closed\n"), None);
    assert_eq!(field("name: USB Audio\n", "name"), Some("USB Audio"));
    assert_eq!(field("names: x\n", "name"), None);
}

#[cfg(target_os = "linux")]
#[test]
fn lists_only_running_playback_devices() {
    use super::super::system::asound;
    let root = std::env::temp_dir().join(format!("lento-asound-{}", std::process::id()));
    let put = |path: &str, text: &str| {
        let p = root.join(path);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, text).unwrap();
    };
    put("card0/id", "PCH\n");
    put("card0/pcm0p/info", "name: ALC897 Analog\n");
    put("card0/pcm0p/sub0/hw_params", "closed\n");
    put("card1/id", "Wireless\n");
    put("card1/pcm0p/info", "name: USB Audio\n");
    put("card1/pcm0p/sub0/hw_params", "format: S24_3LE\nchannels: 2\nrate: 96000 (96000/1)\n");
    put("card1/pcm0c/sub0/hw_params", "format: S16_LE\nchannels: 1\nrate: 48000 (48000/1)\n");
    let found = asound(&root);
    std::fs::remove_dir_all(&root).unwrap();
    assert_eq!(found, [Hardware { name: "Wireless · USB Audio".into(), rate: 96_000, format: "S24_3LE".into(), channels: 2 }]);
}
