/**
 * Known model packages: pinned revision, every file's size and SHA-256, licence. A download or an import of one of
 * these must match exactly; anything else is an unpinned local import (verified against the checksums taken when it
 * was imported).
 */
export interface FileEntry { bytes: number; sha256: string }
export type Text = string | Record<string, string>;
export interface CatalogModel {
  id: string; name: string; names: Record<string, string>; repository: string; revision: string;
  licence: string; licenceUrl: string; format: "sentence-transformers"; dimensions: number;
  prompts: { query: string; document: string }; languages: string; files: Record<string, FileEntry>;
  /**
   * Where the model stands in the user's research (never picked ad hoc): `recommended` — what PKM's delivered engine
   * uses; `control` — the research control the challengers are measured against; `experimental` — a challenger,
   * listed under "More models", unmeasured or not validated for production.
   */
  tier: "recommended" | "control" | "experimental";
  /** One line: what it is good for, and what it costs. */
  tradeoff: Text;
  /** What was measured, where, and the caveat. */
  evidence: Text;
  /** The research note (pkm://) or file behind the choice ("Why this model?"). */
  why: string;
  /** Set when PKM cannot run it yet (why, in plain words). */
  unavailable?: Text;
}

const HANDOFF = "pkm://notes/Research/PKM/Project%20Records/Retrieval%20Engineering/Handoffs/PCA%20Retrieval%20Engine%20Source%20Handoff%202026-10-13";
const BENCHMARK = "pkm://notes/Research/PKM/Retrieval/All%20Logical%20Paths%20Measured%20Benchmark%202026-09-18";
const EXPERIMENTS = "/data/yuwang8/SelfLearning/Research/adaptive-skill-retrieval/EMBEDDING_EXPERIMENTS.md";

const e5Shared = {
  licence: "MIT", format: "sentence-transformers" as const, prompts: { query: "query: ", document: "passage: " }, languages: "100+ languages",
};

