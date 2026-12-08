$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$RootDir = Split-Path -Parent $PSScriptRoot
$DesktopDir = Join-Path $RootDir "desktop"
$ResourcesDir = Join-Path $DesktopDir "resources"
$BinDir = Join-Path $ResourcesDir "bin"
$TempDir = Join-Path $env:TEMP "videostudio-build-tmp"

New-Item -ItemType Directory -Force -Path $BinDir | Out-Null
New-Item -ItemType Directory -Force -Path $TempDir | Out-Null

Write-Host "[1/6] Kiem tra Node.js & npm..." -ForegroundColor Cyan
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Host "Chua thay Node.js. Dang thu cai dat qua winget..." -ForegroundColor Yellow
    if (Get-Command winget -ErrorAction SilentlyContinue) {
        winget install OpenJS.NodeJS.LTS --silent --accept-package-agreements --accept-source-agreements
        $env:Path = [System.Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path","User")
    }
    if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
        throw "Vui long cai dat Node.js LTS (https://nodejs.org) roi chay lai Build_Windows_EXE.bat"
    }
}

Write-Host "[2/6] Tao bieu tuong ung dung (.ico)..." -ForegroundColor Cyan
$IconPath = Join-Path $ResourcesDir "icon.ico"
if (-not (Test-Path $IconPath)) {
    Add-Type -AssemblyName System.Drawing
    $bmp = New-Object System.Drawing.Bitmap 256, 256
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.Clear([System.Drawing.Color]::Transparent)

    $rect = New-Object System.Drawing.Rectangle 12, 12, 232, 232
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $radius = 52
    $d = $radius * 2
    $path.AddArc($rect.X, $rect.Y, $d, $d, 180, 90)
    $path.AddArc($rect.Right - $d, $rect.Y, $d, $d, 270, 90)
    $path.AddArc($rect.Right - $d, $rect.Bottom - $d, $d, $d, 0, 90)
    $path.AddArc($rect.X, $rect.Bottom - $d, $d, $d, 90, 90)
    $path.CloseFigure()

    $brush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        (New-Object System.Drawing.Point 0, 0),
        (New-Object System.Drawing.Point 256, 256),
        ([System.Drawing.Color]::FromArgb(255, 29, 78, 216)),
        ([System.Drawing.Color]::FromArgb(255, 11, 37, 107))
    )
    $g.FillPath($brush, $path)

    $tri = @(
        (New-Object System.Drawing.PointF 98, 76),
        (New-Object System.Drawing.PointF 98, 180),
        (New-Object System.Drawing.PointF 184, 128)
    )
    $g.FillPolygon([System.Drawing.Brushes]::White, $tri)
    $g.Dispose()

    $msPng = New-Object System.IO.MemoryStream
    $bmp.Save($msPng, [System.Drawing.Imaging.ImageFormat]::Png)
    $pngBytes = $msPng.ToArray()

    $fs = [System.IO.File]::Create($IconPath)
    $bw = New-Object System.IO.BinaryWriter($fs)
    $bw.Write([UInt16]0)
    $bw.Write([UInt16]1)
    $bw.Write([UInt16]1)
    $bw.Write([Byte]0)
    $bw.Write([Byte]0)
    $bw.Write([Byte]0)
    $bw.Write([Byte]0)
    $bw.Write([UInt16]1)
    $bw.Write([UInt16]32)
    $bw.Write([UInt32]$pngBytes.Length)
    $bw.Write([UInt32]22)
    $bw.Write($pngBytes)
    $bw.Close()
    $fs.Close()
    $bmp.Dispose()
}

Write-Host "[3/6] Tai san cong cu Windows (yt-dlp.exe, ffmpeg.exe, deno.exe)..." -ForegroundColor Cyan

$YtDlpExe = Join-Path $BinDir "yt-dlp.exe"
if (-not (Test-Path $YtDlpExe)) {
    Write-Host "  -> Dang tai yt-dlp.exe..."
    Invoke-WebRequest -Uri "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe" -OutFile $YtDlpExe
}

