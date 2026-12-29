#!/bin/sh
# Runs in the container of ./Dockerfile.
set -eu
export HOME=/build/home ZIG_GLOBAL_CACHE_DIR=/build/zig-cache ZIG_LOCAL_CACHE_DIR=/build/zig-cache SOURCE_DATE_EPOCH=1766275200
mkdir -p "$HOME" /build/bin
for os in $ONLY; do
  case $os in linux) target=x86_64-linux-gnu.2.28 system=Linux exe= ;; windows) target=x86_64-windows-gnu system=Windows exe=.exe ;; esac
  b=/build/$os; mkdir -p "$b/lib"
  for tool in cc c++; do printf '#!/bin/sh\nexec /zig/zig %s -target %s "$@"\n' "$tool" "$target" > "$b/$tool"; done
  for tool in ar ranlib; do printf '#!/bin/sh\nexec /zig/zig %s "$@"\n' "$tool" > "$b/$tool"; done
  printf '#!/bin/sh\nexec /zig/zig rc "$@"\n' > "$b/rc"
  chmod +x "$b/cc" "$b/c++" "$b/ar" "$b/ranlib" "$b/rc"
  # Vulkan's loader belongs to the graphics driver: loader.cpp opens it at run time, so nothing is linked here.
  echo > "$b/none.c"; "$b/cc" -c -o "$b/none.o" "$b/none.c"; vulkan="$b/lib/libvulkan-none.a"; rm -f "$vulkan"; "$b/ar" rc "$vulkan" "$b/none.o"
  if [ $os = windows ]; then echo '1 24 "/src/cmake/audiocpp_utf8.manifest"' > "$b/utf8.rc"; /zig/zig rc /fo "$b/utf8.res" -- "$b/utf8.rc"; fi
  mkdir -p "$b/include" && cp -r /usr/include/vulkan /usr/include/vk_video /usr/include/spirv "$b/include/"
  flags="-fno-sanitize=undefined -ffile-prefix-map=/src=audio.cpp -ffile-prefix-map=$b=. -ffunction-sections -fdata-sections -g0"
  cat > "$b/toolchain.cmake" <<T
set(CMAKE_SYSTEM_NAME $system)
set(CMAKE_SYSTEM_PROCESSOR x86_64)
set(CMAKE_C_COMPILER $b/cc)
set(CMAKE_CXX_COMPILER $b/c++)
set(CMAKE_AR $b/ar)
set(CMAKE_RANLIB $b/ranlib)
set(CMAKE_RC_COMPILER $b/rc)
set(CMAKE_FIND_ROOT_PATH_MODE_LIBRARY NEVER)
T
  build() { # <source> <folder> <program> <flags> …
    from=$1 to=$2 what=$3 more=$4; shift 4
    cmake -G Ninja -S "$from" -B "$b/$to" -DCMAKE_TOOLCHAIN_FILE="$b/toolchain.cmake" -DCMAKE_BUILD_TYPE=Release -DUTF8_RESOURCE="$b/utf8.res" \
      -DCMAKE_C_FLAGS="$flags$more" -DCMAKE_CXX_FLAGS="$flags$more" -DCMAKE_EXE_LINKER_FLAGS="-s -Wl,--gc-sections" \
      -DVulkan_INCLUDE_DIR="$b/include" -DVulkan_LIBRARY="$vulkan" -DVulkan_GLSLC_EXECUTABLE=/usr/bin/glslc "$@" > "$b/cmake.log" 2>&1 || { tail -40 "$b/cmake.log"; exit 1; }
    nice -n 10 ninja -C "$b/$to" -j "$JOBS" "$what" > "$b/ninja.log" 2>&1 || { grep -E 'error|undefined|FAILED' "$b/ninja.log" | head -60; exit 1; }
  }
  pack() { # <folder> <program> <licence> …
    p="$b/package"; rm -rf "$p"; mkdir -p "$p"; from=$1 what=$2; shift 2
    cp "$b/$from/$what$exe" "$p/"
    for l in "$@" /zig/lib/libcxx/LICENSE.TXT; do [ -f "$l" ] && printf '\n======== %s\n\n' "${l#/}" && cat "$l"; done > "$p/LICENSES.txt"
    tar --sort=name --owner=0 --group=0 --numeric-owner --mtime=@$SOURCE_DATE_EPOCH --format=ustar -C "$p" -cf - . | gzip -9n > "/out/$what-$os-x64.tgz"
    ls -l "$p"
  }
  for program in ${PROGRAMS:-natural writer}; do case $program in
    natural) build /pkm make pkm-natural "" -DAUDIOCPP=/src -DAUDIOCPP_VERSION=0.9.9 -DAUDIOCPP_DEPLOYMENT_BUILD=ON -DAUDIOCPP_MODEL_SET=custom -DAUDIOCPP_MODELS="${MODELS:-qwen3_tts;voxcpm2;qwen3_asr}" \
        -DENGINE_ENABLE_VULKAN=ON -DENGINE_ENABLE_CUDA=OFF -DENGINE_ENABLE_OPENMP=OFF -DGGML_OPENMP=OFF -DENGINE_ENABLE_NATIVE_CPU=OFF -DENGINE_ENABLE_LLAMAFILE=ON -DAUDIOCPP_BUILD_NATIVE_MODEL_MANAGER=OFF
      pack make pkm-natural /src/LICENSE /src/external/*/LICENSE* /src/external/*/COPYING* ;;
    writer) build /pkm/writer make-writer pkm-writer " -ffile-prefix-map=/llama=llama.cpp" -DLLAMA=/llama -DCMAKE_CXX_SCAN_FOR_MODULES=OFF -DBUILD_SHARED_LIBS=OFF -DGGML_VULKAN=ON -DGGML_NATIVE=OFF -DGGML_AVX2=ON -DGGML_FMA=ON -DGGML_F16C=ON -DGGML_OPENMP=OFF \
        -DLLAMA_BUILD_COMMON=OFF -DLLAMA_BUILD_TESTS=OFF -DLLAMA_BUILD_TOOLS=OFF -DLLAMA_BUILD_EXAMPLES=OFF -DLLAMA_BUILD_SERVER=OFF -DLLAMA_CURL=OFF
      pack make-writer pkm-writer /llama/LICENSE /llama/licenses/* /llama/vendor/nlohmann/LICENSE* ;;
  esac; done
done
