#!/bin/sh
# Prints the absolute path of the framework docs that match the installed version of the package.
cd -P "$(dirname "$0")" && cd -P ../../../docs && pwd -P
