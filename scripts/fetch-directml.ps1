# Fetch Microsoft's DirectML runtime (the version ONNX Runtime needs) into src-tauri/dll, so the
# Windows installer ships it next to contour.exe. Without it, installed copies of Contour load the
# much older DirectML from System32 and GPU separation fails partway through a job.
# Run once from the project folder before building:
#   powershell -ExecutionPolicy Bypass -File scripts\fetch-directml.ps1
$ErrorActionPreference = 'Stop'
$version = '1.15.4'
$dest = Join-Path $PSScriptRoot '..\src-tauri\dll'
New-Item -ItemType Directory -Force -Path $dest | Out-Null
$pkg = Join-Path $env:TEMP "directml-$version.zip"
$tmp = Join-Path $env:TEMP "directml-$version"
Write-Host "Downloading DirectML $version from NuGet..."
Invoke-WebRequest "https://www.nuget.org/api/v2/package/Microsoft.AI.DirectML/$version" -OutFile $pkg
if (Test-Path $tmp) { Remove-Item -Recurse -Force $tmp }
Expand-Archive $pkg -DestinationPath $tmp
$dll = Join-Path $tmp 'bin\x64-win\DirectML.dll'
if (-not (Test-Path $dll)) { throw "DirectML.dll wasn't where expected in the package ($dll)." }
Copy-Item $dll (Join-Path $dest 'DirectML.dll') -Force
Remove-Item -Recurse -Force $tmp, $pkg
$info = Get-Item (Join-Path $dest 'DirectML.dll')
'{0:N1} MB  DirectML.dll  (version {1})' -f ($info.Length / 1MB), $info.VersionInfo.FileVersion
Write-Host 'Done. Now build: cargo tauri build --features cuda'
