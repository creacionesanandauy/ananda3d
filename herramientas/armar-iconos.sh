#!/bin/sh
# Arma vendor/lucide-0.460.0-iconos.min.js con SOLO los íconos que usa la app.
# Correrlo si se agrega un ícono nuevo (data-lucide="...") en index.html, taller.js o lookup.js.
set -e
T=$(mktemp -d)
curl -sSL https://registry.npmjs.org/lucide/-/lucide-0.460.0.tgz | tar xz -C "$T"
python3 - "$T" <<'PY'
import re, sys
T = sys.argv[1]
src = ''.join(open(f, encoding='utf-8').read() for f in ['index.html', 'taller.js', 'lookup.js'])
ia = open(T + '/package/dist/esm/iconsAndAliases.js', encoding='utf-8').read()
ex = set(re.findall(r'\bas (\w+)\b', ia))
pas = lambda k: ''.join(w[:1].upper() + w[1:] for w in k.split('-'))
c = set(re.findall(r'data-lucide="([a-z0-9-]+)"', src)) | set(re.findall(r'["\'`]([a-z][a-z0-9-]+)["\'`]', src))
u = sorted({pas(x) for x in c if pas(x) in ex})
open(T + '/iconos.mjs', 'w').write(
  "import { createIcons } from './package/dist/esm/lucide.js';\n"
  "import { " + ", ".join(u) + " } from './package/dist/esm/iconsAndAliases.js';\n"
  "const icons = { " + ", ".join(u) + " };\n"
  "window.lucide = { icons, createIcons: (o) => createIcons(Object.assign({ icons }, o || {})) };\n")
print(len(u), 'íconos')
PY
npx -y esbuild@0.24.0 "$T/iconos.mjs" --bundle --minify --format=iife --outfile=vendor/lucide-0.460.0-iconos.min.js
echo "Listo. Subí el ?v= del ícono en index.html y sw.js."
