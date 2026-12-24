"""PKM dense retrieval embedding helper (pkm.retrieval-dense).

Started by the plugin through pkm.process with
`python -I -B -c <this file> --model DIR --format FORMAT --threads N --device cpu|gpu`.
Offline only: HF_HUB_OFFLINE / TRANSFORMERS_OFFLINE are set and the model loads with local_files_only, so it never
downloads anything. Protocol: JSON lines. First line out: {"ready": true, "dimensions": N, "versions": {...}} or
{"ready": false, "error": "..."}; `device` says where it runs ({kind: cpu|cuda|rocm|mps, name, index, threads, fp16}) and
`gpuProblem` why not on the GPU when one was asked for. Then for every request line {"id", "prompt", "texts"} one reply line
{"id", "count", "b64", "rssMb", "peakRssMb"} (little-endian float32, L2-normalized, count x dimensions) or
{"id", "error"}. A long request first sends {"id", "progress", "of", "rssMb"} after each internal batch (a heartbeat: the
plugin waits as long as progress comes). Batches are planned from the tokens of the texts and the memory available
(CPU: a quarter of MemAvailable, at most 192 MB of activations — larger batches are not faster on a CPU; GPU: half of its free memory), so long texts go in
smaller batches; a batch that runs out of memory is halved.
"""
import base64
import json
import os
import re
import struct
import sys
import time

MB = 1024 * 1024


def rss_mb():
    """Resident memory of this process now, and its peak (MB)."""
    now = 0
    try:
        with open("/proc/self/statm") as stream:
            now = int(stream.read().split()[1]) * os.sysconf("SC_PAGE_SIZE") // MB
    except Exception:
        pass
    peak = 0
    try:
        import resource
        peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss // (1024 if sys.platform != "darwin" else MB)
    except Exception:
        pass
    return now, max(now, peak)


def give_back():
    """Return freed memory to the system after a request (glibc keeps it otherwise: the RSS would stay at its peak)."""
    try:
        import ctypes
        ctypes.CDLL("libc.so.6").malloc_trim(0)
    except Exception:
        pass


def mem_available(path="/proc/meminfo"):
    """MemAvailable in bytes (None when unknown)."""
    try:
        with open(path) as stream:
            for line in stream:
                if line.startswith("MemAvailable:"):
                    return int(line.split()[1]) * 1024
    except Exception:
        pass
    return None


def plan_batches(lengths, token_budget, max_batch):
    """Indices grouped so that each batch's padded size (count x its longest text, in tokens) stays within the budget:
    texts sorted by length, so long texts go in small batches and short ones in large ones."""
    order = sorted(range(len(lengths)), key=lambda i: lengths[i])
    batches, current, longest = [], [], 0
    for i in order:
        size = max(1, lengths[i])
        if current and (len(current) + 1) * max(longest, size) > token_budget or len(current) >= max_batch:
            batches.append(current)
            current, longest = [], 0
        current.append(i)
        longest = max(longest, size)
    if current:
        batches.append(current)
    return batches


