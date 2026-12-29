// The natural voices and the better ear of PKM's Voice plugin on the graphics card. No network, no files but the model and the voice it is
// given. Messages both ways: [u32 total][u32 json length][json][bytes], little endian, as src/engine/frames.ts.
//   in   devices | load {family, model, device, compiled?, task?} | say {n, text, language, options, voice?} | hush {n} | hear {n, context, options} + 16 kHz PCM16
//   out  devices {list} | ready {ms} | failed {message} | sound {n, seq, rate} + PCM16 | said {n, stopped, cut} | heard {n, text, language, ms} | error {n, message}
// Everything ends when stdin does.
#include "audiocpp.h"
#include "loader.h"
#include "engine/framework/io/json.h"

#include <ggml-backend.h>

#include <algorithm>
#include <cerrno>
#include <chrono>
#include <cmath>
#include <condition_variable>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <deque>
#include <mutex>
#include <set>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>
#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#else
#include <unistd.h>
#endif

namespace json = engine::io::json;
using Clock = std::chrono::steady_clock;

static FILE * wire;
static std::mutex wire_lock, lock;
static std::condition_variable wake;
struct Message { json::Value head; std::string bytes; };
static std::deque<Message> queue;
static std::set<std::string> hushed;

static std::string quote(const std::string & s) {
    std::string out = "\"";
    for (unsigned char c : s) {
        if (c == '"' || c == '\\') { out += '\\'; out += char(c); }
        else if (c < 0x20) { char b[8]; std::snprintf(b, sizeof b, "\\u%04x", c); out += b; }
        else out += char(c);
    }
    return out + "\"";
}
static void send(const std::string & head, const std::vector<int16_t> & pcm = {}) {
    const uint32_t bytes = uint32_t(pcm.size() * 2), n[2] = {uint32_t(4 + head.size() + bytes), uint32_t(head.size())};
    std::lock_guard<std::mutex> g(wire_lock);
    if (std::fwrite(n, 1, 8, wire) != 8 || std::fwrite(head.data(), 1, head.size(), wire) != head.size()
        || (bytes && std::fwrite(pcm.data(), 1, bytes, wire) != bytes) || std::fflush(wire)) std::_Exit(0);
}
static std::string text(const json::Value & m, const char * key) { const auto * v = m.find(key); return v && v->is_string() ? v->as_string() : ""; }
static double number(const json::Value & m, const char * key, double fallback) { const auto * v = m.find(key); return v && v->is_number() ? v->as_number() : fallback; }
static void check(audiocpp_status s) { if (s != AUDIOCPP_OK) { const char * e = audiocpp_last_error(); throw std::runtime_error(e && *e ? e : audiocpp_status_string(s)); } }

/// Not through `stdin`: while one thread waits in it, Windows' C library can hold up others that open a file.
static bool take(void * to, size_t n) {
    for (char * at = static_cast<char *>(to); n;) {
#ifdef _WIN32
        const int k = _read(0, at, unsigned(n));
#else
        const ssize_t k = ::read(0, at, n);
        if (k < 0 && errno == EINTR) continue;
#endif
        if (k <= 0) return false;
        at += k; n -= size_t(k);
    }
    return true;
}
static void read_all() {
    for (;;) {
        uint32_t n[2];
        if (!take(n, 8) || n[0] < 4 || n[0] > (8u << 20) || n[1] > n[0] - 4) break;
        std::string head(n[1], 0), rest(n[0] - 4 - n[1], 0);
        if (!take(head.data(), head.size()) || !take(rest.data(), rest.size())) break;
        try {
            json::Value m = json::parse(head);
            std::lock_guard<std::mutex> g(lock);
            if (text(m, "op") == "hush") hushed.insert(text(m, "n"));
            else queue.push_back({std::move(m), std::move(rest)});
        } catch (const std::exception & e) { std::fprintf(stderr, "a message was not understood: %s\n", e.what()); }
        wake.notify_one();
    }
    // The plugin is gone, or wants this to end: the driver gives the memory of the card back.
    std::_Exit(0);
}

static void devices() {
    std::string list;
    int index = 0;
    for (size_t i = 0; vulkan_there() && i < ggml_backend_dev_count(); i++) {
        ggml_backend_dev_t d = ggml_backend_dev_get(i);
        if (std::string(ggml_backend_reg_name(ggml_backend_dev_backend_reg(d))) != "Vulkan") continue;
        ggml_backend_dev_props p{};
        ggml_backend_dev_get_props(d, &p);
        list += (index ? "," : "") + std::string("{\"index\":") + std::to_string(index) + ",\"name\":" + quote(p.description ? p.description : "") + ",\"id\":" + quote(p.device_id ? p.device_id : "")
            + ",\"own\":" + (p.type == GGML_BACKEND_DEVICE_TYPE_GPU ? "true" : "false") + ",\"freeMb\":" + std::to_string(p.memory_free >> 20) + ",\"totalMb\":" + std::to_string(p.memory_total >> 20) + "}";
        index++;
    }
    send("{\"ev\":\"devices\",\"list\":[" + list + "]}");
}

