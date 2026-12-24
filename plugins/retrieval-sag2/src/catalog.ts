/** Pinned downloads (published sizes and SHA-256): the upstream SAG2 source and the local decision models. */
export interface FileSpec { bytes: number; sha256: string }
export interface CatalogModel { id: string; name: string; repository: string; revision: string; licence: string; params: string;
  files: Record<string, FileSpec>; recommended?: boolean; vramMb: number; note: { en: string; "zh-hans": string } }

/** Upstream SAG2: Zleap-AI/SAG-Benchmark at a pinned commit (MIT); PKM runs its `sag2/scripts` unchanged (see NOTICE). */
export const UPSTREAM = {
  project: "SAG2 (Zleap-AI/SAG-Benchmark)", url: "https://github.com/Zleap-AI/SAG-Benchmark", license: "MIT",
  commit: "bb7f82751ba1576219f9d9ebd021128603d130c3", version: "bb7f827 (paper v2, 2026-11)", paper: "https://arxiv.org/abs/2610.22588",
  archive: "https://codeload.github.com/Zleap-AI/SAG-Benchmark/tar.gz/bb7f82751ba1576219f9d9ebd021128603d130c3",
  archiveBytes: 46963742, archiveSha256: "50cf818bbbc7c1c58113dbe01929e9b8eb0a11d0a236a26459f0dc0f5563344c",
  /** What PKM keeps of the archive: the SAG2 scripts and their licence. */
  keep: ["LICENSE", "sag2/scripts/"],
};

export const MODELS: CatalogModel[] = [
  { id: "qwen3-reranker-06b", name: "Qwen3-Reranker 0.6B", repository: "Qwen/Qwen3-Reranker-0.6B", revision: "e61197ed45024b0ed8a2d74b80b4d909f1255473", licence: "Apache-2.0", params: "0.6B", recommended: true, vramMb: 4000,
    note: { en: "Recommended. Measured on your notes: 4-19 s per search on an RTX A6000 (shadow mode runs after the answer).", "zh-hans": "推荐。在你的笔记上实测：RTX A6000 上每次检索 4–19 秒（影子模式在回答之后运行）。" },
    files: {
      "chat_template.jinja": { bytes: 741, sha256: "6f682162495ec5b39fd9005c01b6aa2a74669379fe967039f1e2cbbe8752369d" },
      "config.json": { bytes: 727, sha256: "d479c427a9ca5295218063d4f9aca4f297ab4ac27487cca7af42c84643d51ef0" },
      "generation_config.json": { bytes: 214, sha256: "81051cd3f6e77013827148d0b8a6ead93f8ac390d5ab805f849199f0af6a08db" },
      "merges.txt": { bytes: 1671853, sha256: "8831e4f1a044471340f7c0a83d7bd71306a5b867e95fd870f74d0c5308a904d5" },
      "model.safetensors": { bytes: 1191588280, sha256: "27cd75a405b9c1b46b59abfd88aaa209e6fed2a1972cde9b70e7659537c5e65b" },
      "tokenizer.json": { bytes: 11422654, sha256: "aeb13307a71acd8fe81861d94ad54ab689df773318809eed3cbe794b4492dae4" },
      "tokenizer_config.json": { bytes: 9706, sha256: "253153d0738ceb4c668d2eff957714dd2bea0b56de772a9fdccd96cbf517e6a0" },
      "vocab.json": { bytes: 2776833, sha256: "ca10d7e9fb3ed18575dd1e277a2579c16d108e32f27439684afa0e10b1440910" },
    } },
  { id: "qwen3-reranker-4b", name: "Qwen3-Reranker 4B", repository: "Qwen/Qwen3-Reranker-4B", revision: "22e683669bc0f0bd69640a1354a6d0aebcfeede5", licence: "Apache-2.0", params: "4B", vramMb: 14000,
    note: { en: "Larger and slower decision model (about 8 GB); needs a GPU with 16 GB.", "zh-hans": "更大更慢的判分模型（约 8 GB）；需要 16 GB 显存的 GPU。" },
    files: {
      "chat_template.jinja": { bytes: 741, sha256: "6f682162495ec5b39fd9005c01b6aa2a74669379fe967039f1e2cbbe8752369d" },
      "config.json": { bytes: 727, sha256: "38bff5eac700032a185745e4076eccad7aa453473cafc2a27de412cdb7b79e19" },
      "generation_config.json": { bytes: 214, sha256: "81051cd3f6e77013827148d0b8a6ead93f8ac390d5ab805f849199f0af6a08db" },
      "merges.txt": { bytes: 1671853, sha256: "8831e4f1a044471340f7c0a83d7bd71306a5b867e95fd870f74d0c5308a904d5" },
      "model-00001-of-00002.safetensors": { bytes: 4058781760, sha256: "cf2e87cbf71fa628961532232e04dd6c19702a0a057f5e2aff95ea1aca4fd488" },
      "model-00002-of-00002.safetensors": { bytes: 3984833200, sha256: "78946d22b7f6456ea7a5358dbdf3982de36c5bac1f166a5fd58e18e31db8048a" },
      "model.safetensors.index.json": { bytes: 32819, sha256: "18a783f197360068da36d2ff9ecffce0121542a87598fd1fef3079ead1c3cc08" },
      "special_tokens_map.json": { bytes: 613, sha256: "76862e765266b85aa9459767e33cbaf13970f327a0e88d1c65846c2ddd3a1ecd" },
      "tokenizer.json": { bytes: 11422654, sha256: "aeb13307a71acd8fe81861d94ad54ab689df773318809eed3cbe794b4492dae4" },
      "tokenizer_config.json": { bytes: 9706, sha256: "253153d0738ceb4c668d2eff957714dd2bea0b56de772a9fdccd96cbf517e6a0" },
      "vocab.json": { bytes: 2776833, sha256: "ca10d7e9fb3ed18575dd1e277a2579c16d108e32f27439684afa0e10b1440910" },
    } },
];

export const modelBytes = (m: CatalogModel) => Object.values(m.files).reduce((n, f) => n + f.bytes, 0);
