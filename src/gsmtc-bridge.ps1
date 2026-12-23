$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
[Console]::InputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName System.Runtime.WindowsRuntime
Add-Type -TypeDefinition @"
using System;
using System.Collections.Concurrent;
using System.Runtime.InteropServices;
using System.Threading;
public static class MediaKeys {
    [DllImport("user32.dll")]
    public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
    public const byte VK_VOLUME_MUTE = 0xAD;
    public const byte VK_VOLUME_DOWN = 0xAE;
    public const byte VK_VOLUME_UP = 0xAF;
    public const uint KEYEVENTF_KEYUP = 0x0002;
    public static void Tap(byte vk) {
        keybd_event(vk, 0, 0, UIntPtr.Zero);
        keybd_event(vk, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
    }
}
public static class StdinQueue {
    public static readonly ConcurrentQueue<string> Lines = new ConcurrentQueue<string>();
    public static volatile bool Eof = false;
    public static void Start() {
        var t = new Thread(() => {
            try {
                while (true) {
                    string line = Console.In.ReadLine();
                    if (line == null) { Eof = true; break; }
                    Lines.Enqueue(line);
                }
            } catch { Eof = true; }
        });
        t.IsBackground = true;
        t.Start();
    }
}
"@

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and
    $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]

function AwaitOp($WinRtTask, $ResultType) {
    $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
    $netTask = $asTask.Invoke($null, @($WinRtTask))
    $netTask.Wait(4000) | Out-Null
    if ($netTask.IsCompleted -and -not $netTask.IsFaulted) {
        return $netTask.Result
    }
    return $null
}

[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime] | Out-Null
[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType = WindowsRuntime] | Out-Null
[Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType = WindowsRuntime] | Out-Null

$mgr = AwaitOp ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
if (-not $mgr) {
    Write-Output '{"type":"error","message":"GSMTC unavailable"}'
    exit 1
}

function Pick-Session($manager) {
    $sessions = $manager.GetSessions()
    if (-not $sessions -or $sessions.Count -eq 0) { return $null }

    # Prefer browser / YouTube Music sessions when multiple apps exist
    $preferred = $null
    foreach ($s in $sessions) {
        $id = ([string]$s.SourceAppUserModelId).ToLowerInvariant()
        if ($id -match 'youtube|chrome|msedge|edge|brave|opera|firefox|vivaldi') {
            $pb = $s.GetPlaybackInfo()
            if ($pb -and $pb.PlaybackStatus -eq 'Playing') {
                return $s
            }
            if (-not $preferred) { $preferred = $s }
        }
    }
    if ($preferred) { return $preferred }

    $current = $manager.GetCurrentSession()
    if ($current) { return $current }
    return $sessions[0]
}

