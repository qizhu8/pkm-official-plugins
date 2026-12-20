/**
 * Known model packages: pinned revision, every file's size and SHA-256, licence. A download or an import of one of
 * these must match exactly; anything else is an unpinned local import (verified against the checksums taken when it
 * was imported).
 */
export interface FileEntry { bytes: number; sha256: string }
export interface CatalogModel {
  id: string; name: string; names: Record<string, string>; repository: string; revision: string;
  licence: string; licenceUrl: string; format: "sentence-transformers"; dimensions: number;
  prompts: { query: string; document: string }; languages: string; files: Record<string, FileEntry>;
}

const e5Shared = {
  licence: "MIT", format: "sentence-transformers" as const, prompts: { query: "query: ", document: "passage: " }, languages: "100+ languages",
};

export const CATALOG: CatalogModel[] = [
  {
    ...e5Shared, id: "multilingual-e5-small", name: "Multilingual E5 Small", names: { "zh-hans": "多语言 E5 Small" },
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
    ...e5Shared, id: "multilingual-e5-base", name: "Multilingual E5 Base", names: { "zh-hans": "多语言 E5 Base" },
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
];

export const catalogBytes = (m: { files: Record<string, FileEntry> }) => Object.values(m.files).reduce((n, f) => n + f.bytes, 0);
