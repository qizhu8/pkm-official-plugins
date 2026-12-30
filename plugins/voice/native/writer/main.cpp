// The language models of PKM's Voice plugin: a heard sentence comes in, a better written one goes out; or the next step of the
// manager in a call, held to a grammar. No network, no files but the model. Messages both ways as in ../main.cpp: [u32 total][u32 json length][json], little endian.
//   in   devices | load {model, device, compiled?, context?} | write {n, before, text, after, most} | think {n, parts, grammar, most} | hush {n}
//   out  devices {list} | ready {ms} | failed {message} | part {n, text} | written {n, text, ms, whole, tokens?, read?, kept?, first?} | error {n, message}
// A part of `think` is {text, sign?, mark?}: only a `sign` may have signs for the model in it; what is before a `mark` will come again.
// `before` (the instructions) stays in the card's memory from one sentence to the next. Everything ends when stdin does.
#include "loader.h"
#include <nlohmann/json.hpp>
#include <llama.h>
#include <ggml-backend.h>

#include <algorithm>
#include <chrono>
#include <cmath>
#include <memory>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cerrno>
#include <condition_variable>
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

using json = nlohmann::json;
using Clock = std::chrono::steady_clock;

static FILE * wire;
static std::mutex lock;
static std::condition_variable wake;
static std::deque<json> queue;
static std::set<std::string> hushed;

static void send(const json & m) {
    const std::string head = m.dump(-1, ' ', false, json::error_handler_t::replace);
    const uint32_t n[2] = {uint32_t(4 + head.size()), uint32_t(head.size())};
    if (std::fwrite(n, 1, 8, wire) != 8 || std::fwrite(head.data(), 1, head.size(), wire) != head.size() || std::fflush(wire)) std::_Exit(0);
}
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
        json m = json::parse(head, nullptr, false);
        if (m.is_object()) {
            std::lock_guard<std::mutex> g(lock);
            if (m.value("op", "") == "hush") hushed.insert(m.value("n", "")); else queue.push_back(std::move(m));
        }
        wake.notify_one();
    }
    std::_Exit(0);
}
static bool is_hushed(const std::string & n) { std::lock_guard<std::mutex> g(lock); return hushed.count(n) > 0; }

static std::vector<ggml_backend_dev_t> cards() {
    std::vector<ggml_backend_dev_t> out;
    for (size_t i = 0; vulkan_there() && i < ggml_backend_dev_count(); i++) {
        ggml_backend_dev_t d = ggml_backend_dev_get(i);
        if (std::string(ggml_backend_reg_name(ggml_backend_dev_backend_reg(d))) == "Vulkan") out.push_back(d);
    }
    return out;
}
static void devices() {
    json list = json::array();
    for (ggml_backend_dev_t d : cards()) {
        ggml_backend_dev_props p{};
        ggml_backend_dev_get_props(d, &p);
        list.push_back({{"index", list.size()}, {"name", p.description ? p.description : ""}, {"id", p.device_id ? p.device_id : ""}, {"own", p.type == GGML_BACKEND_DEVICE_TYPE_GPU}, {"freeMb", p.memory_free >> 20}, {"totalMb", p.memory_total >> 20}});
    }
    send({{"ev", "devices"}, {"list", list}});
}

static int CONTEXT = 4096;
static const int BATCH = 512;
static llama_model * model;
static llama_context * ctx;
static llama_sampler * greedy;
/// The instructions that are in memory now.
static std::vector<llama_token> kept;

