<#
  汐账 (XiZhang) Android 构建脚本 —— Windows PowerShell 5.1 / PowerShell 7 均可

  依赖（都不随仓库提供，需本机安装）：
    1. JDK 17（javac / jar / keytool）              → -Jdk 或环境变量 JAVA_HOME
    2. Android SDK build-tools（aapt2 / d8 / zipalign / apksigner）  → -BuildTools 或环境变量 ANDROID_BUILD_TOOLS
    3. Android platform android-35 的 android.jar    → -AndroidJar 或环境变量 ANDROID_JAR
    4. Python 3（用于把 classes.dex 与 libs/arm64-v8a/*.so 追加进 APK） → -Python（默认 PATH 里的 python）

  用法示例：
    .\build.ps1 -Ver 2.2.8
    .\build.ps1 -Ver 2.2.8 -Jdk "C:\Program Files\Java\jdk-17" `
        -BuildTools "C:\Android\sdk\build-tools\35.0.0" `
        -AndroidJar "C:\Android\sdk\platforms\android-35\android.jar" `
        -Python "C:\Python312\python.exe"

  签名密钥：
    - 默认读取仓库根目录的 keystore\xizhang.jks（.gitignore 已忽略，不在仓库里）。
    - 如果该文件不存在，会用 keytool 自动生成一把新的自用密钥（口令取 -KsPass，默认 changeme，请自己改）。
    - 用现成密钥时传：-Keystore 路径 -KsPass 口令 -KeyPass 口令 -KeyAlias 别名。
    - 正式发布 APK 是用作者自己的密钥签名的；你自构建的 APK 若密钥不同，不能覆盖安装，需先卸载旧版。

  产物：android\build\XiZhang-v<Ver>.apk
#>
param(
    [string]$Ver = '2.2.8',
    [string]$Jdk = $env:JAVA_HOME,
    [string]$BuildTools = $env:ANDROID_BUILD_TOOLS,
    [string]$AndroidJar = $env:ANDROID_JAR,
    [string]$Python = 'python',
    [string]$Keystore = (Join-Path $PSScriptRoot '..\keystore\xizhang.jks'),
    [string]$KsPass = 'changeme',
    [string]$KeyPass = 'changeme',
    [string]$KeyAlias = 'xizhang'
)

# 注意：不设 $ErrorActionPreference='Stop'——javac 等原生命令会把警告写到 stderr，
# 在 Windows PowerShell 5.1 下会被当成终止错误；这里统一靠 $LASTEXITCODE 判断。
$root = $PSScriptRoot
$repo = Split-Path $root -Parent
$web = Join-Path $repo 'web'

if (-not $Jdk) { throw '缺少 JDK：请设置 -Jdk 或环境变量 JAVA_HOME（需要 JDK 17）' }
if (-not $BuildTools) { throw '缺少 build-tools：请设置 -BuildTools 或环境变量 ANDROID_BUILD_TOOLS（如 ...\build-tools\35.0.0）' }
if (-not $AndroidJar) { throw '缺少 android.jar：请设置 -AndroidJar 或环境变量 ANDROID_JAR（如 ...\platforms\android-35\android.jar）' }

$bt = $BuildTools
$env:JAVA_HOME = $Jdk
$env:PATH = "$Jdk\bin;$bt;$env:PATH"

function Step([string]$name) { Write-Host "==> $name" }

# 0) 把网页端源码同步进 assets\web（vendor 是历史遗留、网页端已不引用，跳过）
Step 'sync web -> android\assets\web'
$assetsWeb = Join-Path $root 'assets\web'
if (Test-Path $assetsWeb) { Remove-Item -Recurse -Force $assetsWeb }
New-Item -ItemType Directory -Force $assetsWeb | Out-Null
Copy-Item (Join-Path $web '*') $assetsWeb -Recurse -Exclude 'vendor'

# 1) 清理中间目录
Step 'prepare build dir'
$build = Join-Path $root 'build'
foreach ($d in 'gen', 'classes', 'dex') {
    $p = Join-Path $build $d
    if (Test-Path $p) { Remove-Item -Recurse -Force $p }
    New-Item -ItemType Directory -Force $p | Out-Null
}
Set-Location $root

# 2) 资源编译 + 链接
Step 'aapt2 compile'
& "$bt\aapt2.exe" compile --dir res -o "build\res.zip"; if ($LASTEXITCODE -ne 0) { exit 1 }
Step 'aapt2 link'
& "$bt\aapt2.exe" link -o "build\base.apk" -I $AndroidJar --manifest AndroidManifest.xml -A assets --java "build\gen" --auto-add-overlay "build\res.zip"; if ($LASTEXITCODE -ne 0) { exit 1 }

# 3) javac 编译（含 aapt2 生成的 R.java）
Step 'javac'
$sources = @()
$sources += (Get-ChildItem 'src' -Recurse -Filter *.java | ForEach-Object { $_.FullName })
$sources += (Get-ChildItem 'build\gen' -Recurse -Filter *.java | ForEach-Object { $_.FullName })
$cp = "$AndroidJar;$bt\core-lambda-stubs.jar;$root\libs\tesseract4android-classes.jar"
& "$Jdk\bin\javac.exe" -source 8 -target 8 -encoding UTF-8 -classpath $cp -d "build\classes" @sources 2>&1 | Select-String -Pattern 'error' | Select-Object -First 15
if ($LASTEXITCODE -ne 0) { exit 1 }
& "$Jdk\bin\jar.exe" cf "build\classes.jar" -C "build\classes" .; if ($LASTEXITCODE -ne 0) { exit 1 }

# 4) d8 → dex；再把 classes.dex 与 native 库追加进 APK（aapt2 不打包 dex / jniLibs，故手工追加）
Step 'd8'
& "$bt\d8.bat" --min-api 24 --lib $AndroidJar --output "build\dex" "build\classes.jar" "$root\libs\tesseract4android-classes.jar"; if ($LASTEXITCODE -ne 0) { exit 1 }
Step 'append classes.dex + native libs'
& $Python "tools\append_dex.py" "build\base.apk" "build\dex\classes.dex"; if ($LASTEXITCODE -ne 0) { exit 1 }
& $Python "tools\append_libs.py" "build\base.apk" "libs\arm64-v8a"; if ($LASTEXITCODE -ne 0) { exit 1 }

# 5) 对齐 + 签名
Step 'zipalign'
& "$bt\zipalign.exe" -f -p 4 "build\base.apk" "build\aligned.apk"; if ($LASTEXITCODE -ne 0) { exit 1 }

if (-not (Test-Path $Keystore)) {
    Step "keystore not found, generating new one: $Keystore"
    New-Item -ItemType Directory -Force (Split-Path $Keystore -Parent) | Out-Null
    & "$Jdk\bin\keytool.exe" -genkeypair -v -keystore $Keystore -alias $KeyAlias -keyalg RSA -keysize 2048 -validity 10000 `
        -storepass $KsPass -keypass $KeyPass -dname "CN=XiZhang, OU=XiZhang, O=XiZhang, L=Unknown, ST=Unknown, C=CN" 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "keytool 生成密钥失败：$Keystore" }
}

Step 'apksigner sign'
& "$bt\apksigner.bat" sign --ks $Keystore --ks-pass "pass:$KsPass" --key-pass "pass:$KeyPass" `
    --v1-signing-enabled true --v2-signing-enabled true --v3-signing-enabled true `
    --out "build\XiZhang-v$Ver.apk" "build\aligned.apk"; if ($LASTEXITCODE -ne 0) { exit 1 }
& "$bt\apksigner.bat" verify "build\XiZhang-v$Ver.apk"; if ($LASTEXITCODE -ne 0) { exit 1 }

$f = Get-Item "build\XiZhang-v$Ver.apk"
"signed build\XiZhang-v$Ver.apk size=$($f.Length) sha256=$((Get-FileHash $f.FullName -Algorithm SHA256).Hash)"
