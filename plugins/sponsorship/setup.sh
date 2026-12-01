#!/usr/bin/env bash
# Installs the Resala AUC sponsorship plugin into Claude Code (macOS / Linux).
# Run:  bash setup.sh     (or paste the one-line command from the README)
set -euo pipefail

# RESALA_MARKETPLACE lets maintainers test from a local checkout.
MARKETPLACE_SOURCE="${RESALA_MARKETPLACE:-resala-auc/resala-auc.github.io}"
PLUGIN="sponsorship@resala-auc"

if ! command -v claude >/dev/null 2>&1; then
  echo "Claude Code is not installed."
  echo "Install it first:  curl -fsSL https://claude.ai/install.sh | bash"
  echo "Then open a new terminal, run 'claude' once to sign in, and run this script again."
  exit 1
fi

echo "Adding the Resala AUC plugin marketplace..."
# Re-running is safe: if the marketplace is already added, refresh it instead.
claude plugin marketplace add "$MARKETPLACE_SOURCE" 2>/dev/null \
  || claude plugin marketplace update resala-auc

echo "Installing the sponsorship plugin..."
claude plugin install "$PLUGIN" 2>/dev/null || claude plugin update "$PLUGIN"

echo
echo "Done. Next:"
echo "  1. Open a NEW Claude Code session:  claude"
echo "  2. Type /  and check that prospect-list and fact-sheet appear."
echo "  3. Follow 'Using it' in plugins/sponsorship/README.md."
