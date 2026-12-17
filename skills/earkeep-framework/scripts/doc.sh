#!/bin/sh
# Reads one piece of the framework docs as plain text.
#   doc.sh TPL-3            one rule, with the page it lives on
#   doc.sh templates.html   the page's outline: its section ids and titles
#   doc.sh templates.html#lists   one section, up to the next heading
docs="$("$(dirname "$0")/docs_path.sh")" || exit 1
strip() { sed -e 's/<a class="id"[^>]*>[^<]*<\/a>//' -e 's/<[^>]*>//g' -e 's/&lt;/</g' -e 's/&gt;/>/g' -e 's/&quot;/"/g' -e 's/&amp;/\&/g' | grep -v '^[[:space:]]*$'; }
case "$1" in
  *#*)
    awk -v id="${1#*#}" '
      index($0, "id=\"" id "\"") && !on { on = 1; print; next }
      on && /<h[23][ >]/ { exit }
      on { print }' "$docs/${1%%#*}" | strip ;;
  *.html)
    grep -E '<h[23][ >]' "$docs/$1" | sed -E 's/^<h([23])[^>]*id="([^"]*)"[^>]*>(.*)$/\1 \2 \3/; s/^<h([23])>(.*)$/\1 - \2/' | strip ;;
  [A-Z]*-[0-9]*)
    grep "<code>$1</code>" "$docs/spec.html" | sed -E 's/<a href="([^"#]*)#[^"]*">/\1 /; s/<\/a><\/td><td>/ /' | strip ;;
  *) echo "usage: doc.sh RULE-ID | page.html | page.html#section" >&2; exit 2 ;;
esac
