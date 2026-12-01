# Installs the Resala AUC sponsorship plugin into Claude Code (Windows PowerShell).
# Run:  powershell -ExecutionPolicy Bypass -File setup.ps1   (or paste the one-line command from the README)
$ErrorActionPreference = "Stop"

$MarketplaceSource = "resala-auc/resala-auc.github.io"
$Plugin = "sponsorship@resala-auc"

if (-not (Get-Command claude -ErrorAction SilentlyContinue)) {
  Write-Host "Claude Code is not installed."
  Write-Host "Install it first:  irm https://claude.ai/install.ps1 | iex"
  Write-Host "Then open a new PowerShell window, run 'claude' once to sign in, and run this script again."
  exit 1
}

Write-Host "Adding the Resala AUC plugin marketplace..."
# Re-running is safe: if the marketplace is already added, refresh it instead.
claude plugin marketplace add $MarketplaceSource 2>$null
if ($LASTEXITCODE -ne 0) { claude plugin marketplace update resala-auc }

Write-Host "Installing the sponsorship plugin..."
claude plugin install $Plugin 2>$null
if ($LASTEXITCODE -ne 0) { claude plugin update $Plugin }

# The connection links this laptop to the sponsorship portal. It is typed here,
# hidden, and stored in the OS credential store; it never goes into a Claude chat.
Write-Host ""
Write-Host "Paste your sponsorship connection (portal -> Connect Claude -> Make a connection)."
Write-Host "It stays hidden as you paste. Press Enter to skip and do it later."
$secure = Read-Host -AsSecureString
$token = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
if ($token) {
  if ($token -notmatch '^rsp_[A-Za-z0-9_-]{43}$') {
    Write-Host "That doesn't look like a connection (it starts with rsp_). Skipped; run this script again or use /plugin configure sponsorship@resala-auc."
  } else {
    ('{"connection_token":"' + $token + '"}') | claude plugin configure $Plugin --values-stdin
  }
}
Remove-Variable token, secure -ErrorAction SilentlyContinue

Write-Host ""
Write-Host "Done. Next:"
Write-Host "  1. Open a NEW Claude Code session:  claude"
Write-Host "  2. Type /sponsorship-setup to check the connection."
Write-Host "     (Skipped the connection? Type /plugin configure sponsorship@resala-auc first.)"
Write-Host "  3. Start with /event-brief. See plugins/sponsorship/README.md."
