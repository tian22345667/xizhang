# 提交前敏感信息扫描：阻止把不该公开的东西推上 GitHub
# 用法：powershell -NoProfile -ExecutionPolicy Bypass -File scripts\check-secrets.ps1
# 启用自动检查（克隆仓库后执行一次）：git config core.hooksPath .githooks
# 紧急跳过一次提交：git commit --no-verify
$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$patterns = @(
    @{ name = 'GitHub token';            re = 'gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}' },
    @{ name = 'API key (sk-/AIza/AKIA)'; re = 'sk-[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{30,}|AKIA[0-9A-Z]{16}' },
    @{ name = 'private key block';       re = '-----BEGIN (RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----' },
    @{ name = 'keystore password';       re = 'xizhang123' },
    @{ name = 'secret-ish assignment';   re = '(?i)(api[_-]?key|secret[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret|password)\s*[:=]\s*["'']?[A-Za-z0-9_\-+/=]{12,}' }
)

$binaryExt = @('.apk','.png','.jpg','.jpeg','.webp','.gif','.ico','.jar','.so','.traineddata','.zip','.exe','.dll','.dex','.bin','.woff','.woff2','.ttf','.otf','.pdf')

$hits = New-Object System.Collections.Generic.List[string]

$files = @()
$gitOk = $false
try { git rev-parse --is-inside-work-tree *> $null; $gitOk = ($LASTEXITCODE -eq 0) } catch { $gitOk = $false }
if ($gitOk) {
    $files = @(git ls-files) + @(git ls-files --others --exclude-standard)
} else {
    $files = @(Get-ChildItem -Recurse -File | ForEach-Object { $_.FullName.Substring($root.Length + 1).Replace('\', '/') })
}

foreach ($f in ($files | Sort-Object -Unique)) {
    if ($f -eq 'scripts/check-secrets.ps1') { continue }
    $leaf = Split-Path $f -Leaf
    if ($f -match '(^|/)(keystore|_tmp|node_modules)/' -or $leaf -match '^(HANDOFF\.md|local\.properties)$' -or $leaf -match '\.(jks|keystore|p12|pfx|pem|key|log)$' -or $leaf -match '^\.env') {
        $hits.Add("sensitive file: $f"); continue
    }
    if (-not (Test-Path -LiteralPath $f -PathType Leaf)) { continue }
    $ext = [IO.Path]::GetExtension($f).ToLower()
    if ($binaryExt -contains $ext) { continue }
    $content = Get-Content -LiteralPath $f -Raw -Encoding UTF8 -ErrorAction SilentlyContinue
    if ($null -eq $content) { continue }
    foreach ($p in $patterns) {
        if ($content -match $p.re) { $hits.Add("$($p.name): $f") }
    }
}
if ($hits.Count -gt 0) {
    Write-Host '!! 发现可疑内容，不要提交：' -ForegroundColor Red
    $hits | ForEach-Object { Write-Host "  - $_" -ForegroundColor Red }
    Write-Host '确认是误报可临时用 git commit --no-verify 跳过；若是真密钥请立刻吊销并清理。'
    exit 1
}
Write-Host "check-secrets: OK（扫描 $($files.Count) 个文件，未发现敏感信息）" -ForegroundColor Green
exit 0
