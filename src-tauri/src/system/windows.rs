//! Windows readings in-process: no PowerShell, no child.

use super::parsers::{memory_percent, power_from_status, CpuTimes};
use super::{Power, SystemSource};
use windows::Win32::Foundation::FILETIME;
use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
use windows::Win32::System::Threading::GetSystemTimes;

pub struct WindowsSystem;

fn ticks(t: FILETIME) -> u64 {
    (u64::from(t.dwHighDateTime) << 32) | u64::from(t.dwLowDateTime)
}

impl SystemSource for WindowsSystem {
    /// `GetSystemTimes`: kernel time includes idle time, so total is kernel plus user.
    fn cpu_times(&self) -> Option<CpuTimes> {
        let (mut idle, mut kernel, mut user) = (
            FILETIME::default(),
            FILETIME::default(),
            FILETIME::default(),
        );
        // SAFETY: the three out pointers are valid for the call.
        unsafe { GetSystemTimes(Some(&mut idle), Some(&mut kernel), Some(&mut user)).ok()? };
        Some(CpuTimes {
            idle: ticks(idle),
            total: ticks(kernel) + ticks(user),
        })
    }

    fn memory_percent(&self) -> Option<u8> {
        let mut status = MEMORYSTATUSEX {
            dwLength: u32::try_from(std::mem::size_of::<MEMORYSTATUSEX>()).ok()?,
            ..Default::default()
        };
        // SAFETY: `status` is a valid, correctly sized out structure.
        unsafe { GlobalMemoryStatusEx(&mut status).ok()? };
        memory_percent(status.ullAvailPhys, status.ullTotalPhys)
    }

    fn power(&self) -> Power {
        let mut status = SYSTEM_POWER_STATUS::default();
        // SAFETY: `status` is a valid out structure.
        if unsafe { GetSystemPowerStatus(&mut status) }.is_err() {
            return Power::Unknown;
        }
        power_from_status(status.ACLineStatus, status.BatteryFlag)
    }
}
