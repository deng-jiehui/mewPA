# mewPA本机调试包。只向官方 Google Maven / Maven Central 请求固定的构建工具。
# 测试签名在工作目录外生成，不能替代维护者保管的正式发行签名。
[CmdletBinding()]
param(
    [string]$Jdk = $env:JAVA_HOME,
    [string]$Cache = (Join-Path $env:TEMP 'mewpa-android-build'),
    [switch]$Offline
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Set-Location -LiteralPath $root
if (!(Test-Path "dist/index.html") -or !(Test-Path "dist/icons/icon-512.png")) {
    throw '需要先执行 npm run build，生成 dist/index.html 和应用图标。'
}
if (Get-ChildItem -LiteralPath dist -File -Recurse -Force | Where-Object {
    $_.Name -match '\.(?:db|sqlite|jks|p12|keystore|pem|key|map)$|^\.env'
}) { throw 'dist 中检测到不允许打包的私有文件或源映射。' }
if (-not $Jdk -or -not (Test-Path (Join-Path $Jdk 'bin/javac.exe'))) {
    throw '请用 -Jdk 指定 JDK 17 或更新版本的根目录。'
}
$javac = Join-Path $Jdk 'bin/javac.exe'
$java = Join-Path $Jdk 'bin/java.exe'
$version = & $javac -version 2>&1 | Out-String
if ($version -notmatch 'javac\s+(\d+)' -or [int]$Matches[1] -lt 17) {
    throw '本地打包需要 JDK 17 或更新版本，不修改系统 JAVA_HOME。'
}
$null = Get-Command node.exe -ErrorAction Stop
$null = [IO.Directory]::CreateDirectory($Cache)
$Cache = (Resolve-Path -LiteralPath $Cache).Path
if ($Cache -eq $root -or $Cache.StartsWith($root + '\', [StringComparison]::OrdinalIgnoreCase)) {
    throw '工具和测试签名缓存必须位于工程目录之外。'
}
$work = Join-Path $Cache ('build-' + [Guid]::NewGuid().ToString('N'))
foreach ($dir in @('classes', 'tests', 'sign')) {
    $null = [IO.Directory]::CreateDirectory((Join-Path $work $dir))
}
function Assert-BuildExit {
    if ($LASTEXITCODE -ne 0) { throw "构建命令失败，退出码 $LASTEXITCODE" }
}
function Get-MewPATool([string]$Name, [string]$Url, [string]$Hash) {
    $target = Join-Path $Cache ($Name + '.jar')
    if (-not (Test-Path -LiteralPath $target)) {
        if ($Offline) { throw "缺少离线工具 $Name" }
        & curl.exe --fail --location --silent --show-error --proto '=https' --proto-redir '=https' --retry 2 --max-time 480 --output $target $Url
        Assert-BuildExit
    }
    if ((Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash -ne $Hash) {
        throw "工具 $Name 与校验值不符，已停止；请核对缓存后重试。"
    }
}
$google = 'https://dl.google.com/dl/android/maven2/com/android/tools'
Get-MewPATool 'aapt2' "$google/build/aapt2/8.12.0-13700139/aapt2-8.12.0-13700139-windows.jar" 'B2246E39BE968C656CC64B98BE801FBC0D272983B56DA9A6EDD30071F8F4C0FA'
Get-MewPATool 'r8' "$google/r8/8.12.30/r8-8.12.30.jar" 'F353C4BFBBA881DCEA7859EB8551B98B48AEEF353CBBF572FCC4D7F1677CBE98'
Get-MewPATool 'apksig' "$google/build/apksig/8.12.0/apksig-8.12.0.jar" 'C070ED1394629D74641AA0906F60B2FFA1EE77E6366A1F93437F59717B1AEB89'
Get-MewPATool 'platform' 'https://repo.maven.apache.org/maven2/org/robolectric/android-all/15-robolectric-12650502/android-all-15-robolectric-12650502.jar' '6C0670454F6FCEE9F1B17AA393E81D71BF26E7E6AE7C5777ED3924B062191D5B'

# Android 编译类库只在编译阶段使用，不放入 APK。
Push-Location -LiteralPath $work
try {
    & "$Jdk/bin/jar.exe" xf "$Cache/aapt2.jar" aapt2.exe
    Assert-BuildExit
} finally { Pop-Location }
$source = 'android/app/src/main/java/cn/mewpa/mobile'
& $javac --release 8 -encoding UTF-8 -d "$work/tests" "$source/WebUpdate.java" 'android/app/src/test/java/cn/mewpa/mobile/WebUpdateTest.java' "$source/PaymentParser.java" "$source/WebPolicy.java" "$source/ListenerHealth.java" 'android/app/src/test/java/cn/mewpa/mobile/ListenerHealthTest.java' 'android/app/src/test/java/cn/mewpa/mobile/PaymentParserTest.java' 'android/app/src/test/java/cn/mewpa/mobile/WebPolicyTest.java'
Assert-BuildExit
& $java '-Dfile.encoding=UTF-8' -cp "$work/tests" cn.mewpa.mobile.PaymentParserTest
Assert-BuildExit
& $java '-Dfile.encoding=UTF-8' -cp "$work/tests" cn.mewpa.mobile.WebPolicyTest
Assert-BuildExit
& $java '-Dfile.encoding=UTF-8' -cp "$work/tests" cn.mewpa.mobile.ListenerHealthTest
Assert-BuildExit
& $java '-Dfile.encoding=UTF-8' -cp "$work/tests" cn.mewpa.mobile.WebUpdateTest
Assert-BuildExit
$files = Get-ChildItem -LiteralPath $source -File -Filter '*.java' | ForEach-Object FullName
& $javac --release 8 -encoding UTF-8 -cp "$Cache/platform.jar" -d "$work/classes" @files
Assert-BuildExit
& "$Jdk/bin/jar.exe" cf "$work/classes.jar" -C "$work/classes" .
Assert-BuildExit
& $java -Xmx640m -cp "$Cache/r8.jar" com.android.tools.r8.D8 --release --min-api 27 --lib $Jdk --lib "$Cache/platform.jar" --output "$work/dex.zip" "$work/classes.jar"
Assert-BuildExit

$manifest = [IO.File]::ReadAllText((Join-Path $root 'android/app/src/main/AndroidManifest.xml'))
$manifest = $manifest.Replace('<manifest xmlns:android=', '<manifest package="cn.mewpa.mobile" xmlns:android=')
[IO.File]::WriteAllText("$work/AndroidManifest.xml", $manifest, [Text.UTF8Encoding]::new($false))
Copy-Item -LiteralPath 'android/app/src/main/res' -Destination "$work/res" -Recurse
$null = [IO.Directory]::CreateDirectory("$work/res/mipmap-xxxhdpi")
Copy-Item -LiteralPath 'dist/icons/icon-512.png' -Destination "$work/res/mipmap-xxxhdpi/ic_launcher.png"
& "$work/aapt2.exe" compile --dir "$work/res" -o "$work/resources.zip"
Assert-BuildExit
& "$work/aapt2.exe" link -o "$work/basic.apk" --manifest "$work/AndroidManifest.xml" -I "$Cache/platform.jar" -A dist --min-sdk-version 27 --target-sdk-version 35 --version-code 13 --version-name 1.9.0 "$work/resources.zip"
Assert-BuildExit
& node.exe android/tools/merge-apk.mjs "$work/basic.apk" "$work/dex.zip" "$work/unsigned.apk"
Assert-BuildExit
& $javac -encoding UTF-8 -cp "$Cache/apksig.jar" -d "$work/sign" android/tools/SignDebug.java
Assert-BuildExit
$null = [IO.Directory]::CreateDirectory((Join-Path $root 'android/release'))
$apk = Join-Path $root 'android/release/mewPA-1.9.0-debug.apk'
$oldPassword = $env:MEWPA_TEST_PASSWORD
$oldAapt = $env:AAPT2
try {
    if (-not (Test-Path "$Cache/test.pass")) {
        [IO.File]::WriteAllText("$Cache/test.pass", [Guid]::NewGuid().ToString('N'))
    }
    $env:MEWPA_TEST_PASSWORD = [IO.File]::ReadAllText("$Cache/test.pass")
    if (-not (Test-Path "$Cache/temporary-debug.p12")) {
        & "$Jdk/bin/keytool.exe" -genkeypair -alias mewpa -keyalg RSA -keysize 2048 -dname 'CN=MewPA testing' -validity 3650 -storetype PKCS12 -storepass:env MEWPA_TEST_PASSWORD -keypass:env MEWPA_TEST_PASSWORD -keystore "$Cache/temporary-debug.p12"
        Assert-BuildExit
    }
    & $java -cp "$work/sign;$Cache/apksig.jar" SignDebug "$Cache/temporary-debug.p12" "$work/unsigned.apk" $apk
    Assert-BuildExit
    $env:AAPT2 = Join-Path $work 'aapt2.exe'
    & node.exe --test android/tools/verify-apk.mjs
    Assert-BuildExit
    Get-FileHash -LiteralPath $apk -Algorithm SHA256
} finally {
    $env:MEWPA_TEST_PASSWORD = $oldPassword
    $env:AAPT2 = $oldAapt
}
