# Contour separation study: one command, full MUSDB18-HQ test set, on this PC's GPU.
#
#   powershell -ExecutionPolicy Bypass -File research\run_all.ps1 -Musdb D:\data\musdb18hq -Device directml
#
# Needs: Python 3 with  pip install musdb museval scipy soundfile
#        the MUSDB18-HQ dataset (https://zenodo.org/records/3338373), unzipped
# Results: research\runs\  and  research\results.md
param(
  [Parameter(Mandatory = $true)][string]$Musdb,
  [ValidateSet('directml', 'cuda', 'cpu')][string]$Device = 'directml',
  [int]$Limit = 0
)
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root
$Data = Join-Path $Root 'research\data\musdb18hq-test'
$Runs = Join-Path $Root 'research\runs'
$Cli  = Join-Path $Root 'target\release\contour-cli.exe'

Write-Host "`n▸ Building the benchmark tool" -ForegroundColor Cyan
if ($Device -eq 'cuda') { cargo build --release -p contour-engine --bin contour-cli --features cuda } else { cargo build --release -p contour-engine --bin contour-cli }
if (Test-Path 'src-tauri\dll\DirectML.dll') { Copy-Item 'src-tauri\dll\DirectML.dll' (Split-Path $Cli) -Force }   # the engine loads it from its own folder

if (-not (Test-Path $Data)) {
  Write-Host "`n▸ Preparing MUSDB18-HQ (test set)" -ForegroundColor Cyan
  python research\prepare_musdb.py --root $Musdb --out $Data
}
$lim = @(); if ($Limit -gt 0) { $lim = @('--limit', "$Limit") }

# recipes go through files: Windows PowerShell 5.1 mangles double quotes in native-command arguments
$RecipeDir = Join-Path $Runs '_recipes'; New-Item -ItemType Directory -Force $RecipeDir | Out-Null
function Recipe([string]$name, [string[]]$vocal, [double]$overlap) {
  $r = [ordered]@{ vocal_models = $vocal; inst_models = @(); overlap = $overlap; denoise = $false; swap = $false; demucs_overlap = 0.1; demucs_swap = $false; ft_bag = $false }
  $p = Join-Path $RecipeDir "$name.json"; ($r | ConvertTo-Json -Compress) | Set-Content $p -Encoding ASCII; return "@$p"
}
$configs = @(
  @{ name = 'fast';       tag = 'Fast (Voc FT, 25% overlap)';     args = @('-q', 'fast') },
  @{ name = 'balanced';   tag = 'Balanced (Voc FT, 50% overlap)'; args = @('-q', 'balanced') },
  @{ name = 'max';        tag = 'Max (Mel-Band RoFormer)';        args = @('-q', 'max') },
  @{ name = 'vocft-ov10'; tag = 'Voc FT, 10% overlap';            args = @('--recipe', (Recipe 'vocft-ov10' @('voc_ft') 0.10)) },
  @{ name = 'vocft-ov0';  tag = 'Voc FT, 0% overlap';             args = @('--recipe', (Recipe 'vocft-ov0' @('voc_ft') 0.0)) },
  @{ name = 'kim-ov25';   tag = 'Kim Vocal 2, 25% overlap';       args = @('--recipe', (Recipe 'kim-ov25' @('kim_vocal_2') 0.25)) },
  @{ name = 'ens-vk';     tag = 'Voc FT + Kim Vocal 2';           args = @('--recipe', (Recipe 'ens-vk' @('voc_ft', 'kim_vocal_2') 0.25)) },
  @{ name = 'ens-rf-vf';  tag = 'RoFormer + Voc FT';              args = @('--recipe', (Recipe 'ens-rf-vf' @('mel_roformer', 'voc_ft') 0.25)) }
)
foreach ($c in $configs) {
  $out = Join-Path $Runs $c.name
  if (Test-Path (Join-Path $out 'run.json')) { Write-Host "  (have $($c.name))"; continue }
  Write-Host "`n▸ Separating: $($c.tag)" -ForegroundColor Cyan
  & $Cli bench $Data -o $out --stems 2 --device $Device --tag $c.tag @lim @($c.args)
  if ($LASTEXITCODE -ne 0) { throw "bench failed for $($c.name)" }
}

Write-Host "`n▸ Lyrics timings for the gating study (Whisper on the Max vocals)" -ForegroundColor Cyan
$Lyr = Join-Path $Runs 'lyrics-max'
if (-not (Test-Path $Lyr)) {
  $voc = Get-ChildItem (Join-Path $Runs 'max') -Recurse -Filter 'vocals.wav' | ForEach-Object FullName
  & $Cli lyrics @voc -o $Lyr --device $Device
}
foreach ($act in 'oracle', 'self', 'lyrics') {
  $out = Join-Path $Runs "max+gate-$act"
  if (-not (Test-Path $out)) {
    $extra = @(); if ($act -eq 'lyrics') { $extra = @('--lyrics', $Lyr) }
    python research\postprocess.py gate --dataset $Data --run (Join-Path $Runs 'max') --out $out --activity $act @extra
  }
}
$cons = Join-Path $Runs 'max+consist'
if (-not (Test-Path $cons)) { python research\postprocess.py consist --dataset $Data --run (Join-Path $Runs 'max') --out $cons }
$band = Join-Path $Runs 'band-vf-rf'
if (-not (Test-Path $band)) { python research\postprocess.py ensemble --dataset $Data --run (Join-Path $Runs 'fast') --run-b (Join-Path $Runs 'max') --out $band --mode band --split 1000 }

Write-Host "`n▸ Scoring every run" -ForegroundColor Cyan
Get-ChildItem $Runs -Directory | Where-Object { $_.Name -notin @('lyrics-max', '_recipes') } | ForEach-Object {
  if (-not (Test-Path (Join-Path $_.FullName 'summary.json'))) { python research\evaluate.py $Data $_.FullName }
}

Write-Host "`n▸ Comparisons (paired, Wilcoxon)" -ForegroundColor Cyan
$cmp = @()
foreach ($pair in @(@('fast', 'balanced'), @('fast', 'vocft-ov10'), @('fast', 'vocft-ov0'), @('fast', 'kim-ov25'), @('fast', 'ens-vk'),
                    @('fast', 'max'), @('max', 'ens-rf-vf'), @('max', 'band-vf-rf'), @('max', 'max+gate-self'), @('max', 'max+gate-lyrics'),
                    @('max', 'max+gate-oracle'), @('max', 'max+consist'))) {
  $cmp += (python research\compare.py (Join-Path $Runs $pair[0]) (Join-Path $Runs $pair[1]) --metric SDR SIR globalSDR PES EPS) -join "`n"
  $cmp += ''
}
$table = (python research\report.py (Get-ChildItem $Runs -Directory | Where-Object { $_.Name -notin @('lyrics-max', '_recipes') } | ForEach-Object FullName) --source vocals) -join "`n"
$gpu = (Get-CimInstance Win32_VideoController | Select-Object -First 1).Name
$cpu = (Get-CimInstance Win32_Processor | Select-Object -First 1).Name
@"
# Contour separation study: results

Dataset: MUSDB18-HQ test set$(if ($Limit -gt 0) { " (first $Limit tracks)" }). Device: $Device. GPU: $gpu. CPU: $cpu.
Generated $(Get-Date -Format 'yyyy-MM-dd HH:mm').

## Vocals

$table

## Paired comparisons

``````
$($cmp -join "`n")
``````
"@ | Set-Content (Join-Path $Root 'research\results.md') -Encoding UTF8
Write-Host "`n✓ Done: research\results.md" -ForegroundColor Green
