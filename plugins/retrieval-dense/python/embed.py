"""PKM dense retrieval embedding helper (pkm.retrieval-dense).

Started by the plugin through pkm.process with `python -I -B -c <this file> --model DIR --format FORMAT`.
Offline only: HF_HUB_OFFLINE / TRANSFORMERS_OFFLINE are set and the model loads with local_files_only, so it never
downloads anything. Protocol: JSON lines. First line out: {"ready": true, "dimensions": N, "versions": {...}} or
{"ready": false, "error": "..."}. Then for every request line {"id", "prompt", "texts"} one reply line
{"id", "count", "b64"} (little-endian float32, L2-normalized, count x dimensions) or {"id", "error"}.
"""
import base64
import json
import os
import re
import struct
import sys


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


class SentenceTransformerModel:
    def __init__(self, directory, threads):
        import torch
        from sentence_transformers import SentenceTransformer

        if threads > 0:
            torch.set_num_threads(threads)
        self.model = SentenceTransformer(directory, device="cpu", local_files_only=True)
        self.model.max_seq_length = min(512, self.model.max_seq_length or 512)
        get = getattr(self.model, "get_embedding_dimension", None) or self.model.get_sentence_embedding_dimension
        self.dimensions = int(get())
        import sentence_transformers
        self.versions = {"sentence_transformers": sentence_transformers.__version__, "torch": torch.__version__}

    def encode(self, texts, batch_size=16):
        vectors = self.model.encode(list(texts), normalize_embeddings=True, convert_to_numpy=True,
                                    show_progress_bar=False, batch_size=batch_size)
        return vectors.astype("<f4")


def pack(vectors):
    if hasattr(vectors, "tobytes"):
        return base64.b64encode(vectors.tobytes()).decode("ascii")
    raw = b"".join(struct.pack("<%df" % len(v), *v) for v in vectors)
    return base64.b64encode(raw).decode("ascii")


def main():
    args = dict(zip(sys.argv[1::2], sys.argv[2::2]))
    write = sys.stdout.write
    try:
        directory, fmt = args["--model"], args.get("--format", "sentence-transformers")
        threads = int(args.get("--threads", "0"))
        if fmt == "pkm-hash":
            model, versions = HashModel(directory), {"python": sys.version.split()[0]}
        elif fmt == "sentence-transformers":
            model = SentenceTransformerModel(directory, threads)
            versions = {"python": sys.version.split()[0], **model.versions}
        else:
            raise ValueError("unknown model format %r" % fmt)
    except Exception as error:  # reported to the plugin, which shows it in plain language
        write(json.dumps({"ready": False, "error": "%s: %s" % (type(error).__name__, error)}) + "\n")
        sys.stdout.flush()
        return 2
    write(json.dumps({"ready": True, "dimensions": model.dimensions, "versions": versions}) + "\n")
    sys.stdout.flush()
    for line in sys.stdin:
        if not line.strip():
            continue
        request = {}
        try:
            request = json.loads(line)
            prompt = str(request.get("prompt") or "")
            texts = [prompt + str(text) for text in request["texts"]]
            vectors = model.encode(texts)
            reply = {"id": request.get("id"), "count": len(texts), "b64": pack(vectors)}
        except Exception as error:
            reply = {"id": request.get("id"), "error": "%s: %s" % (type(error).__name__, error)}
        write(json.dumps(reply) + "\n")
        sys.stdout.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main())