export const CATALOG: CatalogModel[] = [
  {
    ...e5Shared, id: "multilingual-e5-small", name: "Multilingual E5 Small", names: { "zh-hans": "多语言 E5 Small" }, tier: "recommended", why: HANDOFF,
    tradeoff: { en: "The delivered engine: one model for both L1 (documents) and L2 (sections). Light: about 0.2 s per query on a CPU.",
      "zh-hans": "已交付引擎所用：同一个模型同时用于 L1（文档）和 L2（章节）。轻量：CPU 上每次查询约 0.2 秒。" },
    evidence: { en: "Engine v0.3.0 (2026-10-13): L1 documents R@5 0.798, MRR 0.929; L2 sections R@5 0.845, MRR 0.786 (seven anchor queries per trial).",
      "zh-hans": "引擎 v0.3.0（2026-10-13）：L1 文档 R@5 0.798、MRR 0.929；L2 章节 R@5 0.845、MRR 0.786（每次试验 7 条锚定查询）。" },
    repository: "intfloat/multilingual-e5-small", revision: "614241f622f53c4eeff9890bdc4f31cfecc418b3",
    licenceUrl: "https://huggingface.co/intfloat/multilingual-e5-small", dimensions: 384,
    files: {
      "1_Pooling/config.json": { bytes: 200, sha256: "987f7a67a38fa564c849bb5d277c52ab9088a84368fc0be31a354125aebb12a0" },
      "config.json": { bytes: 655, sha256: "69137736cab8b8903a07fe8afaafdda25aac55415a12a55d1bffa9f581abf959" },
      "model.safetensors": { bytes: 470641600, sha256: "1a55775f53449dac10a2bcbc312469fac40b96d53198c407081a831f81c98477" },
      "modules.json": { bytes: 387, sha256: "c6e29747481e8b5dd2b58401966aeac910de39092f90cda9a704b1545f902b04" },
      "sentence_bert_config.json": { bytes: 57, sha256: "948201d8329907aae938fa62f9ceeed53f5694dacc2b87b9f3b78b37ee986529" },
      "sentencepiece.bpe.model": { bytes: 5069051, sha256: "cfc8146abe2a0488e9e2a0c56de7952f7c11ab059eca145a0a727afce0db2865" },
      "special_tokens_map.json": { bytes: 167, sha256: "d05497f1da52c5e09554c0cd874037a083e1dc1b9cfd48034d1c717f1afc07a7" },
      "tokenizer.json": { bytes: 17082730, sha256: "0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39" },
      "tokenizer_config.json": { bytes: 443, sha256: "a1d6bc8734a6f635dc158508bef000f8e2e5a759c7d92f984b2c86e5ff53425b" },
    },
  },
  {
    ...e5Shared, id: "multilingual-e5-base", name: "Multilingual E5 Base", names: { "zh-hans": "多语言 E5 Base" }, tier: "control", why: EXPERIMENTS,
    tradeoff: { en: "The research control the lighter E5 Small was measured against: larger and slower (indexing about 2–3×, index and memory about 2×). Choose it to compare, or if you want the reference model.",
      "zh-hans": "研究中的对照模型：较轻的 E5 Small 就是与它比较的。更大更慢（建索引约 2–3 倍，索引和内存约 2 倍）。用于比较，或你想要参照模型时选择。" },
    evidence: { en: "Frozen control of the embedding experiments (Sep 2026, 768 dimensions, 512 tokens); not measured in PKM's delivered engine.",
      "zh-hans": "嵌入实验的固定对照（2026 年 9 月，768 维，512 token）；未在 PKM 已交付的引擎中测量。" },
    repository: "intfloat/multilingual-e5-base", revision: "d128750597153bb5987e10b1c3493a34e5a4502a",
    licenceUrl: "https://huggingface.co/intfloat/multilingual-e5-base", dimensions: 768,
    files: {
      "1_Pooling/config.json": { bytes: 200, sha256: "f586ab6c734af7b8d14d898bfa7faa886f23b46f86dd1730514309893af13d75" },
      "config.json": { bytes: 694, sha256: "9dab198f24c8c0879e481cf7822005d5ecbceedbacb390ffafa594e28d31bac4" },
      "model.safetensors": { bytes: 1112201288, sha256: "a18a44fad1d0b46ded15928144138cff1135d5cc8233bdd90be5f18822de09a7" },
      "modules.json": { bytes: 387, sha256: "c6e29747481e8b5dd2b58401966aeac910de39092f90cda9a704b1545f902b04" },
      "sentence_bert_config.json": { bytes: 57, sha256: "948201d8329907aae938fa62f9ceeed53f5694dacc2b87b9f3b78b37ee986529" },
      "sentencepiece.bpe.model": { bytes: 5069051, sha256: "cfc8146abe2a0488e9e2a0c56de7952f7c11ab059eca145a0a727afce0db2865" },
      "special_tokens_map.json": { bytes: 280, sha256: "06e405a36dfe4b9604f484f6a1e619af1a7f7d09e34a8555eb0b77b66318067f" },
      "tokenizer.json": { bytes: 17082660, sha256: "62c24cdc13d4c9952d63718d6c9fa4c287974249e16b7ade6d5a85e7bbb75626" },
      "tokenizer_config.json": { bytes: 418, sha256: "efb5c0d09722e5fe59a462cd2a9976ee216d55b037597d997cd3fe833216da15" },
    },
  },
  {
    id: "bge-m3", name: "BGE-M3 (dense)", names: { "zh-hans": "BGE-M3（稠密）" }, repository: "BAAI/bge-m3", revision: "5617a9f61b028005a4858fdac845db406aefb181",
    licence: "MIT", licenceUrl: "https://huggingface.co/BAAI/bge-m3", format: "sentence-transformers", dimensions: 1024,
    prompts: { query: "", document: "" }, languages: "100+ languages", tier: "experimental", why: EXPERIMENTS,
    tradeoff: { en: "Long-context challenger (8192 tokens). Large: about 2.3 GB and much slower than E5 Small.", "zh-hans": "长上下文挑战者（8192 token）。很大：约 2.3 GB，比 E5 Small 慢得多。" },
    evidence: { en: "Planned challenger in the embedding experiments; not measured yet. Unmeasured: treat its results as a trial until evaluated.",
      "zh-hans": "嵌入实验中计划的挑战者；尚未测量。未经测量：评估之前请把它的结果当作试用。" },
    files: {
      "1_Pooling/config.json": { bytes: 191, sha256: "e54c164a07274f2eb45bb724f54a79d1efcc90c41573887cd9a29aeee0597352" },
      "config.json": { bytes: 687, sha256: "26159e7ad065073448460117eb24b7a4572f6f4e78eadff65dc0a11c052449fa" },
      "config_sentence_transformers.json": { bytes: 123, sha256: "1eef72430e7194a1e59680e635aed81ffa083f05668dbc5bb1c56c04c0999c38" },
      "modules.json": { bytes: 349, sha256: "84e40c8e006c9b1d6c122e02cba9b02458120b5fb0c87b746c41e0207cf642cf" },
      "pytorch_model.bin": { bytes: 2271145830, sha256: "b5e0ce3470abf5ef3831aa1bd5553b486803e83251590ab7ff35a117cf6aad38" },
      "sentence_bert_config.json": { bytes: 54, sha256: "eb9b44b13c0f52a3b3685c3b1cbdea1ba8b04bea123b98f61610048940776eb1" },
      "sentencepiece.bpe.model": { bytes: 5069051, sha256: "cfc8146abe2a0488e9e2a0c56de7952f7c11ab059eca145a0a727afce0db2865" },
      "special_tokens_map.json": { bytes: 964, sha256: "8c785abebea9ae3257b61681b4e6fd8365ceafde980c21970d001e834cf10835" },
      "tokenizer.json": { bytes: 17098108, sha256: "21106b6d7dab2952c1d496fb21d5dc9db75c28ed361a05f5020bbba27810dd08" },
      "tokenizer_config.json": { bytes: 444, sha256: "a62b2b6784f990259fddef5f16388693a8043be4f69179e6a5257eeb3f9abac4" },
    },
  },
  {
    id: "gte-multilingual-base", name: "GTE multilingual base + reranker", names: { "zh-hans": "GTE 多语言 base + 重排序" }, repository: "Alibaba-NLP/gte-multilingual-base",
    revision: "9bbca17d9273fd0d03d5725c7a4b0f6b45142062", licence: "Apache-2.0", licenceUrl: "https://huggingface.co/Alibaba-NLP/gte-multilingual-base", format: "sentence-transformers",
    dimensions: 768, prompts: { query: "", document: "" }, languages: "70+ languages", tier: "experimental", why: BENCHMARK,
    tradeoff: { en: "L1 GTE dense + L2 cross-encoder reranker (Alibaba-NLP/gte-multilingual-reranker-base@8215cf04) over the L1 top 20.",
      "zh-hans": "L1 GTE 稠密检索 + L2 交叉编码器重排序（Alibaba-NLP/gte-multilingual-reranker-base@8215cf04），只重排 L1 前 20 条。" },
    evidence: { en: "Best path of the 2026-09-18 benchmark: R@5 1.000, MRR 0.817, Top1 0.750 — on only 8 validation samples; not validated for production.",
      "zh-hans": "2026-09-18 基准中最好的路径：R@5 1.000、MRR 0.817、Top1 0.750——只有 8 条验证样本；未经生产验证。" },
    unavailable: { en: "Not available in PKM yet: GTE runs its own Python code from Hugging Face (trust_remote_code), which PKM does not run, and the L2 reranker stage is a future item.",
      "zh-hans": "PKM 暂不可用：GTE 需要运行来自 Hugging Face 的模型自带 Python 代码（trust_remote_code），PKM 不运行这类代码；L2 重排序阶段是后续事项。" },
    files: {
      "1_Pooling/config.json": { bytes: 190, sha256: "c9bef85e8bbf4b2eab4941b3fb62bd33f88686748b478f2e264d256472d9643b" },
      "config.json": { bytes: 1429, sha256: "711bdc81365fc25d30533cf05b9fdf588e5ba01f18540fbbb1307d787597a313" },
      "model.safetensors": { bytes: 610753338, sha256: "f5a35a10faa54da7717870af1517c9b41e9bd8e3880bc5a8e9363d4c3c63e9b0" },
      "modules.json": { bytes: 349, sha256: "84e40c8e006c9b1d6c122e02cba9b02458120b5fb0c87b746c41e0207cf642cf" },
      "sentence_bert_config.json": { bytes: 55, sha256: "23aa234ef6021d513cdf56947c07aaa6977000d85dcd1fd423f650b3382a39ca" },
      "special_tokens_map.json": { bytes: 964, sha256: "8c785abebea9ae3257b61681b4e6fd8365ceafde980c21970d001e834cf10835" },
      "tokenizer.json": { bytes: 17082756, sha256: "f59925fcb90c92b894cb93e51bb9b4a6105c5c249fe54ce1c704420ac39b81af" },
      "tokenizer_config.json": { bytes: 1149, sha256: "24cebbf2ef20fc317256e03e52ac7b2ca326586f946a8427ecac036332bf0933" },
    },
  },
];

export const catalogBytes = (m: { files: Record<string, FileEntry> }) => Object.values(m.files).reduce((n, f) => n + f.bytes, 0);
