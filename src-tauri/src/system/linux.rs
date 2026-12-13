//! Linux readings from `/proc` and `/sys`, at fixed paths, bounded reads, no shell.

use super::parsers::{
    memory_percent, parse_meminfo, parse_power_supplies, parse_proc_stat, CpuTimes, PowerSupply,
};
use super::{Power, SystemSource};
use std::fs::File;
use std::io::Read;

const POWER_SUPPLY_DIR: &str = "/sys/class/power_supply";
const MAX_SUPPLIES: usize = 16;
const MAX_SUPPLY_FILE_BYTES: u64 = 64;
const MAX_PROC_BYTES: u64 = 64 * 1024;

pub struct LinuxSystem;

/// At most `max` bytes of one file, or `None` when it is missing or unreadable.
fn read_small(path: &str, max: u64) -> Option<String> {
    let mut text = String::new();
    // Not valid UTF-8 (a cut in the middle of a character) says nothing useful: `None`.
    File::open(path)
        .ok()?
        .take(max)
        .read_to_string(&mut text)
        .ok()?;
    Some(text)
}

impl SystemSource for LinuxSystem {
    fn cpu_times(&self) -> Option<CpuTimes> {
        parse_proc_stat(&read_small("/proc/stat", MAX_PROC_BYTES)?)
    }

    fn memory_percent(&self) -> Option<u8> {
        let (available, total) = parse_meminfo(&read_small("/proc/meminfo", MAX_PROC_BYTES)?)?;
        memory_percent(available, total)
    }

    fn power(&self) -> Power {
        let Ok(entries) = std::fs::read_dir(POWER_SUPPLY_DIR) else {
            return Power::Unknown;
        };
        let names: Vec<String> = entries
            .filter_map(Result::ok)
            .take(MAX_SUPPLIES)
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        let supplies: Vec<PowerSupply> = names
            .iter()
            // Entry names come from the kernel: skip anything that could climb out of the folder.
            .filter(|n| !n.contains('/') && !n.starts_with('.'))
            .filter_map(|n| {
                let dir = format!("{POWER_SUPPLY_DIR}/{n}");
                let kind = read_small(&format!("{dir}/type"), MAX_SUPPLY_FILE_BYTES)?;
                let online = read_small(&format!("{dir}/online"), MAX_SUPPLY_FILE_BYTES);
                Some(PowerSupply { kind, online })
            })
            .collect();
        // Entries that exist but none of which can be read say nothing: unknown, not mains.
        if !names.is_empty() && supplies.is_empty() {
            return Power::Unknown;
        }
        parse_power_supplies(&supplies)
    }
}