struct Cut : std::exception {};
struct Saying { std::string n; int seq = 0; size_t most = 0, made = 0; bool cut = false, stopped = false; };
static bool is_hushed(const std::string & n) { std::lock_guard<std::mutex> g(lock); return hushed.count(n) > 0; }
static void on_event(const audiocpp_event * event, void * data) {
    auto & s = *static_cast<Saying *>(data);
    // Thrown through the model's own loop: nothing more is computed. The library turns it into an error of this call.
    if (is_hushed(s.n)) { s.stopped = true; throw Cut(); }
    const audiocpp_result * r = audiocpp_event_as_result(event);
    const float * x = nullptr; size_t frames = 0; int rate = 0, channels = 1;
    // Qwen3 gives the sound itself, VoxCPM2 gives it as a named part.
    if (audiocpp_result_audio(r, &x, &frames, &rate, &channels) != AUDIOCPP_OK || !frames) {
        frames = 0;
        if (!audiocpp_result_named_audio_count(r) || audiocpp_result_named_audio(r, 0, nullptr, &x, &frames, &rate, &channels) != AUDIOCPP_OK || !frames) return;
    }
    std::vector<int16_t> pcm(frames);
    for (size_t i = 0; i < frames; i++) pcm[i] = int16_t(std::lround(std::clamp(x[i * channels], -1.0f, 1.0f) * 32767));
    s.made += frames;
    send("{\"ev\":\"sound\",\"n\":" + quote(s.n) + ",\"seq\":" + std::to_string(s.seq++) + ",\"rate\":" + std::to_string(rate) + "}", pcm);
    if (s.most && s.made > s.most * size_t(rate) / 1000) { s.cut = true; throw Cut(); }
}

static audiocpp_registry * registry;
static audiocpp_model * model;
static audiocpp_session * session;

static void load(const json::Value & m) {
    const auto began = Clock::now();
    const std::string family = text(m, "family");
    if (!vulkan_there()) throw std::runtime_error("there is no Vulkan driver");
    if (const std::string kept = text(m, "compiled"); !kept.empty()) keep_compiled(kept);
    check(audiocpp_registry_create(nullptr, &registry));
    audiocpp_model_config config{}; config.family_hint = family.c_str();
    check(audiocpp_model_load(registry, text(m, "model").c_str(), &config, nullptr, &model));
    audiocpp_backend_config backend{}; backend.backend = "vulkan"; backend.device = int(number(m, "device", 0)); backend.threads = int(number(m, "threads", 4));
    audiocpp_options * options = audiocpp_options_create();
    if (const auto * o = m.find("session"); o && o->is_object()) for (const auto & [k, v] : o->as_object()) check(audiocpp_options_set(options, k.c_str(), v.as_string().c_str()));
    const bool listens = text(m, "task") == "asr";
    check(audiocpp_session_create(model, listens ? "asr" : "tts", listens ? "offline" : "streaming", &backend, options, &session));
    audiocpp_options_free(options);
    send("{\"ev\":\"ready\",\"ms\":" + std::to_string(std::chrono::duration_cast<std::chrono::milliseconds>(Clock::now() - began).count()) + "}");
}

/// A WAV file with one channel and 16 bits: the voice a designed speaker keeps from sentence to sentence.
static std::vector<float> wav(const std::string & file, int & rate) {
    FILE * f = std::fopen(file.c_str(), "rb");
    if (!f) throw std::runtime_error("the voice file is missing");
    uint8_t h[44];
    std::vector<float> out;
    if (std::fread(h, 1, 44, f) == 44) { rate = h[24] | h[25] << 8 | h[26] << 16; int16_t s; while (std::fread(&s, 2, 1, f) == 1) out.push_back(s / 32768.0f); }
    std::fclose(f);
    if (out.empty()) throw std::runtime_error("the voice file is empty");
    return out;
}

