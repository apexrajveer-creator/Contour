# Fetch yt-dlp and FFmpeg (used by Search song) into src-tauri/binaries with the names Tauri's
# externalBin expects, plus FFmpeg's licence, which the installer ships alongside it. Run from the project folder before building:
#   powershell -ExecutionPolicy Bypass -File scripts\fetch-tools.ps1
$ErrorActionPreference = 'Stop'
$bin = Join-Path $PSScriptRoot '..\src-tauri\binaries'
New-Item -ItemType Directory -Force -Path $bin | Out-Null
$triple = 'x86_64-pc-windows-msvc'

Write-Host 'Downloading yt-dlp...'
Invoke-WebRequest 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe' -OutFile (Join-Path $bin "yt-dlp-$triple.exe")

Write-Host 'Downloading ffmpeg (essentials build)...'
$zip = Join-Path $env:TEMP 'ffmpeg-essentials.zip'
Invoke-WebRequest 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip' -OutFile $zip
$tmp = Join-Path $env:TEMP 'ffmpeg-essentials'
if (Test-Path $tmp) { Remove-Item -Recurse -Force $tmp }
Expand-Archive $zip -DestinationPath $tmp
$ff = Get-ChildItem $tmp -Recurse -Filter 'ffmpeg.exe' | Select-Object -First 1
Copy-Item $ff.FullName (Join-Path $bin "ffmpeg-$triple.exe") -Force
# FFmpeg is GPL-licensed: its licence and the source location travel with the installer
$lic = Get-ChildItem $tmp -Recurse -Filter 'LICENSE*' | Select-Object -First 1
if ($lic) { Copy-Item $lic.FullName (Join-Path $bin 'FFmpeg-LICENSE.txt') -Force }
else { Set-Content (Join-Path $bin 'FFmpeg-LICENSE.txt') 'FFmpeg is licensed under the GNU General Public License v3. Full text: https://www.gnu.org/licenses/gpl-3.0.txt' }
Set-Content (Join-Path $bin 'FFmpeg-SOURCE.txt') ("This copy of FFmpeg is the release essentials build from https://www.gyan.dev/ffmpeg/builds/`r`n" + "Source code: https://ffmpeg.org/download.html and https://github.com/FFmpeg/FFmpeg")
Remove-Item -Recurse -Force $tmp, $zip

Get-ChildItem $bin | ForEach-Object { '{0,8:N1} MB  {1}' -f ($_.Length / 1MB), $_.Name }
Write-Host 'Done. Now build: cargo tauri build --features cuda'
