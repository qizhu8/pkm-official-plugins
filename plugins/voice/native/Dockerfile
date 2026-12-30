# Builds pkm-natural and pkm-writer for Linux (glibc 2.28 or newer) and Windows from fixed sources: `sh build.sh`. Nothing here is taken from
# a prebuilt audio.cpp. Every input is fixed by digest, date or checksum, so the same files come out again.
FROM ubuntu:26.04@sha256:a8417def3fc37c2d8cf513fe69ef871d415a45a27847779fae461c5047710edd
RUN apt-get update -qq && apt-get install -qqy --no-install-recommends ca-certificates \
 && apt-get update -qq --snapshot 20261215T000000Z \
 && apt-get install -qqy --no-install-recommends --snapshot 20261215T000000Z cmake ninja-build g++ glslc spirv-headers libvulkan-dev curl xz-utils git
ADD --checksum=sha256:3581863e3cbcfd0fce0efc682ce7e9e93da96668a977791d356a26d2a7e9b17a https://ziglang.org/download/0.17.1/zig-x86_64-linux-0.17.1.tar.xz /zig.tar.xz
RUN mkdir /zig && tar xf /zig.tar.xz -C /zig --strip-components 1 && rm /zig.tar.xz
RUN git clone -q --depth 1 --branch v0.9.9 https://github.com/0xShug0/audio.cpp /src \
 && test "$(git -C /src rev-parse HEAD)" = 488cdc6f4b2e16ce01f000c5d93e717e70c0ff76
RUN git clone -q --depth 1 --branch b13793 https://github.com/ggml-org/llama.cpp /llama \
 && test "$(git -C /llama rev-parse HEAD)" = e7cf044795a45a80a7882f2399a462ab7135e521
COPY . /pkm
CMD ["sh", "/pkm/inside.sh"]
