#!/usr/bin/env bash
set -euo pipefail

output=build/native-tests
source=src/app/irsdk/native
mkdir -p "$output"
flags=(-std=c++17 -Wall -Wextra -Werror -g -fsanitize=address,undefined -fno-omit-frame-pointer)
export UBSAN_OPTIONS=halt_on_error=1
if [[ "$(uname -s)" == Darwin ]]; then export ASAN_OPTIONS=detect_leaks=0; fi

"${CXX:-clang++}" "${flags[@]}" "$source/tests/irsdk_capture_test.cpp" -o "$output/irsdk_capture_test"
"$output/irsdk_capture_test"
"${CXX:-clang++}" "${flags[@]}" "$source/tests/irsdk_tape_header_test.cpp" "$source/replay/irsdk_tape_utils.cpp" "$source/replay/irsdk_tape.cpp" -o "$output/irsdk_tape_header_test"
"$output/irsdk_tape_header_test" "$output/header-test.irdt"
