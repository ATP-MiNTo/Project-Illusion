// Project Illusion audio meter for macOS 14.2 or later.
//
// Compiled from this one file by the system helper on first use (swiftc -O, fixed arguments) and
// started only while one page stream is open. It never takes arguments or commands.
// It listens to everything the Mac is playing through a Core Audio process tap, reads it in
// memory, and writes numbers only, about 60 lines a second:
//   {"l":0.420,"b":0.310,"m":0.200,"t":0.100}   loudness, bass (20 to 250 Hz), mid (250 Hz to
//   4 kHz), treble (4 to 12 kHz), 0 to 1
// The sound is thrown away as it is analysed: nothing is recorded, saved or sent, and no file or
// network is used. macOS asks once for "System Audio Recording" permission.
//
// stdin takes no commands. Every byte is read and ignored; when it closes the helper is gone, and
// this program tears down its tap and exits. If capture is not possible it prints
// {"available":false,"reason":"..."} once and idles until stdin closes.

import CoreAudio
import Darwin
import Foundation

setvbuf(stdout, nil, _IOLBF, 0)

func line(_ text: String) {
    print(text)
    fflush(stdout)
}

/// Blocks until stdin closes, ignoring every byte.
func drainStdin() {
    var bytes = [UInt8](repeating: 0, count: 64)
    while read(0, &bytes, bytes.count) > 0 {}
}

func unavailable(_ reason: String) -> Never {
    line("{\"available\":false,\"reason\":\"\(reason)\"}")
    drainStdin()
    exit(0)
}

// Second-order filter (RBJ cookbook), transposed direct form II.
final class Biquad {
    private var b0 = 0.0, b1 = 0.0, b2 = 0.0, a1 = 0.0, a2 = 0.0
    private var z1 = 0.0, z2 = 0.0

    init(low: Bool, rate: Double, freq: Double) {
        let w = 2.0 * Double.pi * min(freq, rate * 0.45) / rate
        let cs = cos(w)
        let alpha = sin(w) / (2.0 * 0.70710678)
        let a0 = 1.0 + alpha
        if low {
            b0 = (1.0 - cs) / 2.0 / a0
            b1 = (1.0 - cs) / a0
            b2 = b0
        } else {
            b0 = (1.0 + cs) / 2.0 / a0
            b1 = -(1.0 + cs) / a0
            b2 = b0
        }
        a1 = -2.0 * cs / a0
        a2 = (1.0 - alpha) / a0
    }

    func process(_ x: Double) -> Double {
        let y = b0 * x + z1
        z1 = b1 * x - a1 * y + z2
        z2 = b2 * x - a2 * y
        return y
    }
}

// Loudness, bass, mid and treble of a mono signal, once per frame. Two band filters per band are
// cheaper than an FFT and do the job: bass is a 20 Hz high-pass then a 4th-order 250 Hz low-pass;
// mid is a 20 Hz high-pass, a 4th-order 250 Hz high-pass, then a 4th-order 4 kHz low-pass; treble
// is a 4th-order 4 kHz high-pass then a 12 kHz low-pass. Same maths as the Windows meter.
final class Analyzer {
    private let dc: Biquad
    private let bassA: Biquad, bassB: Biquad
    private let midA: Biquad, midB: Biquad, midC: Biquad, midD: Biquad
    private let trebleA: Biquad, trebleB: Biquad, trebleC: Biquad
    private var sumAll = 0.0, sumBass = 0.0, sumMid = 0.0, sumTreble = 0.0
    private var count = 0
    private var peakBass = 0.003, peakMid = 0.003, peakTreble = 0.003
    // The peaks fall by half in about 10 seconds at 60 frames a second.
    private let peakDecay = 0.998850
    private let peakFloor = 0.003

    init(rate: Double) {
        dc = Biquad(low: false, rate: rate, freq: 20)
        bassA = Biquad(low: true, rate: rate, freq: 250)
        bassB = Biquad(low: true, rate: rate, freq: 250)
        midA = Biquad(low: false, rate: rate, freq: 250)
        midB = Biquad(low: false, rate: rate, freq: 250)
        midC = Biquad(low: true, rate: rate, freq: 4000)
        midD = Biquad(low: true, rate: rate, freq: 4000)
        trebleA = Biquad(low: false, rate: rate, freq: 4000)
        trebleB = Biquad(low: false, rate: rate, freq: 4000)
        trebleC = Biquad(low: true, rate: rate, freq: 12000)
    }