def token_budget(bytes_per_token, available, cpu=True, cap=192 * MB):
    """Tokens one batch may hold: activations within a quarter of the available memory (CPU, at most `cap`)."""
    room = cap if available is None else min(cap, available // 4) if cpu else available // 2
    return max(512, int(room // max(1, bytes_per_token)))


def fnv1a32(text):
    h = 0x811C9DC5
    for byte in text.encode("utf-8"):
        h ^= byte
        h = (h * 0x01000193) & 0xFFFFFFFF
    return h


class HashModel:
    """Deterministic feature hashing (format pkm-hash): the tiny test model, same as the plugin's in-process one."""

    def __init__(self, directory):
        with open(os.path.join(directory, "config.json"), encoding="utf-8") as stream:
            config = json.load(stream)
        self.dimensions = int(config["dimensions"])
        self.synonyms = {}
        path = os.path.join(directory, "synonyms.json")
        if os.path.exists(path):
            with open(path, encoding="utf-8") as stream:
                for concept, words in json.load(stream).items():
                    for word in words:
                        self.synonyms[word.lower()] = concept

    def lengths(self, texts):
        return [len(re.findall(r"[^\W]+", t)) + 2 for t in texts]

    def plan(self, texts):
        return plan_batches(self.lengths(texts), 64, 8)

    def encode(self, texts):
        out = []
        for text in texts:
            vector = [0.0] * self.dimensions
            for token in re.findall(r"[^\W]+", text.lower()):
                token = self.synonyms.get(token, token)
                h = fnv1a32(token)
                vector[h % self.dimensions] += -1.0 if (h >> 16) & 1 else 1.0
            norm = sum(v * v for v in vector) ** 0.5
            out.append([v / norm for v in vector] if norm else vector)
        return out


def pick_device(torch, wanted):
    """The device to run on: a GPU when asked for and usable (CUDA, ROCm builds of torch also say cuda, Apple MPS)."""
    if wanted != "gpu":
        return "cpu", None
    try:
        if torch.cuda.is_available() and torch.cuda.device_count() > 0:
            return "cuda", None
        mps = getattr(getattr(torch, "backends", None), "mps", None)
        if mps is not None and mps.is_available():
            return "mps", None
        if getattr(torch.version, "cuda", None) is None and getattr(torch.version, "hip", None) is None:
            return "cpu", "this PyTorch has no GPU support (a CPU-only build)"
        return "cpu", "no GPU is visible to the model (its driver or device files are missing)"
    except Exception as error:  # a broken driver: run on the CPU and say why
        return "cpu", "%s: %s" % (type(error).__name__, error)


class SentenceTransformerModel:
    def __init__(self, directory, threads, wanted="cpu"):
        import torch
        from sentence_transformers import SentenceTransformer

        if threads > 0:
            torch.set_num_threads(threads)
            try:
                torch.set_num_interop_threads(1)
            except RuntimeError:
                pass
        device, self.gpu_problem = pick_device(torch, wanted)
        self.model = SentenceTransformer(directory, device=device, local_files_only=True)
        # Texts are cut to what the model reads (512 tokens for E5): longer ones cost no more.
        self.model.max_seq_length = min(512, self.model.max_seq_length or 512)
        self.fp16 = device in ("cuda", "mps")
        if self.fp16:
            self.model.half()
        self.device = {"kind": device, "threads": torch.get_num_threads(), "fp16": self.fp16, "name": None, "index": None}
        if device == "cuda":
            index = torch.cuda.current_device()
            self.device.update({"kind": "rocm" if getattr(torch.version, "hip", None) else "cuda", "index": index,
                                "name": torch.cuda.get_device_name(index)})
        self.torch = torch
        self.batch = 64 if device != "cpu" else 16
        # Activation memory per token at full length: attention scores (heads x sequence) and the layer's hidden states.
        config = getattr(getattr(self.model[0], "auto_model", None), "config", None)
        heads, hidden = getattr(config, "num_attention_heads", 12), getattr(config, "hidden_size", 768)
        self.bytes_per_token = (2 if self.fp16 else 4) * (heads * self.model.max_seq_length + 12 * hidden)
        get = getattr(self.model, "get_embedding_dimension", None) or self.model.get_sentence_embedding_dimension
        self.dimensions = int(get())
        import sentence_transformers
        self.versions = {"sentence_transformers": sentence_transformers.__version__, "torch": torch.__version__}

    def lengths(self, texts):
        """Tokens of each text, as the model reads it (cut to its maximum)."""
        ids = self.model.tokenizer(list(texts), truncation=True, max_length=self.model.max_seq_length)["input_ids"]
        return [len(x) for x in ids]

    def budget(self):
        if self.device["kind"] in ("cuda", "rocm"):
            try:
                free, _ = self.torch.cuda.mem_get_info()
                return token_budget(self.bytes_per_token, free, cpu=False)
            except Exception:
                return token_budget(self.bytes_per_token, None)
        return token_budget(self.bytes_per_token, mem_available())

    def plan(self, texts):
        return plan_batches(self.lengths(texts), self.budget(), self.batch)

    def encode(self, texts):
        # One planned batch (similar lengths, within the memory budget), without autograd; a batch that runs out of
        # memory is halved and tried again.
        texts = list(texts)
        with self.torch.inference_mode():
            while True:
                try:
                    vectors = self.model.encode(texts, normalize_embeddings=True, convert_to_numpy=True,
                                                show_progress_bar=False, batch_size=max(1, min(self.batch, len(texts))))
                    return vectors.astype("<f4")
                except (RuntimeError, MemoryError) as error:
                    if not isinstance(error, MemoryError) and "out of memory" not in str(error).lower() or self.batch <= 1:
                        raise
                    self.batch = max(1, min(self.batch, len(texts)) // 2)
                    if self.device["kind"] in ("cuda", "rocm"):
                        self.torch.cuda.empty_cache()


def pack(vectors):
    if hasattr(vectors, "tobytes"):
        return base64.b64encode(vectors.tobytes()).decode("ascii")
    if vectors and hasattr(vectors[0], "tobytes"):
        return base64.b64encode(b"".join(v.astype("<f4").tobytes() for v in vectors)).decode("ascii")
    raw = b"".join(struct.pack("<%df" % len(v), *v) for v in vectors)
    return base64.b64encode(raw).decode("ascii")


def main():
    args = dict(zip(sys.argv[1::2], sys.argv[2::2]))
    write = sys.stdout.write
    try:
        directory, fmt = args["--model"], args.get("--format", "sentence-transformers")
        threads = int(args.get("--threads", "0"))
        wanted = args.get("--device", "cpu")
        # Diagnostics and tests: wait this long before each internal batch (a slow computer).
        delay = float(args.get("--delay-ms", "0")) / 1000
        device, problem = {"kind": "cpu", "threads": threads or 1}, None
        if fmt == "pkm-hash":
            model, versions = HashModel(directory), {"python": sys.version.split()[0]}
        elif fmt == "sentence-transformers":
            model = SentenceTransformerModel(directory, threads, wanted)
            versions = {"python": sys.version.split()[0], **model.versions}
            device, problem = model.device, model.gpu_problem
        else:
            raise ValueError("unknown model format %r" % fmt)
    except Exception as error:  # reported to the plugin, which shows it in plain language
        write(json.dumps({"ready": False, "error": "%s: %s" % (type(error).__name__, error)}) + "\n")
        sys.stdout.flush()
        return 2
    write(json.dumps({"ready": True, "dimensions": model.dimensions, "versions": versions, "device": device,
                      "gpuProblem": problem}) + "\n")
    sys.stdout.flush()
    for line in sys.stdin:
        if not line.strip():
            continue
        request = {}
        try:
            request = json.loads(line)
            prompt = str(request.get("prompt") or "")
            texts = [prompt + str(text) for text in request["texts"]]
            vectors = [None] * len(texts)
            batches = model.plan(texts)
            done = 0
            for batch in batches:
                if delay:
                    time.sleep(delay)
                for i, vector in zip(batch, model.encode([texts[i] for i in batch])):
                    vectors[i] = vector
                done += len(batch)
                if len(batches) > 1 and done < len(texts):
                    write(json.dumps({"id": request.get("id"), "progress": done, "of": len(texts), "rssMb": rss_mb()[0]}) + "\n")
                    give_back()
                    sys.stdout.flush()
            give_back()
            now, peak = rss_mb()
            reply = {"id": request.get("id"), "count": len(texts), "b64": pack(vectors), "batches": len(batches), "rssMb": now, "peakRssMb": peak}
        except Exception as error:
            reply = {"id": request.get("id"), "error": "%s: %s" % (type(error).__name__, error)}
        write(json.dumps(reply) + "\n")
        sys.stdout.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main())
