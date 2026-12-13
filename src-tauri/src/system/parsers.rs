//! Pure parsers and formulas for the system readings. Ports of `parsers.ts`. Every system's
//! parsers are compiled and tested everywhere, so some are unused on the system being built.
#![allow(dead_code)]

use super::Power;

/// Idle time and total time of all CPUs, in any one unit.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct CpuTimes {
    pub idle: u64,
    pub total: u64,
}

fn clamp_percent(v: f64) -> u8 {
    v.round().clamp(0.0, 100.0) as u8
}

/// CPU use between two snapshots, in percent, or `None` when no time passed.
pub fn cpu_percent(a: CpuTimes, b: CpuTimes) -> Option<u8> {
    let total = b.total.checked_sub(a.total).filter(|t| *t > 0)? as f64;
    let idle = b.idle.saturating_sub(a.idle) as f64;
    Some(clamp_percent((1.0 - idle / total) * 100.0))
}

/// Memory use in percent from free and total bytes.
pub fn memory_percent(free: u64, total: u64) -> Option<u8> {
    if total == 0 {
        return None;
    }
    let used = total.saturating_sub(free) as f64;
    Some(clamp_percent(used / total as f64 * 100.0))
}

/// Linux `/proc/stat`: the first `cpu` line. The same sums as Node's `os.cpus()`: user, nice,
/// system, idle and irq (not iowait, softirq or steal).
pub fn parse_proc_stat(text: &str) -> Option<CpuTimes> {
    let line = text.lines().next()?;
    let mut parts = line.split_whitespace();
    if parts.next()? != "cpu" {
        return None;
    }
    let n: Vec<u64> = parts
        .take(6)
        .map(|p| p.parse().ok())
        .collect::<Option<_>>()?;
    let [user, nice, system, idle, _iowait, irq] = n.as_slice() else {
        return None;
    };
    Some(CpuTimes {
        idle: *idle,
        total: user + nice + system + idle + irq,
    })
}

/// Linux `/proc/meminfo`: `(available, total)` in bytes. Node's `os.freemem()` is MemAvailable.
pub fn parse_meminfo(text: &str) -> Option<(u64, u64)> {
    let mut total = None;
    let mut available = None;
    for line in text.lines() {
        let mut it = line.split_whitespace();
        let (Some(key), Some(value)) = (it.next(), it.next()) else {
            continue;
        };
        let kib = || value.parse::<u64>().ok().map(|v| v * 1024);
        match key {
            "MemTotal:" => total = kib(),
            "MemAvailable:" => available = kib(),
            _ => {}
        }
    }
    Some((available?, total?))
}

/// macOS power from `pmset -g batt`. A machine without a battery counts as mains.
pub fn parse_pmset(output: &str) -> Power {
    let Some(start) = output.find("Now drawing from '") else {
        return Power::Unknown;
    };
    let rest = &output[start + "Now drawing from '".len()..];
    let Some(end) = rest.find('\'') else {
        return Power::Unknown;
    };
    let source = rest[..end].to_ascii_lowercase();
    if source.contains("ac power") || source.contains("ups power") {
        Power::Mains
    } else if source.contains("battery power") {
        Power::Battery
    } else {
        Power::Unknown
    }
}

/// One entry of `/sys/class/power_supply`: its type, and `online` when it has one.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PowerSupply {
    pub kind: String,
    pub online: Option<String>,
}

/// Linux power from the power supplies. A Mains or USB supply that is online is mains. Otherwise
/// a battery means battery. A machine with no battery at all (including an empty list) counts as
/// mains, as on the other systems.
pub fn parse_power_supplies(supplies: &[PowerSupply]) -> Power {
    let mut battery = false;
    for s in supplies {
        let kind = s.kind.trim().to_ascii_lowercase();
        if (kind == "mains" || kind.starts_with("usb"))
            && s.online.as_deref().map(str::trim) == Some("1")
        {
            return Power::Mains;
        }
        if kind == "battery" {
            battery = true;
        }
    }
    if battery {
        Power::Battery
    } else {
        Power::Mains
    }
}

