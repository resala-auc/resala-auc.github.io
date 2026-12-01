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

Write-Host ""
Write-Host "Done. Next:"
Write-Host "  1. Open a NEW Claude Code session:  claude"
Write-Host "  2. Type /  and check that prospect-list and fact-sheet appear."
Write-Host "  3. Follow 'Using it' in plugins/sponsorship/README.md."
