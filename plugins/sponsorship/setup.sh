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

# The connection links this laptop to the sponsorship portal. It is typed here,
# hidden, and stored in the OS credential store; it never goes into a Claude chat.
# Read from the terminal (not stdin) so this also works under "curl ... | bash".
TOKEN=""
if [ -r /dev/tty ]; then
  echo
  echo "Paste your sponsorship connection (portal -> Connect Claude -> Make a connection)."
  echo "It stays hidden as you paste. Press Enter to skip and do it later."
  IFS= read -rs TOKEN < /dev/tty || true
  echo
fi
if [ -n "$TOKEN" ]; then
  if [[ ! "$TOKEN" =~ ^rsp_[A-Za-z0-9_-]{43}$ ]]; then
    echo "That doesn't look like a connection (it starts with rsp_). Skipped; run this script again or use /plugin configure sponsorship@resala-auc."
  else
    printf '{"connection_token":"%s"}' "$TOKEN" | claude plugin configure "$PLUGIN" --values-stdin
  fi
fi
unset TOKEN

echo
echo "Done. Next:"
echo "  1. Open a NEW Claude Code session:  claude"
echo "  2. Type /sponsorship-setup to check the connection."
echo "     (Skipped the connection? Type /plugin configure sponsorship@resala-auc first.)"
echo "  3. Start with /event-brief. See plugins/sponsorship/README.md."
