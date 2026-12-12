# Project Illusion audio meter. Windows PowerShell 5.1.
#
# Started by the system helper only while one page stream is open, never by hand and never from
# user input. It listens to what the default playback device is playing (WASAPI shared-mode
# loopback, Windows Core Audio through COM) and writes numbers only, about 60 lines a second:
#   {"l":0.420,"b":0.310,"m":0.200,"t":0.100}   loudness, bass (20 to 250 Hz), mid (250 Hz to 4 kHz),
#   treble (4 to 12 kHz), 0 to 1
# The sound itself is analysed in memory and thrown away: nothing is recorded, saved or sent, and
# no file or network is used. All code is the inline C# below, compiled by the .NET compiler that
# ships with Windows. No third-party code or downloaded file is involved.
#
# stdin takes no commands. Every byte is read and ignored; it only tells the script when the
# helper is gone, and the script then ends. If loopback is not possible it prints
# {"available":false} once and idles until stdin closes.

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)

$source = @'
using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

namespace IllusionAudio
{
    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
    internal class MMDeviceEnumeratorCom { }

    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"),
     InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IMMDeviceEnumerator
    {
        [PreserveSig] int EnumAudioEndpoints(int dataFlow, int stateMask, out IntPtr devices);
        [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice device);
    }

    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"),
     InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IMMDevice
    {
        [PreserveSig] int Activate(ref Guid iid, int clsCtx, IntPtr activationParams,
            [MarshalAs(UnmanagedType.IUnknown)] out object iface);
    }