    func add(_ x: Double) {
        let d = dc.process(x)
        let b = bassB.process(bassA.process(d))
        let m = midD.process(midC.process(midB.process(midA.process(d))))
        let t = trebleC.process(trebleB.process(trebleA.process(x)))
        sumAll += x * x
        sumBass += b * b
        sumMid += m * m
        sumTreble += t * t
        count += 1
    }

    private func clamp01(_ v: Double) -> Double {
        if v.isNaN { return 0 }
        return min(1.0, max(0.0, v))
    }

    func take() -> (Double, Double, Double, Double) {
        let n = Double(max(1, count))
        let rmsAll = (sumAll / n).squareRoot()
        let rmsBass = (sumBass / n).squareRoot()
        let rmsMid = (sumMid / n).squareRoot()
        let rmsTreble = (sumTreble / n).squareRoot()
        sumAll = 0
        sumBass = 0
        sumMid = 0
        sumTreble = 0
        count = 0
        // Loudness: a soft log curve from -60 dB (0) to 0 dB (1).
        let db = 20.0 * log10(rmsAll + 1e-9)
        let level = clamp01((db + 60.0) / 60.0)
        // Bass, mid and treble: relative to a slowly falling peak.
        peakBass = max(max(peakBass * peakDecay, rmsBass), peakFloor)
        peakMid = max(max(peakMid * peakDecay, rmsMid), peakFloor)
        peakTreble = max(max(peakTreble * peakDecay, rmsTreble), peakFloor)
        return (
            level, clamp01(rmsBass / peakBass), clamp01(rmsMid / peakMid),
            clamp01(rmsTreble / peakTreble)
        )
    }
}

func address(_ selector: AudioObjectPropertySelector) -> AudioObjectPropertyAddress {
    AudioObjectPropertyAddress(
        mSelector: selector,
        mScope: kAudioObjectPropertyScopeGlobal,
        mElement: kAudioObjectPropertyElementMain)
}

/// The UID of the default output device, which the tap's aggregate device uses as its clock.
func defaultOutputUID() -> String? {
    var deviceAddress = address(kAudioHardwarePropertyDefaultSystemOutputDevice)
    var device = AudioObjectID(kAudioObjectUnknown)
    var size = UInt32(MemoryLayout<AudioObjectID>.size)
    guard AudioObjectGetPropertyData(
        AudioObjectID(kAudioObjectSystemObject), &deviceAddress, 0, nil, &size, &device) == noErr,
        device != AudioObjectID(kAudioObjectUnknown)
    else { return nil }
    var uidAddress = address(kAudioDevicePropertyDeviceUID)
    var uid: Unmanaged<CFString>?
    size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
    guard AudioObjectGetPropertyData(device, &uidAddress, 0, nil, &size, &uid) == noErr,
        let value = uid?.takeRetainedValue()
    else { return nil }
    return value as String
}

