//! macOS readings: CPU and memory from the Mach host, power from `/usr/bin/pmset -g batt`
//! (absolute path, fixed arguments, no shell).

use super::parsers::{memory_percent, parse_pmset, CpuTimes};
use super::{Power, SystemSource};
use crate::macos_exec::run;

const PMSET: &str = "/usr/bin/pmset";

pub struct MacSystem;

// `libc` marks `mach_host_self` deprecated in favour of the `mach2` crate; one call is not
// worth another dependency.
#[allow(deprecated)]
impl SystemSource for MacSystem {
    fn cpu_times(&self) -> Option<CpuTimes> {
        let mut info = libc::host_cpu_load_info {
            cpu_ticks: [0; libc::CPU_STATE_MAX as usize],
        };
        let mut count = libc::HOST_CPU_LOAD_INFO_COUNT;
        // SAFETY: `info` is a valid out buffer of `count` integers.
        let rc = unsafe {
            libc::host_statistics(
                libc::mach_host_self(),
                libc::HOST_CPU_LOAD_INFO,
                std::ptr::from_mut(&mut info).cast(),
                &mut count,
            )
        };
        if rc != 0 {
            return None;
        }
        let t = info.cpu_ticks.map(u64::from);
        let idle = t[libc::CPU_STATE_IDLE as usize];
        Some(CpuTimes {
            idle,
            total: t.iter().sum(),
        })
    }

    /// Active, wired and compressed pages over all memory, as `vm_stat` reports them.
    fn memory_percent(&self) -> Option<u8> {
        let mut total: u64 = 0;
        let mut size = std::mem::size_of::<u64>();
        // SAFETY: a fixed, NUL-terminated name and a correctly sized out value.
        let rc = unsafe {
            libc::sysctlbyname(
                c"hw.memsize".as_ptr(),
                std::ptr::from_mut(&mut total).cast(),
                &mut size,
                std::ptr::null_mut(),
                0,
            )
        };
        if rc != 0 || total == 0 {
            return None;
        }
        // SAFETY: a zeroed plain-data struct is a valid out buffer.
        let mut vm: libc::vm_statistics64 = unsafe { std::mem::zeroed() };
        let mut count = libc::HOST_VM_INFO64_COUNT;
        // SAFETY: `vm` is a valid out buffer of `count` integers.
        let rc = unsafe {
            libc::host_statistics64(
                libc::mach_host_self(),
                libc::HOST_VM_INFO64,
                std::ptr::from_mut(&mut vm).cast(),
                &mut count,
            )
        };
        if rc != 0 {
            return None;
        }
        // SAFETY: a plain read of a constant the system sets at start.
        let page = u64::try_from(unsafe { libc::vm_page_size }).ok()?;
        let used_pages = u64::from(vm.active_count)
            + u64::from(vm.wire_count)
            + u64::from(vm.compressor_page_count);
        memory_percent(total.saturating_sub(used_pages * page), total)
    }

    fn power(&self) -> Power {
        run(PMSET, &["-g", "batt"]).map_or(Power::Unknown, |out| parse_pmset(&out))
    }
}