$FfmpegExe = Join-Path $BinDir "ffmpeg.exe"
if (-not (Test-Path $FfmpegExe)) {
    Write-Host "  -> Dang tai ffmpeg essentials (gyan.dev)..."
    $ffZip = Join-Path $TempDir "ffmpeg-release-essentials.zip"
    $ffExtract = Join-Path $TempDir "ffmpeg-extract"
    Invoke-WebRequest -Uri "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip" -OutFile $ffZip
    if (Test-Path $ffExtract) { Remove-Item $ffExtract -Recurse -Force }
    Expand-Archive -Path $ffZip -DestinationPath $ffExtract -Force
    $foundFfmpeg = Get-ChildItem -Path $ffExtract -Recurse -Filter "ffmpeg.exe" | Select-Object -First 1
    $foundFfprobe = Get-ChildItem -Path $ffExtract -Recurse -Filter "ffprobe.exe" | Select-Object -First 1
    if (-not $foundFfmpeg) { throw "Khong tim thay ffmpeg.exe trong goi tai ve" }
    Copy-Item $foundFfmpeg.FullName $FfmpegExe -Force
    if ($foundFfprobe) {
        Copy-Item $foundFfprobe.FullName (Join-Path $BinDir "ffprobe.exe") -Force
    }
}

$DenoExe = Join-Path $BinDir "deno.exe"
if (-not (Test-Path $DenoExe)) {
    Write-Host "  -> Dang tai deno.exe (giai ma YouTube JS)..."
    $denoZip = Join-Path $TempDir "deno-win.zip"
    $denoExtract = Join-Path $TempDir "deno-extract"
    Invoke-WebRequest -Uri "https://github.com/denoland/deno/releases/latest/download/deno-x86_64-pc-windows-msvc.zip" -OutFile $denoZip
    if (Test-Path $denoExtract) { Remove-Item $denoExtract -Recurse -Force }
    Expand-Archive -Path $denoZip -DestinationPath $denoExtract -Force
    $foundDeno = Get-ChildItem -Path $denoExtract -Recurse -Filter "deno.exe" | Select-Object -First 1
    if ($foundDeno) {
        Copy-Item $foundDeno.FullName $DenoExe -Force
    }
}

Write-Host "[4/6] Bien dich giao dien Web & may chu Node noi bo..." -ForegroundColor Cyan
Push-Location $RootDir
try {
    if (-not (Test-Path (Join-Path $RootDir "node_modules"))) {
        npm install --legacy-peer-deps --no-audit --no-fund
        if ($LASTEXITCODE -ne 0) { throw "Loi cai dat dependencies goc" }
    }
    npm run build
    if ($LASTEXITCODE -ne 0) { throw "Loi build giao dien Vite" }

    $DistWeb = Join-Path $DesktopDir "dist-web"
    $DistServer = Join-Path $DesktopDir "dist-server"
    if (Test-Path $DistWeb) { Remove-Item $DistWeb -Recurse -Force }
    New-Item -ItemType Directory -Force -Path $DistWeb | Out-Null
    New-Item -ItemType Directory -Force -Path $DistServer | Out-Null

    Copy-Item -Path (Join-Path $RootDir "dist\*") -Destination $DistWeb -Recurse -Force
    $AiStudioLeak = Join-Path $DistWeb "assets\aistudio"
    if (Test-Path $AiStudioLeak) { Remove-Item $AiStudioLeak -Recurse -Force }

    npx esbuild server.ts --bundle --platform=node --format=esm --external:vite --external:express --external:archiver --outfile="$DistServer\server.mjs"
    if ($LASTEXITCODE -ne 0) { throw "Loi dong goi server.mjs" }
} finally {
    Pop-Location
}

Write-Host "[5/6] Cai dat goi Electron & electron-builder..." -ForegroundColor Cyan
Push-Location $DesktopDir
try {
    npm install --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw "Loi cai dat Electron trong thu muc desktop/" }

    Write-Host "[6/6] Dang tao file cai dat Windows .EXE (NSIS Installer)..." -ForegroundColor Cyan
    npx electron-builder --win nsis --x64
    if ($LASTEXITCODE -ne 0) { throw "Loi dong goi file .EXE" }
} finally {
    Pop-Location
}

$ReleaseDir = Join-Path $RootDir "release"
Write-Host ""
Write-Host "THANH CONG! Bo cai dat .exe da san sang tai: $ReleaseDir" -ForegroundColor Green
if (Test-Path $ReleaseDir) {
    Start-Process explorer.exe $ReleaseDir
}
