//! System audio metering on macOS, in-process: a Core Audio process tap (macOS 14.2 or later)
//! of everything the Mac plays, read through a private aggregate device. One thread runs only
//! while a page stream is open. The sound is analysed in memory and thrown away: nothing is
//! recorded, saved or sent, and only four numbers leave this module. No Swift, no `swiftc`, no
//! child process and no file. A port of `services/system-helper/scripts/audio-tap.swift`.
//!
//! Threads and locks: the Core Audio IO block runs on the system's real-time thread and only
//! mixes the samples into the shared analyser with `try_lock`, dropping the buffer when the lock
//! is busy (it never waits, never allocates). The thread `illusion-audio` owns the tap and the
//! aggregate device, takes one frame every 16 ms and tears everything down in reverse order.
//!
//! The pure parts (the version gate and the sample mixing) compile and are tested everywhere.
#![cfg_attr(not(target_os = "macos"), allow(dead_code))]

use super::analyzer::Analyzer;

/// The first Darwin release with process taps: macOS 14.2 is Darwin 23.2.
const MIN_DARWIN: (u32, u32) = (23, 2);

/// Whether a `kern.osrelease` string such as "24.1.0" is Darwin 23.2 or later.
fn darwin_supports_tap(release: &str) -> bool {
    let mut parts = release.trim().split('.');
    let mut number = || parts.next()?.parse::<u32>().ok();
    match (number(), number()) {
        (Some(major), Some(minor)) => (major, minor) >= MIN_DARWIN,
        _ => false,
    }
}

/// Mixes one Core Audio input buffer list into the analyser as mono, one sample per frame.
/// `buffers` yields `(samples, channels)` for each buffer: interleaved audio is one buffer of N
/// channels, planar audio is N buffers of one. The mono value is the mean of every channel that
/// has the frame. No allocation.
fn mix_into<'a>(
    analyzer: &mut Analyzer,
    buffers: impl Iterator<Item = (&'a [f32], usize)> + Clone,
) {
    let Some((first, first_channels)) = buffers.clone().next() else {
        return;
    };
    let frames = first.len() / first_channels.max(1);
    for f in 0..frames {
        let mut sum = 0.0f64;
        let mut seen = 0u32;
        for (samples, channels) in buffers.clone() {
            let channels = channels.max(1);
            let start = f * channels;
            if let Some(frame) = samples.get(start..start + channels) {
                for s in frame {
                    sum += f64::from(*s);
                }
                seen += u32::try_from(channels).unwrap_or(0);
            }
        }
        if seen > 0 {
            let mono = sum / f64::from(seen);
            analyzer.add(if mono.is_finite() { mono } else { 0.0 });
        }
    }
}

#[cfg(target_os = "macos")]
pub use sys::CoreAudioTap;

#[cfg(target_os = "macos")]
mod sys {
    use super::{darwin_supports_tap, mix_into};
    use crate::audio::analyzer::{Analyzer, AudioFrame};
    use crate::audio::{AudioSource, Availability, CaptureHandle, EndFn, FrameFn, Reason};
    use block2::RcBlock;
    use objc2::rc::Retained;
    use objc2::AllocAnyThread;
    use objc2_core_audio::{
        kAudioAggregateDeviceIsPrivateKey, kAudioAggregateDeviceIsStackedKey,
        kAudioAggregateDeviceMainSubDeviceKey, kAudioAggregateDeviceNameKey,
        kAudioAggregateDeviceSubDeviceListKey, kAudioAggregateDeviceTapAutoStartKey,
        kAudioAggregateDeviceTapListKey, kAudioAggregateDeviceUIDKey,
        kAudioDevicePropertyDeviceUID, kAudioHardwarePropertyDefaultSystemOutputDevice,
        kAudioObjectPropertyElementMain, kAudioObjectPropertyScopeGlobal, kAudioObjectSystemObject,
        kAudioSubDeviceUIDKey, kAudioSubTapDriftCompensationKey, kAudioSubTapUIDKey,
        kAudioTapPropertyFormat, AudioDeviceCreateIOProcIDWithBlock, AudioDeviceDestroyIOProcID,
        AudioDeviceIOProcID, AudioDeviceStart, AudioDeviceStop, AudioHardwareCreateAggregateDevice,
        AudioHardwareCreateProcessTap, AudioHardwareDestroyAggregateDevice,
        AudioHardwareDestroyProcessTap, AudioObjectGetPropertyData, AudioObjectID,
        AudioObjectPropertyAddress, CATapDescription, CATapMuteBehavior,
    };
    use objc2_core_audio_types::{
        kAudioFormatFlagIsFloat, kAudioFormatLinearPCM, AudioBuffer, AudioBufferList,
        AudioStreamBasicDescription, AudioTimeStamp,
    };
    use objc2_core_foundation::{CFDictionary, CFRetained, CFString};
    use objc2_foundation::{NSArray, NSDictionary, NSNumber, NSObject, NSString, NSUUID};
    use std::ffi::c_void;
    use std::ptr::NonNull;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{mpsc, Arc, Mutex};
    use std::time::{Duration, Instant};