@available(macOS 14.2, *)
func runMeter() -> Never {

    let tapDescription = CATapDescription(stereoGlobalTapButExcludeProcesses: [])
    tapDescription.uuid = UUID()
    tapDescription.muteBehavior = .unmuted
    tapDescription.isPrivate = true

    var tapID = AudioObjectID(kAudioObjectUnknown)
    guard AudioHardwareCreateProcessTap(tapDescription, &tapID) == noErr else {
        unavailable("needs-permission")
    }

    var formatAddress = address(kAudioTapPropertyFormat)
    var format = AudioStreamBasicDescription()
    var formatSize = UInt32(MemoryLayout<AudioStreamBasicDescription>.size)
    guard AudioObjectGetPropertyData(tapID, &formatAddress, 0, nil, &formatSize, &format) == noErr,
        format.mFormatID == kAudioFormatLinearPCM,
        (format.mFormatFlags & kAudioFormatFlagIsFloat) != 0,
        format.mBitsPerChannel == 32,
        format.mSampleRate >= 8000
    else {
        AudioHardwareDestroyProcessTap(tapID)
        unavailable("unsupported")
    }

    guard let outputUID = defaultOutputUID() else {
        AudioHardwareDestroyProcessTap(tapID)
        unavailable("unsupported")
    }

    let aggregate: [String: Any] = [
        kAudioAggregateDeviceNameKey: "Project Illusion meter",
        kAudioAggregateDeviceUIDKey: UUID().uuidString,
        kAudioAggregateDeviceMainSubDeviceKey: outputUID,
        kAudioAggregateDeviceIsPrivateKey: true,
        kAudioAggregateDeviceIsStackedKey: false,
        kAudioAggregateDeviceTapAutoStartKey: true,
        kAudioAggregateDeviceSubDeviceListKey: [[kAudioSubDeviceUIDKey: outputUID]],
        kAudioAggregateDeviceTapListKey: [
            [
                kAudioSubTapUIDKey: tapDescription.uuid.uuidString,
                kAudioSubTapDriftCompensationKey: true,
            ]
        ],
    ]
    var aggregateID = AudioObjectID(kAudioObjectUnknown)
    guard AudioHardwareCreateAggregateDevice(aggregate as CFDictionary, &aggregateID) == noErr else {
        AudioHardwareDestroyProcessTap(tapID)
        unavailable("needs-permission")
    }

    // Everything below runs on this one queue, so the analyser needs no lock.
    let queue = DispatchQueue(label: "project-illusion.audio")
    let analyzer = Analyzer(rate: format.mSampleRate)
    var procID: AudioDeviceIOProcID?

    func tearDown() {
        if let id = procID {
            AudioDeviceStop(aggregateID, id)
            AudioDeviceDestroyIOProcID(aggregateID, id)
        }
        AudioHardwareDestroyAggregateDevice(aggregateID)
        AudioHardwareDestroyProcessTap(tapID)
    }

    let created = AudioDeviceCreateIOProcIDWithBlock(&procID, aggregateID, queue) {
        _, inputData, _, _, _ in
        // Float samples, interleaved (one buffer of N channels) or not (N buffers of one channel).
        let buffers = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: inputData))
        guard buffers.count > 0 else { return }
        let first = buffers[0]
        let firstChannels = max(1, Int(first.mNumberChannels))
        let frames = Int(first.mDataByteSize) / (MemoryLayout<Float>.size * firstChannels)
        if frames <= 0 { return }
        for f in 0..<frames {
            var sum = 0.0
            var seen = 0
            for buffer in buffers {
                guard let data = buffer.mData else { continue }
                let channels = max(1, Int(buffer.mNumberChannels))
                let available = Int(buffer.mDataByteSize) / MemoryLayout<Float>.size
                if (f + 1) * channels > available { continue }
                let samples = data.assumingMemoryBound(to: Float.self)
                for c in 0..<channels {
                    sum += Double(samples[f * channels + c])
                    seen += 1
                }
            }
            if seen > 0 {
                let mono = sum / Double(seen)
                analyzer.add(mono.isFinite ? mono : 0)
            }
        }
    }
    guard created == noErr, let started = procID, AudioDeviceStart(aggregateID, started) == noErr
    else {
        tearDown()
        unavailable("needs-permission")
    }

    let timer = DispatchSource.makeTimerSource(queue: queue)
    timer.schedule(
        deadline: .now() + .milliseconds(16), repeating: .milliseconds(16),
        leeway: .milliseconds(1))
    timer.setEventHandler {
        let (l, b, m, t) = analyzer.take()
        line(String(format: "{\"l\":%.3f,\"b\":%.3f,\"m\":%.3f,\"t\":%.3f}", l, b, m, t))
    }
    timer.resume()

    // End on SIGTERM or SIGINT, tearing the tap down first.
    for signalNumber in [SIGTERM, SIGINT] {
        signal(signalNumber, SIG_IGN)
        let source = DispatchSource.makeSignalSource(signal: signalNumber, queue: queue)
        source.setEventHandler {
            tearDown()
            exit(0)
        }
        source.resume()
    }

    // End when stdin closes: the helper is gone.
    DispatchQueue.global().async {
        drainStdin()
        queue.sync {
            tearDown()
            exit(0)
        }
    }

    dispatchMain()
}

if #available(macOS 14.2, *) {
    runMeter()
} else {
    unavailable("unsupported")
}
