#!/bin/sh
# Prints the absolute path of the framework docs that match the installed version of the package.
# Inside the package (or a symlink into it) the docs are three folders up. A skill folder that was copied elsewhere
# (a project's .claude/skills) finds them in node_modules/@earkeep/framework/docs, looking upwards from the skill itself (so
# a copy belongs to its own project) and then from the folder the command runs in.
here="$(cd -P "$(dirname "$0")" && pwd -P)"
package="$here/../../.."
if [ -f "$package/docs/spec.html" ] && grep -q '"name": "@earkeep/framework"' "$package/package.json" 2>/dev/null; then
  cd -P "$package/docs" && pwd -P
  exit 0
fi
for start in "$here" "$PWD"; do
  dir="$start"
  while [ -n "$dir" ]; do
    if [ -f "$dir/node_modules/@earkeep/framework/docs/spec.html" ]; then
      cd -P "$dir/node_modules/@earkeep/framework/docs" && pwd -P
      exit 0
    fi
    [ "$dir" = "/" ] && break
    dir="$(dirname "$dir")"
  done
done
echo "docs_path.sh: the framework docs are not here and node_modules/@earkeep/framework/docs was not found above $PWD" >&2
exit 1