/// Windows `GetSystemPowerStatus`: the AC line status and the battery flag.
pub fn power_from_status(ac_line: u8, battery_flag: u8) -> Power {
    // 128: no system battery, so the machine runs on mains.
    if battery_flag == 128 {
        return Power::Mains;
    }
    match ac_line {
        1 => Power::Mains,
        0 => Power::Battery,
        _ => Power::Unknown,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ct(idle: u64, total: u64) -> CpuTimes {
        CpuTimes { idle, total }
    }

    #[test]
    fn cpu_percent_formula() {
        assert_eq!(cpu_percent(ct(0, 0), ct(50, 100)), Some(50));
        assert_eq!(cpu_percent(ct(0, 0), ct(0, 100)), Some(100));
        assert_eq!(cpu_percent(ct(0, 0), ct(100, 100)), Some(0));
        assert_eq!(cpu_percent(ct(10, 20), ct(10, 20)), None);
        assert_eq!(
            cpu_percent(ct(10, 20), ct(5, 10)),
            None,
            "time went backwards"
        );
        assert_eq!(cpu_percent(ct(0, 0), ct(1, 3)), Some(67));
        // Idle above total (clock oddities) clamps to 0.
        assert_eq!(cpu_percent(ct(0, 0), ct(200, 100)), Some(0));
    }

    #[test]
    fn memory_percent_formula() {
        assert_eq!(memory_percent(25, 100), Some(75));
        assert_eq!(memory_percent(0, 0), None);
        assert_eq!(memory_percent(200, 100), Some(0));
        assert_eq!(memory_percent(0, 100), Some(100));
    }

    #[test]
    fn proc_stat() {
        let text = "cpu  100 20 30 400 50 6 7 8 0 0\ncpu0 1 2 3 4 5 6 7 8 0 0\n";
        assert_eq!(
            parse_proc_stat(text),
            Some(ct(400, 100 + 20 + 30 + 400 + 6))
        );
        assert_eq!(parse_proc_stat("intr 1 2 3"), None);
        assert_eq!(parse_proc_stat("cpu 1 2"), None);
        assert_eq!(parse_proc_stat("cpu a b c d e f"), None);
    }

    #[test]
    fn meminfo() {
        let text = "MemTotal:       16000 kB\nMemFree: 1 kB\nMemAvailable:    4000 kB\n";
        assert_eq!(parse_meminfo(text), Some((4000 * 1024, 16000 * 1024)));
        assert_eq!(parse_meminfo("MemTotal: 5 kB\n"), None);
    }

    #[test]
    fn pmset() {
        assert_eq!(
            parse_pmset("Now drawing from 'AC Power'\n -InternalBattery-0"),
            Power::Mains
        );
        assert_eq!(
            parse_pmset("Now drawing from 'Battery Power'"),
            Power::Battery
        );
        assert_eq!(parse_pmset("Now drawing from 'UPS Power'"), Power::Mains);
        assert_eq!(parse_pmset("Now drawing from 'Something'"), Power::Unknown);
        assert_eq!(parse_pmset("nothing"), Power::Unknown);
        assert_eq!(parse_pmset("Now drawing from 'AC"), Power::Unknown);
    }

    fn ps(kind: &str, online: Option<&str>) -> PowerSupply {
        PowerSupply {
            kind: kind.into(),
            online: online.map(Into::into),
        }
    }

    #[test]
    fn power_supplies() {
        assert_eq!(parse_power_supplies(&[]), Power::Mains);
        assert_eq!(
            parse_power_supplies(&[ps("Battery\n", None), ps("Mains\n", Some("1\n"))]),
            Power::Mains
        );
        assert_eq!(
            parse_power_supplies(&[ps("Battery", None), ps("Mains", Some("0"))]),
            Power::Battery
        );
        assert_eq!(parse_power_supplies(&[ps("USB", Some("1"))]), Power::Mains);
        assert_eq!(
            parse_power_supplies(&[ps("Mains", Some("0"))]),
            Power::Mains
        );
    }

    #[test]
    fn windows_power_status() {
        assert_eq!(power_from_status(1, 1), Power::Mains);
        assert_eq!(power_from_status(0, 1), Power::Battery);
        assert_eq!(power_from_status(255, 1), Power::Unknown);
        assert_eq!(power_from_status(255, 128), Power::Mains);
        assert_eq!(power_from_status(0, 128), Power::Mains);
    }
}
