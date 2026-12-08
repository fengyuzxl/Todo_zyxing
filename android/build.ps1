[CmdletBinding()]
param(
    [string]$PlatformJar = "$env:LOCALAPPDATA/ShiyanAndroidBuild/android-35/android.jar",
    [string]$BuildTools = "$env:LOCALAPPDATA/ShiyanAndroidBuild/android-15"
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
Invoke-Checked "$BuildTools/aapt2.exe" @('compile','--dir',"$project/res",'-o',"$tmp/resources.zip")
$assets = Join-Path $tmp 'assets'
Copy-Item -Recurse "$project/assets" $assets
Copy-Item "$project/../app/task-core.js","$project/../app/cloud-sync.js","$project/../app/managed-realtime.js","$project/../app/conflict-dialog.js","$project/../app/conflict-dialog.css" -Destination $assets
Invoke-Checked "$BuildTools/aapt2.exe" @('link','--custom-package','com.shiyan.todo','--java',"$tmp/generated",'-A',$assets,'--manifest',"$project/AndroidManifest.xml",'-I',$PlatformJar,'-o',"$tmp/base.apk","$tmp/resources.zip")
Invoke-Checked 'javac' @('-encoding','UTF-8','--release','8','-classpath',$PlatformJar,'-d',$classes,"$project/src/com/shiyan/todo/TodayActivity.java","$project/src/com/shiyan/todo/AccountProfiles.java","$project/src/com/shiyan/todo/TodayWidget.java","$tmp/generated/com/shiyan/todo/R.java","$project/src/com/shiyan/todo/DailySync.java","$project/src/com/shiyan/todo/Reminder.java")
Invoke-Checked 'jar' @('cf',"$tmp/code.jar",'-C',$classes,'.')
Invoke-Checked "$BuildTools/d8.bat" @('--lib',$PlatformJar,'--min-api','26','--output',$dex,"$tmp/code.jar")
Invoke-Checked 'jar' @('uf',"$tmp/base.apk",'-C',$dex,'classes.dex')
Invoke-Checked "$BuildTools/zipalign.exe" @('-f','4',"$tmp/base.apk","$tmp/aligned.apk")
$keyDir = Join-Path $env:LOCALAPPDATA 'ShiyanSigning'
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
    $apk = Join-Path $out 'shiyan_zyxing.apk'
    Invoke-Checked "$BuildTools/apksigner.bat" @('sign','--ks',$key,'--ks-pass','env:SHIYAN_SIGN_PASS','--out',$apk,"$tmp/aligned.apk")
    Invoke-Checked "$BuildTools/apksigner.bat" @('verify','--verbose',$apk)
    Write-Output $apk
} finally { Remove-Item Env:SHIYAN_SIGN_PASS }