static int ms_since(Clock::time_point t) { return int(std::chrono::duration_cast<std::chrono::milliseconds>(Clock::now() - t).count()); }
static void load(const json & m) {
    const auto began = Clock::now();
    if (const std::string kept_at = m.value("compiled", ""); !kept_at.empty()) keep_compiled(kept_at);
    const auto all = cards();
    const size_t at = m.value("device", 0);
    if (at >= all.size()) throw std::runtime_error("there is no such card");
    ggml_backend_dev_t use[2] = {all[at], nullptr};
    llama_model_params p = llama_model_default_params();
    p.devices = use; p.n_gpu_layers = 999;
    model = llama_model_load_from_file(m.value("model", "").c_str(), p);
    if (!model) throw std::runtime_error("the model could not be loaded");
    llama_context_params c = llama_context_default_params();
    CONTEXT = std::min(131072, std::max(1024, m.value("context", CONTEXT)));
    // The whole past stays, so that only the last sentence has to be taken out again.
    c.n_ctx = CONTEXT; c.n_batch = BATCH; c.n_ubatch = BATCH; c.n_threads = c.n_threads_batch = m.value("threads", 4); c.swa_full = true; c.no_perf = true;
    ctx = llama_init_from_model(model, c);
    if (!ctx) throw std::runtime_error("there is not enough memory");
    greedy = llama_sampler_init_greedy();
    send({{"ev", "ready"}, {"ms", ms_since(began)}});
}
static std::vector<llama_token> tokens(const std::string & text, bool first) {
    const llama_vocab * v = llama_model_get_vocab(model);
    std::vector<llama_token> out(text.size() + 8);
    const int n = llama_tokenize(v, text.data(), int(text.size()), out.data(), int(out.size()), first, true);
    if (n < 0) throw std::runtime_error("the text is too long");
    out.resize(size_t(n));
    return out;
}
static void feed(std::vector<llama_token> & t, size_t from) {
    for (size_t i = from; i < t.size(); i += BATCH) {
        llama_batch b = llama_batch_get_one(t.data() + i, int32_t(std::min<size_t>(BATCH, t.size() - i)));
        if (llama_decode(ctx, b)) throw std::runtime_error("the card did not do it");
    }
}
static void write(const json & m) {
    const auto began = Clock::now();
    const std::string n = m.value("n", "");
    if (!ctx) throw std::runtime_error("nothing is loaded");
    const llama_vocab * v = llama_model_get_vocab(model);
    std::vector<llama_token> before = tokens(m.value("before", ""), true), now = tokens(m.value("text", ""), false);
    // What he said is text, never a sign for the model.
    for (llama_token & t : now) if (llama_vocab_is_control(v, t)) t = tokens(" ", false).at(0);
    for (llama_token t : tokens(m.value("after", ""), false)) now.push_back(t);
    const int most = m.value("most", 200);
    if (before.size() + now.size() + size_t(most) + 8 > size_t(CONTEXT)) throw std::runtime_error("the text is too long");
    llama_memory_t memory = llama_get_memory(ctx);
    if (before != kept) { llama_memory_clear(memory, true); kept.clear(); feed(before, 0); kept = before; }
    std::string text;
    bool whole = false;
    try {
        feed(now, 0);
        for (int i = 0; i < most && !is_hushed(n); i++) {
            llama_token t = llama_sampler_sample(greedy, ctx, -1);
            if (llama_vocab_is_eog(v, t)) { whole = true; break; }
            char piece[256];
            const int k = llama_token_to_piece(v, t, piece, sizeof piece, 0, false);
            if (k > 0) text.append(piece, size_t(k));
            llama_batch b = llama_batch_get_one(&t, 1);
            if (llama_decode(ctx, b)) throw std::runtime_error("the card did not do it");
        }
    } catch (...) { llama_memory_clear(memory, true); kept.clear(); throw; }
    if (!llama_memory_seq_rm(memory, 0, llama_pos(kept.size()), -1)) { llama_memory_clear(memory, true); kept.clear(); }
    { std::lock_guard<std::mutex> g(lock); hushed.erase(n); }
    save_compiled();
    send({{"ev", "written"}, {"n", n}, {"text", text}, {"whole", whole}, {"ms", ms_since(began)}});
}