    [ComImport, Guid("1CB9AD4C-DBFA-4C32-B178-C2F568A703B2"),
     InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IAudioClient
    {
        [PreserveSig] int Initialize(int shareMode, int streamFlags, long bufferDuration,
            long periodicity, IntPtr format, IntPtr sessionGuid);
        [PreserveSig] int GetBufferSize(out uint bufferFrames);
        [PreserveSig] int GetStreamLatency(out long latency);
        [PreserveSig] int GetCurrentPadding(out uint padding);
        [PreserveSig] int IsFormatSupported(int shareMode, IntPtr format, out IntPtr closest);
        [PreserveSig] int GetMixFormat(out IntPtr format);
        [PreserveSig] int GetDevicePeriod(out long defaultPeriod, out long minimumPeriod);
        [PreserveSig] int Start();
        [PreserveSig] int Stop();
        [PreserveSig] int Reset();
        [PreserveSig] int SetEventHandle(IntPtr handle);
        [PreserveSig] int GetService(ref Guid iid,
            [MarshalAs(UnmanagedType.IUnknown)] out object service);
    }

    [ComImport, Guid("C8ADBD64-E71E-48A0-A4DE-185C395CD317"),
     InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IAudioCaptureClient
    {
        [PreserveSig] int GetBuffer(out IntPtr data, out uint frames, out uint flags,
            out ulong devicePosition, out ulong qpcPosition);
        [PreserveSig] int ReleaseBuffer(uint framesRead);
        [PreserveSig] int GetNextPacketSize(out uint frames);
    }

    /// <summary>Second-order filter (RBJ cookbook), transposed direct form II.</summary>
    internal sealed class Biquad
    {
        private double b0, b1, b2, a1, a2, z1, z2;

        private Biquad(double b0, double b1, double b2, double a0, double a1, double a2)
        {
            this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0;
            this.a1 = a1 / a0; this.a2 = a2 / a0;
        }

        public static Biquad LowPass(double rate, double freq)
        {
            double w = 2.0 * Math.PI * Math.Min(freq, rate * 0.45) / rate;
            double cs = Math.Cos(w), alpha = Math.Sin(w) / (2.0 * 0.70710678);
            return new Biquad((1 - cs) / 2, 1 - cs, (1 - cs) / 2, 1 + alpha, -2 * cs, 1 - alpha);
        }

        public static Biquad HighPass(double rate, double freq)
        {
            double w = 2.0 * Math.PI * Math.Min(freq, rate * 0.45) / rate;
            double cs = Math.Cos(w), alpha = Math.Sin(w) / (2.0 * 0.70710678);
            return new Biquad((1 + cs) / 2, -(1 + cs), (1 + cs) / 2, 1 + alpha, -2 * cs, 1 - alpha);
        }

        public double Process(double x)
        {
            double y = b0 * x + z1;
            z1 = b1 * x - a1 * y + z2;
            z2 = b2 * x - a2 * y;
            return y;
        }
    }

    /// <summary>
    /// Loudness, bass, mid and treble of a mono signal, once per frame. Two band filters per band
    /// are cheaper than an FFT and do the job: bass is a 20 Hz high-pass then a 4th-order 250 Hz
    /// low-pass; mid is a 20 Hz high-pass, a 4th-order 250 Hz high-pass, then a 4th-order 4 kHz
    /// low-pass; treble is a 4th-order 4 kHz high-pass then a 12 kHz low-pass.
    /// </summary>
    internal sealed class Analyzer
    {
        private readonly Biquad dc, bassA, bassB, midA, midB, midC, midD, trebleA, trebleB, trebleC;
        private double sumAll, sumBass, sumMid, sumTreble;
        private int count;
        private double peakBass = 0.003, peakMid = 0.003, peakTreble = 0.003;
        // The peaks fall by half in about 10 seconds at 60 frames a second.
        private const double PeakDecay = 0.998850;
        private const double PeakFloor = 0.003;

        public Analyzer(double rate)
        {
            dc = Biquad.HighPass(rate, 20);
            bassA = Biquad.LowPass(rate, 250);
            bassB = Biquad.LowPass(rate, 250);
            midA = Biquad.HighPass(rate, 250);
            midB = Biquad.HighPass(rate, 250);
            midC = Biquad.LowPass(rate, 4000);
            midD = Biquad.LowPass(rate, 4000);
            trebleA = Biquad.HighPass(rate, 4000);
            trebleB = Biquad.HighPass(rate, 4000);
            trebleC = Biquad.LowPass(rate, 12000);
        }

        public void Add(double x)
        {
            double d = dc.Process(x);
            double b = bassB.Process(bassA.Process(d));
            double m = midD.Process(midC.Process(midB.Process(midA.Process(d))));
            double t = trebleC.Process(trebleB.Process(trebleA.Process(x)));
            sumAll += x * x; sumBass += b * b; sumMid += m * m; sumTreble += t * t;
            count++;
        }

        /// <summary>Samples that arrive as silence still count, so a quiet frame reads as quiet.</summary>
        public void AddSilence(int samples)
        {
            count += samples;
        }

        public void Take(out double level, out double bass, out double mid, out double treble)
        {
            double n = Math.Max(1, count);
            double rmsAll = Math.Sqrt(sumAll / n);
            double rmsBass = Math.Sqrt(sumBass / n);
            double rmsMid = Math.Sqrt(sumMid / n);
            double rmsTreble = Math.Sqrt(sumTreble / n);
            sumAll = 0; sumBass = 0; sumMid = 0; sumTreble = 0; count = 0;

            // Loudness: a soft log curve from -60 dB (0) to 0 dB (1).
            double db = 20.0 * Math.Log10(rmsAll + 1e-9);
            level = Clamp01((db + 60.0) / 60.0);

            // Bass, mid and treble: relative to a slowly falling peak, so quiet and loud music both fill the range.
            peakBass = Math.Max(Math.Max(peakBass * PeakDecay, rmsBass), PeakFloor);
            peakMid = Math.Max(Math.Max(peakMid * PeakDecay, rmsMid), PeakFloor);
            peakTreble = Math.Max(Math.Max(peakTreble * PeakDecay, rmsTreble), PeakFloor);
            bass = Clamp01(rmsBass / peakBass);
            mid = Clamp01(rmsMid / peakMid);
            treble = Clamp01(rmsTreble / peakTreble);
        }

        private static double Clamp01(double v)
        {
            if (double.IsNaN(v)) return 0;
            return v < 0 ? 0 : (v > 1 ? 1 : v);
        }
    }

    public static class Loopback
    {
        // The default timer tick is about 15.6 ms, which would round a 16 ms frame to 2 ticks.
        // One millisecond is asked for while the meter runs and given back when it ends.
        [DllImport("winmm.dll")] private static extern uint timeBeginPeriod(uint milliseconds);
        [DllImport("winmm.dll")] private static extern uint timeEndPeriod(uint milliseconds);

        private static volatile bool stop;

        private const int Shared = 0;
        private const int LoopbackFlag = 0x00020000;
        private const uint SilentFlag = 0x2;
        private const int RenderFlow = 0;       // eRender
        private const int ConsoleRole = 0;      // eConsole
        private const int ClsCtxAll = 23;
        private const int FrameMs = 16;

        private sealed class Capture
        {
            public IAudioClient Client;
            public IAudioCaptureClient Reader;
            public int Channels;
            public bool Float;
            public Analyzer Analyzer;
            public float[] FloatBuffer = new float[0];
            public short[] ShortBuffer = new short[0];
        }

        /// <summary>Reads and ignores stdin. When it closes, the helper is gone, so stop.</summary>
        private static void WatchStdin()
        {
            try
            {
                Stream input = Console.OpenStandardInput();
                byte[] sink = new byte[64];
                while (input.Read(sink, 0, sink.Length) > 0) { }
            }
            catch (Exception) { }
            stop = true;
        }

        /// <summary>Runs until stdin closes. Returns false when capture was never possible.</summary>
        public static bool Run()
        {
            Thread watcher = new Thread(WatchStdin);
            watcher.IsBackground = true;
            watcher.Start();

            Capture cap = Open();
            if (cap == null) return false;

            bool fineTimer = false;
            try { fineTimer = timeBeginPeriod(1) == 0; }
            catch (Exception) { }
            try { RunFrames(cap); }
            finally
            {
                if (fineTimer)
                {
                    try { timeEndPeriod(1); }
                    catch (Exception) { }
                }
            }
            return true;
        }

        private static void RunFrames(Capture cap)
        {
            TextWriter output = Console.Out;
            Stopwatch clock = Stopwatch.StartNew();
            long nextFrame = FrameMs;
            long nextRetry = 0;
            while (!stop)
            {
                if (cap != null)
                {
                    if (!Drain(cap)) { cap = null; nextRetry = clock.ElapsedMilliseconds + 1000; }
                }
                else if (clock.ElapsedMilliseconds >= nextRetry)
                {
                    // The device went away (for example headphones unplugged): try the new default.
                    cap = Open();
                    if (cap == null) nextRetry = clock.ElapsedMilliseconds + 1000;
                }

                long now = clock.ElapsedMilliseconds;
                if (now >= nextFrame)
                {
                    double l = 0, b = 0, m = 0, t = 0;
                    if (cap != null) cap.Analyzer.Take(out l, out b, out m, out t);
                    output.WriteLine("{\"l\":" + l.ToString("0.000", CultureInfo.InvariantCulture) +
                        ",\"b\":" + b.ToString("0.000", CultureInfo.InvariantCulture) +
                        ",\"m\":" + m.ToString("0.000", CultureInfo.InvariantCulture) +
                        ",\"t\":" + t.ToString("0.000", CultureInfo.InvariantCulture) + "}");
                    output.Flush();
                    // Steady 16 ms steps without drift; after a stall, start again from now.
                    nextFrame += FrameMs;
                    if (nextFrame < now) nextFrame = now + FrameMs;
                }
                // Sleep until the next frame (at least 1 ms): about 60 wakeups a second. The capture
                // buffer holds a second, so draining once a frame loses nothing.
                Thread.Sleep((int)Math.Max(1, nextFrame - clock.ElapsedMilliseconds));
            }
        }

        private static Capture Open()
        {
            try
            {
                IMMDeviceEnumerator enumerator = (IMMDeviceEnumerator)new MMDeviceEnumeratorCom();
                IMMDevice device;
                if (enumerator.GetDefaultAudioEndpoint(RenderFlow, ConsoleRole, out device) != 0) return null;

                Guid clientId = new Guid("1CB9AD4C-DBFA-4C32-B178-C2F568A703B2");
                object clientObject;
                if (device.Activate(ref clientId, ClsCtxAll, IntPtr.Zero, out clientObject) != 0) return null;
                IAudioClient client = (IAudioClient)clientObject;

                IntPtr format;
                if (client.GetMixFormat(out format) != 0 || format == IntPtr.Zero) return null;
                int tag = (ushort)Marshal.ReadInt16(format, 0);
                int channels = (ushort)Marshal.ReadInt16(format, 2);
                int rate = Marshal.ReadInt32(format, 4);
                int bits = (ushort)Marshal.ReadInt16(format, 14);
                bool isFloat;
                if (tag == 0xFFFE)
                {
                    // WAVE_FORMAT_EXTENSIBLE: the sub-format GUID starts at byte 24, its first
                    // four bytes say float (3) or integer PCM (1).
                    int sub = Marshal.ReadInt32(format, 24);
                    isFloat = sub == 3;
                    if (sub != 3 && sub != 1) return null;
                }
                else if (tag == 3) isFloat = true;
                else if (tag == 1) isFloat = false;
                else return null;
                if (channels < 1 || channels > 16 || rate < 8000 || rate > 384000) return null;
                if (isFloat ? bits != 32 : bits != 16) return null;

                // One second of buffer. Loopback is polled, so no event handle is needed.
                if (client.Initialize(Shared, LoopbackFlag, 10000000L, 0L, format, IntPtr.Zero) != 0) return null;
                Marshal.FreeCoTaskMem(format);

                Guid readerId = new Guid("C8ADBD64-E71E-48A0-A4DE-185C395CD317");
                object readerObject;
                if (client.GetService(ref readerId, out readerObject) != 0) return null;
                if (client.Start() != 0) return null;

                Capture cap = new Capture();
                cap.Client = client;
                cap.Reader = (IAudioCaptureClient)readerObject;
                cap.Channels = channels;
                cap.Float = isFloat;
                cap.Analyzer = new Analyzer(rate);
                return cap;
            }
            catch (Exception)
            {
                return null;
            }
        }

        /// <summary>Reads every waiting packet into the analyser. False when the device is gone.</summary>
        private static bool Drain(Capture cap)
        {
            try
            {
                uint packet;
                if (cap.Reader.GetNextPacketSize(out packet) != 0) return false;
                while (packet != 0)
                {
                    IntPtr data;
                    uint frames, flags;
                    ulong devicePosition, qpcPosition;
                    if (cap.Reader.GetBuffer(out data, out frames, out flags, out devicePosition, out qpcPosition) != 0) return false;
                    int samples = (int)frames * cap.Channels;
                    if (samples > 0 && samples <= 1 << 20)
                    {
                        if ((flags & SilentFlag) != 0) cap.Analyzer.AddSilence((int)frames);
                        else if (cap.Float) AddFloat(cap, data, (int)frames, samples);
                        else AddShort(cap, data, (int)frames, samples);
                    }
                    if (cap.Reader.ReleaseBuffer(frames) != 0) return false;
                    if (cap.Reader.GetNextPacketSize(out packet) != 0) return false;
                }
                return true;
            }
            catch (Exception)
            {
                return false;
            }
        }

        private static void AddFloat(Capture cap, IntPtr data, int frames, int samples)
        {
            if (cap.FloatBuffer.Length < samples) cap.FloatBuffer = new float[samples];
            Marshal.Copy(data, cap.FloatBuffer, 0, samples);
            int ch = cap.Channels;
            for (int f = 0; f < frames; f++)
            {
                double sum = 0;
                for (int c = 0; c < ch; c++) sum += cap.FloatBuffer[f * ch + c];
                double mono = sum / ch;
                if (double.IsNaN(mono) || double.IsInfinity(mono)) mono = 0;
                cap.Analyzer.Add(mono);
            }
        }

        private static void AddShort(Capture cap, IntPtr data, int frames, int samples)
        {
            if (cap.ShortBuffer.Length < samples) cap.ShortBuffer = new short[samples];
            Marshal.Copy(data, cap.ShortBuffer, 0, samples);
            int ch = cap.Channels;
            for (int f = 0; f < frames; f++)
            {
                double sum = 0;
                for (int c = 0; c < ch; c++) sum += cap.ShortBuffer[f * ch + c];
                cap.Analyzer.Add(sum / ch / 32768.0);
            }
        }
    }
}
'@

$ok = $false
try {
    Add-Type -TypeDefinition $source -Language CSharp | Out-Null
    $ok = [IllusionAudio.Loopback]::Run()
}
catch {
    $ok = $false
}

if (-not $ok) {
    # Loopback is not possible here: say so once, then idle until stdin closes.
    [Console]::Out.WriteLine('{"available":false}')
    [Console]::Out.Flush()
    $stdin = [Console]::OpenStandardInput()
    $buffer = New-Object byte[] 64
    while ($stdin.Read($buffer, 0, $buffer.Length) -gt 0) { }
}
