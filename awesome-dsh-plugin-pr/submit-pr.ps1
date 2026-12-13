# 提 awesome-dsh-plugin 列表 PR 的辅助脚本
# 前置：gh 已登录；目标仓库 dsh-deveco-connect 创建满 1 天（2026-12-14T14:38:16Z 之后）
$ErrorActionPreference = "Stop"

$upstream = "awesome-dsh-plugin/awesome-dsh-plugin"
$owner = "liudengxing"
$repo = "dsh-deveco-connect"
$branch = "add-liudengxing-dsh-deveco-connect"
$entryPath = "data/plugins/liudengxing__dsh-deveco-connect.yml"
$yamlFile = "F:\\VibeCoding Project\\dsh-deveco-connect\\awesome-dsh-plugin-pr\data\plugins\liudengxing__dsh-deveco-connect.yml"

if (-not (Test-Path $yamlFile)) {
  Write-Error "YAML 文件不存在：$yamlFile"
  exit 1
}
$content = Get-Content $yamlFile -Raw

# 1. 检查 gh 认证
gh auth status 2>&1 | Out-Null
if ($LASTEXITCODE -ne 0) {
  Write-Error "gh 未登录，请先执行：gh auth login"
  exit 1
}

# 2. 检查仓库创建时间（必须满 1 天，否则 awesome CI 会拦）
$createdStr = gh api repos/$owner/$repo --jq '.created_at'
$created = [DateTimeOffset]::Parse($createdStr).UtcDateTime
$age = ([DateTime]::UtcNow) - $created
Write-Host "仓库创建时间：$createdStr（已满 $([Math]::Floor($age.TotalHours)) 小时）"
if ($age.TotalDays -lt 1) {
  Write-Error "仓库创建不满 1 天，awesome CI 会查 created_at 并拦截。请等满 1 天（北京时间 12-14 22:38 之后）再运行本脚本。"
  exit 1
}

# 3. 确保有 fork（已存在则跳过）
$forkFull = gh api repos/$owner/$upstream --jq '.full_name' 2>$null
if ($forkFull -eq "$owner/$upstream") {
  Write-Host "fork 已存在：$forkFull"
} else {
  Write-Host "创建 fork：$upstream"
  gh repo fork $upstream 2>&1 | Out-Null
  # 等待 fork 就绪
  Start-Sleep -Seconds 5
}

# 4. 在 fork 上基于 main 建一个提交分支
$headSha = gh api repos/$owner/$upstream/git/refs/heads/main --jq '.object.sha'
Write-Host "fork main head: $headSha"
gh api -X POST repos/$owner/$upstream/git/refs -f ref="refs/heads/$branch" -f sha=$headSha 2>&1 | Out-Null
Write-Host "已建分支：$branch"

# 5. 用 Contents API 在 fork 分支上创建条目文件（content 用 base64，避免换行问题）
$contentB64 = [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($content))
gh api -X PUT "repos/$owner/$upstream/contents/$entryPath" `
  -f content=$contentB64 `
  -f message="Add $owner/$repo (model)" `
  -f branch=$branch 2>&1 | Out-Null
Write-Host "已提交条目文件：$entryPath"

# 6. 开 PR
Write-Host "开 PR..."
gh pr create --repo $upstream --base main --head "$owner:$branch" `
  --title "Add $owner/$repo (model)" `
  --body "Adds the dsh-deveco-connect plugin to the list. It connects the DevEco Code models signed in on this machine to DSH through a self-healing local proxy."

Write-Host "完成。PR 已创建，等 CI 通过（Build 作业约 20-40 分钟，属正常排队）。"
Write-Host "合并节奏：维护者多在北京时间凌晨 0-7 点成批合并，关注 PR 是否 merged。"