/// Some models cannot forget only the end of what they read. So the whole state is kept at the places up to which a later prompt will be the same.
struct Mark { std::vector<llama_token> tokens; std::vector<uint8_t> state; };
static std::deque<Mark> marks;
static const size_t MOST_MARKS = 6;
/// All that is in memory now, the answer too.
static std::vector<llama_token> past;

static bool starts_with(const std::vector<llama_token> & all, const std::vector<llama_token> & head) {
    return head.size() <= all.size() && std::equal(head.begin(), head.end(), all.begin());
}
static void remember(const std::vector<llama_token> & head) {
    for (const Mark & k : marks) if (k.tokens == head) return;
    Mark k; k.tokens = head;
    k.state.resize(llama_state_seq_get_size(ctx, 0));
    if (llama_state_seq_get_data(ctx, k.state.data(), k.state.size(), 0) != k.state.size()) return;
    marks.push_back(std::move(k));
    if (marks.size() > MOST_MARKS) marks.pop_front();
}
/// How much of `want` is in memory already; the rest of the memory is empty then.
static size_t rewind(const std::vector<llama_token> & want) {
    if (past.size() < want.size() && starts_with(want, past)) return past.size();
    llama_memory_clear(llama_get_memory(ctx), true);
    auto best = marks.end();
    for (auto k = marks.begin(); k != marks.end(); k++) if (k->tokens.size() < want.size() && starts_with(want, k->tokens) && (best == marks.end() || k->tokens.size() > best->tokens.size())) best = k;
    if (best == marks.end()) return 0;
    Mark used = std::move(*best);
    marks.erase(best);
    if (llama_state_seq_set_data(ctx, used.state.data(), used.state.size(), 0) != used.state.size()) { llama_memory_clear(llama_get_memory(ctx), true); return 0; }
    marks.push_back(std::move(used));
    return marks.back().tokens.size();
}
/// The likeliest word the grammar allows. Mostly the likeliest of all is allowed: then only that one is looked at.
static llama_token pick(llama_sampler * grammar) {
    const float * logits = llama_get_logits_ith(ctx, -1);
    const int size = llama_vocab_n_tokens(llama_model_get_vocab(model));
    const llama_token top = llama_token(std::max_element(logits, logits + size) - logits);
    llama_token_data one{top, 1.0f, 0.0f};
    llama_token_data_array few{&one, 1, -1, false};
    llama_sampler_apply(grammar, &few);
    if (few.size == 1 && one.logit != -INFINITY) return top;
    std::vector<llama_token_data> all(static_cast<size_t>(size));
    for (int i = 0; i < size; i++) all[size_t(i)] = {i, logits[i], 0.0f};
    llama_token_data_array every{all.data(), all.size(), -1, false};
    llama_sampler_apply(grammar, &every);
    const auto best = std::max_element(every.data, every.data + every.size, [](const auto & a, const auto & b) { return a.logit < b.logit; });
    if (best->logit == -INFINITY) throw std::runtime_error("nothing fits the grammar");
    return best->id;
}
static size_t whole_letters(const std::string & s) {
    size_t n = s.size();
    for (size_t back = 1; back <= 3 && back <= n; back++) {
        const auto c = static_cast<unsigned char>(s[n - back]);
        if ((c & 0xC0) == 0x80) continue;
        const size_t need = c >= 0xF0 ? 4 : c >= 0xE0 ? 3 : c >= 0xC0 ? 2 : 1;
        return need > back ? n - back : n;
    }
    return n;
}
static void think(const json & m) {
    const auto began = Clock::now();
    const std::string n = m.value("n", "");
    if (!ctx) throw std::runtime_error("nothing is loaded");
    const llama_vocab * v = llama_model_get_vocab(model);
    std::vector<llama_token> want;
    std::vector<size_t> stops;
    for (const json & p : m.at("parts")) {
        const std::string text = p.value("text", "");
        std::vector<llama_token> some(text.size() + 8);
        const int k = llama_tokenize(v, text.data(), int(text.size()), some.data(), int(some.size()), want.empty(), p.value("sign", false));
        if (k < 0) throw std::runtime_error("the text is too long");
        want.insert(want.end(), some.begin(), some.begin() + k);
        if (p.value("mark", false)) stops.push_back(want.size());
    }
    const int most = m.value("most", 400);
    if (want.empty() || want.size() + size_t(most) + 8 > size_t(CONTEXT)) throw std::runtime_error("the text is too long");
    std::unique_ptr<llama_sampler, decltype(&llama_sampler_free)> grammar(llama_sampler_init_grammar(v, m.value("grammar", "").c_str(), "root"), llama_sampler_free);
    if (!grammar) throw std::runtime_error("the grammar is wrong");
    const size_t had = rewind(want);
    std::string text;
    size_t told = 0, made = 0;
    int first = 0;
    bool whole = false;
    try {
        size_t at = had;
        past.assign(want.begin(), want.begin() + long(had));
        for (size_t stop : stops) if (stop > at && stop < want.size()) {
            std::vector<llama_token> some(want.begin() + long(at), want.begin() + long(stop));
            feed(some, 0); at = stop; past.assign(want.begin(), want.begin() + long(at)); remember(past);
        }
        std::vector<llama_token> some(want.begin() + long(at), want.end());
        feed(some, 0); past = want;
        llama_synchronize(ctx);
        first = ms_since(began);
        for (; made < size_t(most) && !is_hushed(n); made++) {
            llama_token t = pick(grammar.get());
            if (llama_vocab_is_eog(v, t)) { whole = true; break; }
            llama_sampler_accept(grammar.get(), t);
            char piece[256];
            const int k = llama_token_to_piece(v, t, piece, sizeof piece, 0, true);
            if (k > 0) text.append(piece, size_t(k));
            if (const size_t now = whole_letters(text); now > told) { send({{"ev", "part"}, {"n", n}, {"text", text.substr(told, now - told)}}); told = now; }
            llama_batch b = llama_batch_get_one(&t, 1);
            if (llama_decode(ctx, b)) throw std::runtime_error("the card did not do it");
            past.push_back(t);
        }
    } catch (...) { llama_memory_clear(llama_get_memory(ctx), true); past.clear(); marks.clear(); throw; }
    { std::lock_guard<std::mutex> g(lock); hushed.erase(n); }
    save_compiled();
    send({{"ev", "written"}, {"n", n}, {"text", text}, {"whole", whole}, {"tokens", made}, {"read", want.size()}, {"kept", had}, {"first", first}, {"ms", ms_since(began)}});
}

int main() {
#ifdef _WIN32
    _setmode(0, _O_BINARY); _setmode(1, _O_BINARY);
    wire = _fdopen(_dup(1), "wb"); _dup2(2, 1);
#else
    wire = fdopen(dup(1), "wb"); dup2(2, 1);
#endif
    llama_log_set([](ggml_log_level level, const char * text, void *) { if (level == GGML_LOG_LEVEL_ERROR) std::fputs(text, stderr); }, nullptr);
    std::thread(read_all).detach();
    for (;;) {
        std::unique_lock<std::mutex> g(lock);
        wake.wait(g, [] { return !queue.empty(); });
        const json m = std::move(queue.front());
        queue.pop_front();
        g.unlock();
        const std::string op = m.value("op", "");
        try {
            if (op == "devices") devices();
            else if (op == "load") load(m);
            else if (op == "write") write(m);
            else if (op == "think") think(m);
        } catch (const std::exception & e) {
            if (op == "write" || op == "think") send({{"ev", "error"}, {"n", m.value("n", "")}, {"message", e.what()}});
            else { send({{"ev", "failed"}, {"message", e.what()}}); if (op == "load") std::_Exit(1); }
        }
    }
}
