[CmdletBinding()]
param(
    [string]$PlatformJar = "$env:LOCALAPPDATA/ShiyanAndroidBuild/android-35/android.jar",
    [string]$BuildTools = "$env:LOCALAPPDATA/ShiyanAndroidBuild/android-15",
    [switch]$Fuyun,
    [string]$SigningRoot = "$env:LOCALAPPDATA/ShiyanSigning"
)
$ErrorActionPreference = 'Stop'
function Invoke-Checked($Tool, [string[]]$Arguments) {
    & $Tool @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Tool failed ($LASTEXITCODE)" }
}
$project = $PSScriptRoot
$out = Join-Path (Split-Path $project) 'release/android'
$tmp = Join-Path $env:TEMP ('shiyan-apk-' + [guid]::NewGuid())
$classes = Join-Path $tmp 'classes'
$dex = Join-Path $tmp 'dex'
New-Item -ItemType Directory -Force $out,$classes,$dex | Out-Null
$res = Join-Path $tmp 'res'
Copy-Item -Recurse "$project/res" $res
New-Item -ItemType Directory -Force "$res/drawable-nodpi" | Out-Null
Copy-Item "$project/../assets/yue-hong.png" "$res/drawable-nodpi/yue_hong.png"
$manifest = "$project/AndroidManifest.xml"
$packageArgs = @()
if ($Fuyun) {
    # Independent application ID, label and signing key. Never replace the release APK.
    $packageArgs = @('--rename-manifest-package','com.shiyan.todo.fuyun')
    $manifest = "$tmp/AndroidManifest.xml"
    (Get-Content "$project/AndroidManifest.xml" -Raw -Encoding UTF8).Replace('android:label="拾焰"','android:label="拾焰浮云"') | Set-Content $manifest -Encoding UTF8
    $strings = "$res/values/widget_strings.xml"
    (Get-Content $strings -Raw -Encoding UTF8).Replace('拾焰 · 月红浮云','拾焰浮云 · 月红浮云') | Set-Content $strings -Encoding UTF8
}
Invoke-Checked "$BuildTools/aapt2.exe" @('compile','--dir',$res,'-o',"$tmp/resources.zip")
$assets = Join-Path $tmp 'assets'
Copy-Item -Recurse "$project/assets" $assets
Copy-Item "$project/../app/task-core.js","$project/../app/cloud-sync.js","$project/../app/managed-realtime.js","$project/../app/conflict-dialog.js","$project/../app/conflict-dialog.css" -Destination $assets
Invoke-Checked "$BuildTools/aapt2.exe" (@('link','--custom-package','com.shiyan.todo','--java',"$tmp/generated",'-A',$assets,'--manifest',$manifest,'-I',$PlatformJar,'-o',"$tmp/base.apk") + $packageArgs + @("$tmp/resources.zip"))
Invoke-Checked 'javac' @('-encoding','UTF-8','--release','8','-classpath',$PlatformJar,'-d',$classes,"$project/src/com/shiyan/todo/TodayActivity.java","$project/src/com/shiyan/todo/PracticeBridge.java","$project/src/com/shiyan/todo/CodeforcesLink.java","$project/src/com/shiyan/todo/AccountProfiles.java","$project/src/com/shiyan/todo/TodayWidget.java","$project/src/com/shiyan/todo/CloudTasks.java","$tmp/generated/com/shiyan/todo/R.java","$project/src/com/shiyan/todo/DailySync.java","$project/src/com/shiyan/todo/Reminder.java")
Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::CreateFromDirectory($classes,"$tmp/code.jar")
Invoke-Checked "$BuildTools/d8.bat" @('--lib',$PlatformJar,'--min-api','26','--output',$dex,"$tmp/code.jar")
$archive = [IO.Compression.ZipFile]::Open("$tmp/base.apk",[IO.Compression.ZipArchiveMode]::Update)
try { [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive,"$dex/classes.dex",'classes.dex') | Out-Null }
finally { $archive.Dispose() }
Invoke-Checked "$BuildTools/zipalign.exe" @('-f','4',"$tmp/base.apk","$tmp/aligned.apk")
$keyDir = if ($Fuyun) { Join-Path $SigningRoot 'fuyun' } else { $SigningRoot }
New-Item -ItemType Directory -Force $keyDir | Out-Null
$key = Join-Path $keyDir 'android.p12'
$secretFile = Join-Path $keyDir 'pass.dpapi'
if (!(Test-Path $key) -and !(Test-Path $secretFile)) {
    $secret = [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')
    ConvertTo-SecureString $secret -AsPlainText -Force | ConvertFrom-SecureString | Set-Content $secretFile
}
$cred = [pscredential]::new('local',(Get-Content $secretFile | ConvertTo-SecureString))
$env:SHIYAN_SIGN_PASS = $cred.GetNetworkCredential().Password
try {
    if (!(Test-Path $key)) {
        Invoke-Checked 'keytool' @('-genkeypair','-keystore',$key,'-storetype','PKCS12','-storepass:env','SHIYAN_SIGN_PASS','-keypass:env','SHIYAN_SIGN_PASS','-alias','shiyan','-dname','CN=Shiyan Android','-keyalg','RSA','-keysize','3072','-validity','10000')
    }
    $apk = Join-Path $out $(if ($Fuyun) { 'Shiyan-Fuyun.apk' } else { 'shiyan_zyxing.apk' })
    Invoke-Checked "$BuildTools/apksigner.bat" @('sign','--ks',$key,'--ks-pass','env:SHIYAN_SIGN_PASS','--out',$apk,"$tmp/aligned.apk")
    Invoke-Checked "$BuildTools/apksigner.bat" @('verify','--verbose',$apk)
    Write-Output $apk
} finally { Remove-Item Env:SHIYAN_SIGN_PASS }
