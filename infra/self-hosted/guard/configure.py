"""Render a candidate from the live Caddyfile, retaining other sites and upload routes."""
import sys
from pathlib import Path

root = Path(__file__).parent
config = Path(sys.argv[1]).read_text()
if config.count("@passwordLogin {\n") != 1 or config.count("@cardUpload {\n") != 1:
    raise SystemExit("Check active Caddy routing before replacing the login pool")
start = config.index("\t@passwordLogin {")
end = config.index("\t@cardUpload {", start)
config = config[:start] + (root / "filters.caddy").read_text() + config[end:]
target = "\thandle /ar.photo/assets/* {"
if config.count(target) != 1:
    raise SystemExit("Check public site path")
config = config.replace(target, (root / "public.caddy").read_text() + target)
if "--turnstile" in sys.argv:
    config = config.replace("script-src 'self' ", "frame-src 'self' https://challenges.cloudflare.com; script-src 'self' https://challenges.cloudflare.com ", 1)
print(config, end="")
