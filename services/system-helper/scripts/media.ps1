# Project Illusion media bridge. Windows PowerShell 5.1 (the WinRT projection is needed).
#
# Started by the system helper, never by hand and never from user input. It
#   - writes one JSON line of player state to stdout every second, only when it changed;
#   - reads one command word per line from stdin and runs it only on an exact, case-sensitive
#     match of the allow-list below. Any other line is ignored.
# It ends when stdin closes. It makes no network call and writes no file.

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)

$script:last = ''

function Emit([hashtable]$state) {
    $json = $state | ConvertTo-Json -Compress
    if ($json -ne $script:last) {
        $script:last = $json
        [Console]::Out.WriteLine($json)
        [Console]::Out.Flush()
    }
}

function NewState([bool]$available, [bool]$active) {
    return @{
        available = $available; active = $active; playing = $false
        title = $null; artist = $null; app = $null
        position = $null; duration = $null; canSeek = $false
    }
}

try {
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    $asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
            $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
            $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
        })[0]
    $null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
    $null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType = WindowsRuntime]

    function Await($operation, [Type]$resultType) {
        $task = $asTask.MakeGenericMethod($resultType).Invoke($null, @($operation))
        if (-not $task.Wait(3000)) { throw 'timeout' }
        return $task.Result
    }

    $managerType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]
    $propsType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties]
    $manager = Await ($managerType::RequestAsync()) $managerType
}
catch {
    # The WinRT media API is missing (older Windows): report it and idle until stdin closes.
    $manager = $null
}

function ReadState {
    if ($null -eq $manager) { return (NewState $false $false) }
    $state = NewState $true $false
    try {
        $session = $manager.GetCurrentSession()
        if ($null -eq $session) { return $state }
        $info = $session.GetPlaybackInfo()
        $props = Await ($session.TryGetMediaPropertiesAsync()) $propsType
        $timeline = $session.GetTimelineProperties()
        $status = [string]$info.PlaybackStatus
        $playing = ($status -eq 'Playing')
        $app = [string]$session.SourceAppUserModelId
        $duration = ($timeline.EndTime - $timeline.StartTime).TotalSeconds
        $position = ($timeline.Position - $timeline.StartTime).TotalSeconds
        if ($playing) {
            $position += ([DateTimeOffset]::UtcNow - $timeline.LastUpdatedTime).TotalSeconds
        }
        if ($duration -gt 0 -and $position -gt $duration) { $position = $duration }
        if ($position -lt 0) { $position = 0 }
        $state.active = ($status -ne 'Closed' -and $status -ne 'Stopped')
        $state.playing = $playing
        $state.title = [string]$props.Title
        $state.artist = [string]$props.Artist
        $state.app = $app
        if ($duration -gt 0) {
            $state.duration = [math]::Round($duration)
            $state.position = [math]::Round($position)
        }
        $state.canSeek = [bool]$info.Controls.IsPlaybackPositionEnabled
    }
    catch {
        return (NewState $true $false)
    }
    return $state
}

function RunCommand([string]$word) {
    if ($null -eq $manager) { return }
    $session = $manager.GetCurrentSession()
    if ($null -eq $session) { return }
    if ($word -ceq 'Play') { $null = Await ($session.TryPlayAsync()) ([bool]) }
    elseif ($word -ceq 'Pause') { $null = Await ($session.TryPauseAsync()) ([bool]) }
    elseif ($word -ceq 'TogglePlayPause') { $null = Await ($session.TryTogglePlayPauseAsync()) ([bool]) }
    elseif ($word -ceq 'Next') { $null = Await ($session.TrySkipNextAsync()) ([bool]) }
    elseif ($word -ceq 'Previous') { $null = Await ($session.TrySkipPreviousAsync()) ([bool]) }
    elseif ($word -ceq 'Restart') { $null = Await ($session.TryChangePlaybackPositionAsync([int64]0)) ([bool]) }
    # Anything else is ignored.
}

$stdin = [Console]::OpenStandardInput()
$buffer = New-Object byte[] 64
$line = ''
$read = $stdin.ReadAsync($buffer, 0, $buffer.Length)
$nextState = [DateTime]::UtcNow
Emit (ReadState)

while ($true) {
    $done = $false
    try { $done = $read.Wait(250) } catch { break }
    if ($done) {
        $count = $read.Result
        if ($count -le 0) { break }
        for ($i = 0; $i -lt $count; $i++) {
            $b = $buffer[$i]
            if ($b -eq 10) {
                $word = $line.Trim()
                $line = ''
                try { RunCommand $word } catch { }
                # Read the new state shortly after the command took effect.
                $nextState = [DateTime]::UtcNow.AddMilliseconds(300)
            }
            elseif ($b -ge 32 -and $b -lt 127 -and $line.Length -lt 32) {
                $line += [char]$b
            }
            elseif ($b -ne 13) {
                # Too long or not plain ASCII: drop the whole line.
                $line = '#'
            }
        }
        $read = $stdin.ReadAsync($buffer, 0, $buffer.Length)
    }
    if ([DateTime]::UtcNow -ge $nextState) {
        Emit (ReadState)
        $nextState = [DateTime]::UtcNow.AddSeconds(1)
    }
}
