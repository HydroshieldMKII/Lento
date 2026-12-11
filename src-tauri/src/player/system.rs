#[cfg(target_os = "linux")]
const RATE_PROPS: [(&str, &str); 2] = [("PIPEWIRE_PROPS", "{ node.force-rate = 0 }"), ("PULSE_PROP", "node.force-rate=0")];

pub fn follow_file_rate() {
    #[cfg(target_os = "linux")]
    for (key, props) in RATE_PROPS {
        if std::env::var_os(key).is_none() {
            unsafe { std::env::set_var(key, props) }
        }
    }
}

pub(super) fn rate_matching() -> Vec<String> {
    ["PIPEWIRE_PROPS", "PULSE_PROP"].iter().filter_map(|k| std::env::var(k).ok().map(|v| format!("{k}={v}"))).collect()
}

#[derive(serde::Serialize, Debug, PartialEq)]
pub struct Hardware {
    pub(super) name: String,
    pub(super) rate: u32,
    pub(super) format: String,
    pub(super) channels: u32,
}

#[cfg(target_os = "linux")]
pub(super) fn hardware(_: Option<&str>) -> Vec<Hardware> {
    asound(std::path::Path::new("/proc/asound"))
}

#[cfg(target_os = "linux")]
pub(super) fn asound(root: &std::path::Path) -> Vec<Hardware> {
    let read = |p: &std::path::Path| std::fs::read_to_string(p).unwrap_or_default();
    let dirs = |p: &std::path::Path, prefix: &str| {
        let mut v: Vec<_> = std::fs::read_dir(p)
            .into_iter()
            .flatten()
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.file_name().is_some_and(|n| n.to_string_lossy().starts_with(prefix)))
            .collect();
        v.sort();
        v
    };
    let mut found = vec![];
    for card in dirs(root, "card") {
        for pcm in dirs(&card, "pcm").into_iter().filter(|p| p.to_string_lossy().ends_with('p')) {
            for sub in dirs(&pcm, "sub") {
                let info = read(&pcm.join("info"));
                let name = format!("{} · {}", read(&card.join("id")).trim(), field(&info, "name").unwrap_or("?"));
                found.extend(hw_params(name, &read(&sub.join("hw_params"))));
            }
        }
    }
    found
}

#[cfg(target_os = "macos")]
pub(super) fn hardware(chosen: Option<&str>) -> Vec<Hardware> {
    use cpal::traits::{DeviceTrait, HostTrait};
    let host = cpal::default_host();
    let Some(device) = chosen.and_then(|id| super::device::find(&host, id)).or_else(|| host.default_output_device()) else {
        return vec![];
    };
    let Ok(config) = device.default_output_config() else { return vec![] };
    vec![Hardware {
        name: device.description().map(|d| d.to_string()).unwrap_or_default(),
        rate: config.sample_rate(),
        format: format!("{:?}", config.sample_format()),
        channels: config.channels() as u32,
    }]
}

#[cfg(not(any(target_os = "linux", target_os = "macos")))]
pub(super) fn hardware(_: Option<&str>) -> Vec<Hardware> {
    vec![]
}

#[cfg(any(target_os = "linux", test))]
pub(super) fn field<'a>(text: &'a str, key: &str) -> Option<&'a str> {
    text.lines().find_map(|l| l.strip_prefix(key)?.strip_prefix(": ")).map(str::trim)
}

#[cfg(any(target_os = "linux", test))]
pub(super) fn hw_params(name: String, text: &str) -> Option<Hardware> {
    Some(Hardware {
        rate: field(text, "rate")?.split_whitespace().next()?.parse().ok()?,
        format: field(text, "format")?.to_string(),
        channels: field(text, "channels")?.parse().ok()?,
        name,
    })
}
