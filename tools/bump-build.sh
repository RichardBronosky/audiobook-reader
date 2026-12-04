#!/usr/bin/env bash
# Stamp a new build id into the web app so browsers never mix new HTML with old cached JS/CSS:
# the asset URLs in docs/index.html get ?v=<build>, the footer shows it, and the service
# worker cache name changes. Run before committing changes to docs/.
set -euo pipefail
cd "$(dirname "$0")/../docs"
build="${1:-$(date +%Y%m%d.%H%M%S)}"
sed -i -E "s/(style\.css|chapters\.js|pages\.js|backup\.js|app\.js)(\?v=[^\"]*)?\"/\1?v=${build}\"/g; s/\(build [^)]*\)/(build ${build})/" index.html
sed -i -E "s/const CACHE = 'abr-[^']*';/const CACHE = 'abr-${build}';/" sw.js
echo "build ${build}"
grep -nE "\?v=|\(build " index.html; grep -n "const CACHE" sw.js