    // Core Audio writes the IO proc id through a raw pointer: it must be one pointer wide, with
    // no extra `Option` tag around it.
    const _: () =
        assert!(std::mem::size_of::<AudioDeviceIOProcID>() == std::mem::size_of::<usize>());

    /// One analysis frame every 16 ms, about 60 a second.
    const FRAME: Duration = Duration::from_millis(16);
    /// How long `start` waits for the first open.
    const OPEN_WAIT: Duration = Duration::from_secs(5);
    const NO_ERROR: i32 = 0;

    pub struct CoreAudioTap;

    struct Handle {
        stop: Arc<AtomicBool>,
    }

    impl CaptureHandle for Handle {
        /// Signals the thread, which ends within one frame. Never blocks.
        fn stop(&mut self) {
            self.stop.store(true, Ordering::SeqCst);
        }
    }

    /// `kern.osrelease`, for example "24.1.0".
    fn darwin_release() -> Option<String> {
        let mut size: libc::size_t = 0;
        // SAFETY: a fixed, NUL-terminated name; a null buffer only asks for the size.
        let rc = unsafe {
            libc::sysctlbyname(
                c"kern.osrelease".as_ptr(),
                std::ptr::null_mut(),
                &mut size,
                std::ptr::null_mut(),
                0,
            )
        };
        if rc != 0 || size == 0 || size > 256 {
            return None;
        }
        let mut buf = vec![0u8; size];
        // SAFETY: `buf` holds `size` writable bytes.
        let rc = unsafe {
            libc::sysctlbyname(
                c"kern.osrelease".as_ptr(),
                buf.as_mut_ptr().cast(),
                &mut size,
                std::ptr::null_mut(),
                0,
            )
        };
        if rc != 0 {
            return None;
        }
        buf.truncate(size);
        while buf.last() == Some(&0) {
            buf.pop();
        }
        String::from_utf8(buf).ok()
    }

    impl AudioSource for CoreAudioTap {
        fn probe(&self) -> Availability {
            // A cheap answer that starts no capture and creates no tap. Permission is found out
            // when the first stream opens, and remembered for 30 s.
            if darwin_release().is_some_and(|r| darwin_supports_tap(&r)) {
                Availability::OK
            } else {
                Availability::unavailable(Reason::Unsupported)
            }
        }