static void say(const json::Value & m) {
    Saying s; s.n = text(m, "n"); s.most = size_t(number(m, "mostMs", 0));
    const std::string language = text(m, "language"), voice = text(m, "voice");
    audiocpp_request * r = nullptr;
    audiocpp_result * result = nullptr;
    std::string error;
    try {
        if (!session) throw std::runtime_error("nothing is loaded");
        if (is_hushed(s.n)) { s.stopped = true; throw Cut(); }
        r = audiocpp_request_create();
        check(audiocpp_request_set_text(r, text(m, "text").c_str(), language.empty() ? nullptr : language.c_str()));
        if (const auto * o = m.find("options"); o && o->is_object()) for (const auto & [k, v] : o->as_object()) check(audiocpp_request_set_option(r, k.c_str(), v.as_string().c_str()));
        if (!voice.empty()) { int rate = 0; const auto x = wav(voice, rate); check(audiocpp_request_set_voice_audio(r, x.data(), x.size(), rate, 1)); }
        check(audiocpp_stream_set_event_callback(session, on_event, &s));
        check(audiocpp_stream_start(session, r));
        check(audiocpp_stream_finish(session, &result));
    } catch (const Cut &) {
    } catch (const std::exception & e) { if (!s.cut && !s.stopped) error = e.what(); }
    if (session) { audiocpp_stream_reset(session); audiocpp_stream_set_event_callback(session, nullptr, nullptr); }
    audiocpp_result_free(result);
    audiocpp_request_free(r);
    { std::lock_guard<std::mutex> g(lock); hushed.erase(s.n); }
    // Before the answer: after it this program may be ended at any moment.
    save_compiled();
    if (!error.empty()) send("{\"ev\":\"error\",\"n\":" + quote(s.n) + ",\"message\":" + quote(error) + "}");
    else send("{\"ev\":\"said\",\"n\":" + quote(s.n) + ",\"parts\":" + std::to_string(s.seq) + ",\"stopped\":" + (s.stopped ? "true" : "false") + ",\"cut\":" + (s.cut ? "true" : "false") + "}");
}

/// One sentence that is over: its text at once.
static void hear(const json::Value & m, const std::string & bytes) {
    const auto began = Clock::now();
    const std::string n = text(m, "n"), context = text(m, "context");
    std::vector<float> x(bytes.size() / 2);
    for (size_t i = 0; i < x.size(); i++) x[i] = int16_t(uint8_t(bytes[2 * i]) | uint8_t(bytes[2 * i + 1]) << 8) / 32768.0f;
    audiocpp_request * r = nullptr;
    audiocpp_result * result = nullptr;
    std::string error, words, language;
    try {
        if (!session) throw std::runtime_error("nothing is loaded");
        r = audiocpp_request_create();
        if (!context.empty()) check(audiocpp_request_set_text(r, context.c_str(), nullptr));
        if (const auto * o = m.find("options"); o && o->is_object()) for (const auto & [k, v] : o->as_object()) check(audiocpp_request_set_option(r, k.c_str(), v.as_string().c_str()));
        check(audiocpp_request_set_audio(r, x.data(), x.size(), 16000, 1));
        check(audiocpp_session_run(session, r, &result));
        const char * t = nullptr, * l = nullptr;
        if (audiocpp_result_text(result, &t, &l) == AUDIOCPP_OK) { words = t ? t : ""; language = l ? l : ""; }
    } catch (const std::exception & e) { error = e.what(); }
    audiocpp_result_free(result);
    audiocpp_request_free(r);
    save_compiled();
    if (!error.empty()) send("{\"ev\":\"error\",\"n\":" + quote(n) + ",\"message\":" + quote(error) + "}");
    else send("{\"ev\":\"heard\",\"n\":" + quote(n) + ",\"text\":" + quote(words) + ",\"language\":" + quote(language) + ",\"ms\":" + std::to_string(std::chrono::duration_cast<std::chrono::milliseconds>(Clock::now() - began).count()) + "}");
}

int main() {
#ifdef _WIN32
    _setmode(0, _O_BINARY); _setmode(1, _O_BINARY);
#endif
    // Only messages on stdout: what a library prints there goes to stderr.
#ifdef _WIN32
    wire = _fdopen(_dup(1), "wb"); _dup2(2, 1);
#else
    wire = fdopen(dup(1), "wb"); dup2(2, 1);
#endif
    std::thread(read_all).detach();
    for (;;) {
        std::unique_lock<std::mutex> g(lock);
        wake.wait(g, [] { return !queue.empty(); });
        const Message all = std::move(queue.front());
        const json::Value & m = all.head;
        queue.pop_front();
        g.unlock();
        const std::string op = text(m, "op");
        try {
            if (op == "devices") devices();
            else if (op == "load") load(m);
            else if (op == "say") say(m);
            else if (op == "hear") hear(m, all.bytes);
        } catch (const std::exception & e) { send("{\"ev\":\"failed\",\"message\":" + quote(e.what()) + "}"); if (op == "load") std::_Exit(1); }
    }
}