function Get-ThumbnailDataUrl($props) {
    if (-not $props -or -not $props.Thumbnail) { return '' }
    try {
        $stream = AwaitOp ($props.Thumbnail.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
        if (-not $stream) { return '' }
        $ct = [string]$stream.ContentType
        if (-not $ct) { $ct = 'image/png' }
        $netStream = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($stream)
        $ms = New-Object System.IO.MemoryStream
        $netStream.CopyTo($ms)
        $bytes = $ms.ToArray()
        $ms.Dispose()
        $netStream.Dispose()
        if ($bytes.Length -lt 64) { return '' }
        $b64 = [Convert]::ToBase64String($bytes)
        return "data:$ct;base64,$b64"
    } catch {
        return ''
    }
}

$lastStateJson = ''
$lastTrackKey = ''
$lastArtKey = ''
[StdinQueue]::Start()

Write-Output '{"type":"ready"}'
[Console]::Out.Flush()

$running = $true
while ($running) {
    # Handle incoming commands without blocking
    $line = $null
    while ([StdinQueue]::Lines.TryDequeue([ref]$line)) {
        $cmdLine = ([string]$line).Trim()
        if ($cmdLine.Length -gt 0) {
            try {
                $cmd = $cmdLine | ConvertFrom-Json
                $session = Pick-Session $mgr
                switch ($cmd.action) {
                    'play-pause' {
                        if ($session) { AwaitOp ($session.TryTogglePlayPauseAsync()) ([bool]) | Out-Null }
                    }
                    'next' {
                        if ($session) { AwaitOp ($session.TrySkipNextAsync()) ([bool]) | Out-Null }
                    }
                    'prev' {
                        if ($session) { AwaitOp ($session.TrySkipPreviousAsync()) ([bool]) | Out-Null }
                    }
                    'seek' {
                        if ($session -and $null -ne $cmd.value) {
                            $ticks = [int64]([double]$cmd.value * 10000000)
                            AwaitOp ($session.TryChangePlaybackPositionAsync($ticks)) ([bool]) | Out-Null
                        }
                    }
                    'vol-up' { [MediaKeys]::Tap([MediaKeys]::VK_VOLUME_UP) }
                    'vol-down' { [MediaKeys]::Tap([MediaKeys]::VK_VOLUME_DOWN) }
                    'toggle-mute' { [MediaKeys]::Tap([MediaKeys]::VK_VOLUME_MUTE) }
                    'quit' { $running = $false }
                }
            } catch { }
        }
    }
    if ([StdinQueue]::Eof) { $running = $false }

    if (-not $running) { break }

    try {
        $session = Pick-Session $mgr
        if (-not $session) {
            $empty = @{
                type = 'state'
                hasTrack = $false
                title = ''
                artist = ''
                album = ''
                isPlaying = $false
                currentTime = 0
                duration = 0
                sourceApp = ''
                artKey = ''
            } | ConvertTo-Json -Compress
            if ($empty -ne $lastStateJson) {
                $lastStateJson = $empty
                $lastTrackKey = ''
                $lastArtKey = ''
                Write-Output $empty
                [Console]::Out.Flush()
            }
        } else {
            $props = AwaitOp ($session.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
            $pb = $session.GetPlaybackInfo()
            $tl = $session.GetTimelineProperties()

            $title = if ($props) { ([string]$props.Title).Trim() } else { '' }
            $artist = if ($props) { ([string]$props.Artist).Trim() } else { '' }
            $album = if ($props) { ([string]$props.AlbumTitle).Trim() } else { '' }
            $sourceApp = [string]$session.SourceAppUserModelId
            $isPlaying = ($pb -and $pb.PlaybackStatus -eq 'Playing')

            $dur = 0.0
            $pos = 0.0
            if ($tl) {
                $dur = [math]::Max(0.0, $tl.EndTime.TotalSeconds - $tl.StartTime.TotalSeconds)
                $pos = [math]::Max(0.0, $tl.Position.TotalSeconds - $tl.StartTime.TotalSeconds)
                if ($isPlaying -and $tl.LastUpdatedTime.Year -gt 2000) {
                    $elapsed = ([DateTimeOffset]::UtcNow - $tl.LastUpdatedTime).TotalSeconds
                    if ($elapsed -gt 0 -and $elapsed -lt 3600) {
                        $pos = [math]::Min($dur, $pos + $elapsed)
                    }
                }
            }

            $hasTrack = ($title.Length -gt 0)
            $trackKey = "$sourceApp|$title|$artist|$album"
            $artKey = if ($hasTrack -and $props -and $props.Thumbnail) { $trackKey } else { '' }

            $payload = @{
                type = 'state'
                hasTrack = $hasTrack
                title = $title
                artist = $artist
                album = $album
                isPlaying = $isPlaying
                currentTime = [math]::Round($pos, 1)
                duration = [math]::Round($dur, 1)
                sourceApp = $sourceApp
                artKey = $artKey
            } | ConvertTo-Json -Compress

            if ($payload -ne $lastStateJson) {
                $lastStateJson = $payload
                Write-Output $payload
                [Console]::Out.Flush()
            }

            if ($artKey.Length -gt 0 -and $artKey -ne $lastArtKey) {
                $lastArtKey = $artKey
                $dataUrl = Get-ThumbnailDataUrl $props
                if ($dataUrl.Length -gt 0) {
                    $artMsg = @{
                        type = 'art'
                        artKey = $artKey
                        dataUrl = $dataUrl
                    } | ConvertTo-Json -Compress
                    Write-Output $artMsg
                    [Console]::Out.Flush()
                }
            } elseif ($trackKey -ne $lastTrackKey) {
                $lastTrackKey = $trackKey
            }
        }
    } catch { }

    Start-Sleep -Milliseconds 350
}