        fn start(
            &self,
            on_frame: FrameFn,
            on_end: EndFn,
        ) -> Result<Box<dyn CaptureHandle>, Reason> {
            if !darwin_release().is_some_and(|r| darwin_supports_tap(&r)) {
                return Err(Reason::Unsupported);
            }
            let stop = Arc::new(AtomicBool::new(false));
            let (tx, rx) = mpsc::sync_channel::<Result<(), Reason>>(1);
            let thread_stop = Arc::clone(&stop);
            std::thread::Builder::new()
                .name("illusion-audio".into())
                .spawn(move || {
                    let mut opened = false;
                    let ran = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                        opened = run(&thread_stop, &tx, &on_frame);
                    }));
                    // A failed open was already reported to `start`; only a capture that was
                    // running and died by itself is reported to the listener.
                    if ran.is_err() || (opened && !thread_stop.load(Ordering::SeqCst)) {
                        on_end();
                    }
                })
                .map_err(|_| Reason::Unsupported)?;
            match rx.recv_timeout(OPEN_WAIT) {
                Ok(Ok(())) => Ok(Box::new(Handle { stop })),
                Ok(Err(reason)) => Err(reason),
                Err(_) => {
                    stop.store(true, Ordering::SeqCst);
                    Err(Reason::Unsupported)
                }
            }
        }
    }

    fn address(selector: u32) -> AudioObjectPropertyAddress {
        AudioObjectPropertyAddress {
            mSelector: selector,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain,
        }
    }

    /// Reads one fixed-size property value, or `None`.
    ///
    /// # Safety
    /// `T` must be the plain type that the property holds, valid when all bytes are zero (an
    /// integer, a pointer or a struct of them).
    unsafe fn property<T>(object: AudioObjectID, selector: u32) -> Option<T> {
        let mut address = address(selector);
        let mut value = std::mem::MaybeUninit::<T>::zeroed();
        let mut size = u32::try_from(std::mem::size_of::<T>()).ok()?;
        // SAFETY: the address, size and value are live locals; `value` has `size` bytes.
        let rc = unsafe {
            AudioObjectGetPropertyData(
                object,
                NonNull::from(&mut address),
                0,
                std::ptr::null(),
                NonNull::from(&mut size),
                NonNull::from(&mut value).cast::<c_void>(),
            )
        };
        // SAFETY: zeroed on entry, and valid when zeroed or when Core Audio wrote it.
        (rc == NO_ERROR).then(|| unsafe { value.assume_init() })
    }

    /// The UID of the default system output device, which the aggregate device uses as its clock.
    fn default_output_uid() -> Option<String> {
        let system = AudioObjectID::try_from(kAudioObjectSystemObject).ok()?;
        // SAFETY: the property holds one `AudioObjectID`.
        let device: AudioObjectID =
            unsafe { property(system, kAudioHardwarePropertyDefaultSystemOutputDevice) }?;
        if device == 0 {
            return None;
        }
        // SAFETY: the property holds one retained `CFStringRef`, taken over here and released
        // when the `CFRetained` drops.
        let uid: *const CFString = unsafe { property(device, kAudioDevicePropertyDeviceUID) }?;
        let uid = NonNull::new(uid.cast_mut())?;
        // SAFETY: the pointer is a +1 reference to a `CFString` that nobody else owns.
        let uid = unsafe { CFRetained::from_raw(uid) };
        Some(uid.to_string())
    }

    /// `kAudioAggregateDevice...` keys are C strings; the dictionary wants `NSString`s.
    fn key(name: &std::ffi::CStr) -> Retained<NSString> {
        NSString::from_str(name.to_str().unwrap_or_default())
    }

    /// The private aggregate device: the default output as clock, the tap in the tap list with
    /// drift compensation, started automatically with the device.
    fn aggregate_description(
        output_uid: &str,
        tap_uuid: &str,
    ) -> Retained<NSDictionary<NSString, NSObject>> {
        let output = NSString::from_str(output_uid);
        let sub_device = NSDictionary::from_retained_objects(
            &[&*key(kAudioSubDeviceUIDKey)],
            &[Retained::into_super(output.clone())],
        );
        let tap = NSDictionary::from_retained_objects(
            &[
                &*key(kAudioSubTapUIDKey),
                &*key(kAudioSubTapDriftCompensationKey),
            ],
            &[
                Retained::into_super(NSString::from_str(tap_uuid)),
                Retained::into_super(Retained::into_super(NSNumber::new_bool(true))),
            ],
        );
        let sub_devices: Retained<NSArray<NSObject>> =
            NSArray::from_retained_slice(&[Retained::into_super(sub_device)]);
        let taps: Retained<NSArray<NSObject>> =
            NSArray::from_retained_slice(&[Retained::into_super(tap)]);
        let uid = NSUUID::new().UUIDString();
        let yes = || Retained::into_super(Retained::into_super(NSNumber::new_bool(true)));
        let no = || Retained::into_super(Retained::into_super(NSNumber::new_bool(false)));
        NSDictionary::from_retained_objects(
            &[
                &*key(kAudioAggregateDeviceNameKey),
                &*key(kAudioAggregateDeviceUIDKey),
                &*key(kAudioAggregateDeviceMainSubDeviceKey),
                &*key(kAudioAggregateDeviceIsPrivateKey),
                &*key(kAudioAggregateDeviceIsStackedKey),
                &*key(kAudioAggregateDeviceTapAutoStartKey),
                &*key(kAudioAggregateDeviceSubDeviceListKey),
                &*key(kAudioAggregateDeviceTapListKey),
            ],
            &[
                Retained::into_super(NSString::from_str("Project Illusion meter")),
                Retained::into_super(uid),
                Retained::into_super(output),
                yes(),
                no(),
                yes(),
                Retained::into_super(sub_devices),
                Retained::into_super(taps),
            ],
        )
    }

    /// Owns what Core Audio made, and undoes it in reverse order on every path, including a
    /// failure half way through the set-up.
    #[derive(Default)]
    struct Meter {
        tap: Option<AudioObjectID>,
        aggregate: Option<AudioObjectID>,
        /// `None` until created. The type is already an `Option` of a function pointer.
        proc_id: AudioDeviceIOProcID,
        running: bool,
    }

    impl Drop for Meter {
        fn drop(&mut self) {
            // SAFETY: each id was returned by Core Audio and is released once. A failed call
            // changes nothing we could still do, so the statuses are not used.
            unsafe {
                if let (Some(device), Some(_)) = (self.aggregate, self.proc_id) {
                    if self.running {
                        let _ = AudioDeviceStop(device, self.proc_id);
                    }
                    let _ = AudioDeviceDestroyIOProcID(device, self.proc_id);
                }
                if let Some(device) = self.aggregate {
                    let _ = AudioHardwareDestroyAggregateDevice(device);
                }
                if let Some(tap) = self.tap {
                    let _ = AudioHardwareDestroyProcessTap(tap);
                }
            }
        }
    }

    /// Builds the tap, the aggregate device and the IO block, and starts them. The analyser is
    /// shared with the IO block.
    fn open() -> Result<(Meter, Arc<Mutex<Analyzer>>), Reason> {
        let mut meter = Meter::default();

        // SAFETY: plain Objective-C calls on objects made here; the tap id is a valid out value.
        let tap_uuid = unsafe {
            let description = CATapDescription::initStereoGlobalTapButExcludeProcesses(
                CATapDescription::alloc(),
                &NSArray::new(),
            );
            let uuid = NSUUID::new();
            description.setUUID(&uuid);
            description.setMuteBehavior(CATapMuteBehavior::Unmuted);
            description.setPrivate(true);
            let mut tap = 0;
            if AudioHardwareCreateProcessTap(Some(&description), &mut tap) != NO_ERROR {
                return Err(Reason::NeedsPermission);
            }
            meter.tap = Some(tap);
            uuid.UUIDString().to_string()
        };
        let tap = meter.tap.unwrap_or_default();

        // SAFETY: the property holds one `AudioStreamBasicDescription`.
        let format: AudioStreamBasicDescription =
            unsafe { property(tap, kAudioTapPropertyFormat).ok_or(Reason::Unsupported)? };
        if format.mFormatID != kAudioFormatLinearPCM
            || format.mFormatFlags & kAudioFormatFlagIsFloat == 0
            || format.mBitsPerChannel != 32
            || !(8000.0..=384_000.0).contains(&format.mSampleRate)
        {
            return Err(Reason::Unsupported);
        }
        let output_uid = default_output_uid().ok_or(Reason::Unsupported)?;

        let description = aggregate_description(&output_uid, &tap_uuid);
        // SAFETY: an `NSDictionary` is toll-free bridged to `CFDictionary`; it stays alive for
        // the call, and the device id is a valid out value.
        let aggregate = unsafe {
            let dict = &*Retained::as_ptr(&description).cast::<CFDictionary>();
            let mut id = 0;
            if AudioHardwareCreateAggregateDevice(dict, NonNull::from(&mut id)) != NO_ERROR {
                return Err(Reason::NeedsPermission);
            }
            id
        };
        meter.aggregate = Some(aggregate);

        let analyzer = Arc::new(Mutex::new(Analyzer::new(format.mSampleRate)));
        let shared = Arc::clone(&analyzer);
        // The IO block runs on the real-time thread: no allocation, no waiting. A busy lock
        // (the frame thread reading) drops this buffer, about 10 ms of sound.
        let block = RcBlock::new(
            move |_now: NonNull<AudioTimeStamp>,
                  input: NonNull<AudioBufferList>,
                  _input_time: NonNull<AudioTimeStamp>,
                  _output: NonNull<AudioBufferList>,
                  _output_time: NonNull<AudioTimeStamp>| {
                let Ok(mut analyzer) = shared.try_lock() else {
                    return;
                };
                // SAFETY: Core Audio passes a valid list of `mNumberBuffers` buffers, each with
                // `mDataByteSize` readable bytes, for the duration of this call.
                unsafe {
                    // The list is a C struct with a trailing array: take the address of the first
                    // buffer from the raw pointer, so it may run past the declared one element.
                    let list = input.as_ptr();
                    let buffers = std::slice::from_raw_parts(
                        std::ptr::addr_of!((*list).mBuffers).cast::<AudioBuffer>(),
                        (*list).mNumberBuffers as usize,
                    );
                    mix_into(
                        &mut analyzer,
                        buffers.iter().filter_map(|b| {
                            let data = b.mData.cast::<f32>();
                            if data.is_null() || !data.is_aligned() {
                                return None;
                            }
                            let samples = std::slice::from_raw_parts(
                                data,
                                b.mDataByteSize as usize / std::mem::size_of::<f32>(),
                            );
                            Some((samples, b.mNumberChannels as usize))
                        }),
                    );
                }
            },
        );
        let mut proc_id: AudioDeviceIOProcID = None;
        // SAFETY: the block is copied by Core Audio and kept until the IO proc is destroyed; the
        // proc id is a valid out value. No dispatch queue: the block runs on the IO thread.
        let created = unsafe {
            AudioDeviceCreateIOProcIDWithBlock(
                NonNull::from(&mut proc_id),
                aggregate,
                None,
                RcBlock::as_ptr(&block),
            )
        };
        if created != NO_ERROR || proc_id.is_none() {
            return Err(Reason::NeedsPermission);
        }
        meter.proc_id = proc_id;
        // SAFETY: the device and proc id were just created; the proc id is `Some`.
        if unsafe { AudioDeviceStart(aggregate, proc_id) } != NO_ERROR {
            return Err(Reason::NeedsPermission);
        }
        meter.running = true;
        Ok((meter, analyzer))
    }

    /// Runs the capture until `stop`. `true` when the first open worked.
    fn run(
        stop: &AtomicBool,
        opened: &mpsc::SyncSender<Result<(), Reason>>,
        on_frame: &FrameFn,
    ) -> bool {
        let (meter, analyzer) = match open() {
            Ok(ok) => ok,
            Err(reason) => {
                let _ = opened.send(Err(reason));
                return false;
            }
        };
        let _ = opened.send(Ok(()));
        let clock = Instant::now();
        let mut next_frame = FRAME;
        while !stop.load(Ordering::SeqCst) {
            let now = clock.elapsed();
            if now >= next_frame {
                let frame = analyzer.lock().map_or(AudioFrame::SILENT, |mut a| a.take());
                on_frame(frame);
                // Steady 16 ms steps without drift; after a stall, start again from now.
                next_frame += FRAME;
                if next_frame < now {
                    next_frame = now + FRAME;
                }
            }
            std::thread::sleep(
                next_frame
                    .saturating_sub(clock.elapsed())
                    .max(Duration::from_millis(1)),
            );
        }
        // Stops the IO, then destroys the IO proc, the aggregate device and the tap.
        drop(meter);
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn darwin_versions_from_23_2_support_the_tap() {
        for yes in ["23.2.0", "23.2", "23.6.0", "24.0.0", "25.1.0\n", "100.0.0"] {
            assert!(darwin_supports_tap(yes), "{yes:?}");
        }
        for no in [
            "23.1.0", "23.0.0", "22.6.0", "21.1.0", "", "x.y", "23", "23.x", "-1.0",
        ] {
            assert!(!darwin_supports_tap(no), "{no:?}");
        }
    }

    /// The mean of everything the analyser was given, read back as loudness.
    fn loudness(samples: &[(&[f32], usize)]) -> f64 {
        let mut a = Analyzer::new(48_000.0);
        mix_into(&mut a, samples.iter().copied());
        a.take().l
    }

    #[test]
    fn interleaved_and_planar_buffers_give_the_same_meter() {
        let left = [0.5f32, -0.5, 0.5, -0.5, 0.5, -0.5, 0.5, -0.5];
        let right = left;
        let mut interleaved = Vec::new();
        for (l, r) in left.iter().zip(right.iter()) {
            interleaved.push(*l);
            interleaved.push(*r);
        }
        let a = loudness(&[(&interleaved, 2)]);
        let b = loudness(&[(&left, 1), (&right, 1)]);
        assert!(a > 0.0);
        assert!((a - b).abs() < 1e-12, "{a} {b}");
    }

    #[test]
    fn no_buffers_and_non_finite_samples_are_safe() {
        assert_eq!(loudness(&[]), 0.0);
        assert_eq!(loudness(&[(&[], 2)]), 0.0);
        let l = loudness(&[(&[f32::NAN, f32::INFINITY, 0.0, 0.0], 2)]);
        assert!(l.is_finite());
    }

    #[test]
    fn a_short_second_buffer_only_counts_the_frames_it_has() {
        let a = [0.5f32; 4];
        let b = [0.5f32; 2];
        assert!(loudness(&[(&a, 1), (&b, 1)]) > 0.0);
    }
}
