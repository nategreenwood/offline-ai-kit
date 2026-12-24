# offline-ai-kit

A "doomsday kit" for local AI: everything needed to get a useful assistant running on a modest PC or laptop that has **no internet connection**.

The idea is simple. While you are online, you *pack* a portable folder: a model runtime installer, a few carefully chosen model files and a manifest of checksums. Later, on a machine that is offline, you *install* from that folder, verify every file and start chatting, with no account, no cloud and no telemetry.

```
   ONLINE (once)                                 OFFLINE (any time)
 ┌──────────────────┐   USB stick / drive   ┌──────────────────────────┐
 │ pack script      │ ────────────────────► │ install script           │
 │  - runtime setup │                       │  - verify SHA-256        │
 │  - GGUF models   │                       │  - install runtime       │
 │  - manifest.json │                       │  - import models, test   │
 └──────────────────┘                       └────────────┬─────────────┘
                                                         ▼
                                              local chat UI ◄─► Ollama
```

## Status

Early days. The roadmap below is built one pull request at a time.

- [x] Scaffold: README, hardware tiers, TypeScript toolchain, CI
- [ ] Hardware probe: detect RAM, CPU and GPU, then recommend a tier
- [ ] Model catalogue: curated open-weight models with size, quantization, licence and checksum
- [ ] Pack-while-online script
- [ ] Install-while-offline script
- [ ] Offline chat web UI (no CDN)
- [ ] Offline knowledge pack (local RAG)
- [ ] Field guide: troubleshooting and speed tuning

## Hardware tiers

What you can expect to run, by system RAM, at Q4_K_M quantization. The numbers are the largest model (in billions of parameters, "B") that still runs at a usable speed; smaller models run faster.

| Tier | RAM | CPU only | With a GPU | Default context |
|---|---|---|---|---|
| `8gb` | 8–15 GB | up to ~4B | ~8B with ≥ 6 GB VRAM | 4K tokens |
| `16gb` | 16–31 GB | up to ~8B | ~14B with ≥ 8 GB VRAM | 8K tokens |
| `32gb` | 32 GB + | up to ~14B | ~32B with ≥ 12 GB VRAM | 8K (16K with GPU) |

Operating systems report slightly less RAM than is installed (Windows shows about 15.8 GB on a 16 GB machine), so tier matching allows 1 GB of slack.

Below 8 GB RAM, local chat models are too slow or too small to be worth it, so the kit doesn't target those machines.

The table lives in code in [`src/tiers.ts`](src/tiers.ts), and the hardware probe will use it, so if you change one, change the other.

**Rules of thumb behind the numbers**

- A model file at Q4_K_M takes about **0.6 GB per billion parameters**: a 7B model is roughly 4–5 GB.
- The runtime needs extra memory on top of the file for the **KV cache**, which grows with the context window.
- On CPU, speed is limited mostly by **memory bandwidth**, not core count. Expect a few tokens per second for an 8B model on a typical laptop.
- A GPU helps only if most of the model fits in its VRAM. Layers that don't fit run on the CPU, which slows everything down.

## What "open-weight" means

A trained model is two things: the **code** that runs it (the architecture) and the **weights**, billions of numbers learned in training. An *open-weight* model publishes its weights so you can download and run them yourself.

That is not the same as *open source*. Open-weight releases usually do **not** include the training data or the full training recipe, and their licences range from fully permissive to quite restrictive. "You can download it" doesn't mean "you can do anything with it".

Weights come in a few file formats. This kit uses **GGUF**, the single-file format used by llama.cpp and Ollama, because it bundles the weights, the tokenizer and the metadata, and supports quantization (storing weights at 4–8 bits instead of 16) so models fit in ordinary RAM.

## Licence basics

Every model in the [catalogue](#model-catalogue) lists its licence. The common families are:

- **Permissive (Apache 2.0, MIT):** use, modify and redistribute, including commercially. Keep the licence notice.
- **Custom "community" licences:** some vendors publish their own terms, often with an acceptable-use policy and sometimes with conditions on very large commercial users or on naming derived models. Read them before you redistribute a model, for example on a USB stick you hand to someone else.
- **Non-commercial or research-only:** fine for personal learning, not for products.

Packing a model into a kit to give away is *redistribution*, so the pack script will copy each model's licence file next to the model.

This repository is under the [PolyForm Noncommercial 1.0.0](LICENSE.md) licence. You can use, copy and change it for personal, educational, research or charity use, but not for any commercial purpose, which includes selling it. That covers the scripts and docs here, not the models: each model keeps its own licence.

## Model catalogue

[`catalogue/models.json`](catalogue/models.json) lists the models the kit can pack. Each entry records the exact file, its size, its licence and its SHA-256.

| Id | Role | File size | Quant |
|---|---|---|---|
| `granite-4.2-3b` | chat | 2.2 GB | Q4_K_M |
| `qwen3.5-4b` | chat | 3.0 GB | Q4_K_M |
| `granite-4.2-8b` | chat | 5.3 GB | Q4_K_M |
| `gemma-4-12b` | chat | 7.0 GB | Q4_0 |
| `qwen3.8-27b` | chat | 19.4 GB | Q4_K_M |
| `qwen2.5-coder-1.5b` | code | 1.1 GB | Q4_K_M |
| `qwen2.5-coder-7b` | code | 4.7 GB | Q4_K_M |
| `qwen2.5-coder-14b` | code | 9.0 GB | Q4_K_M |
| `nomic-embed-text-v1.5` | embedding | 0.1 GB | Q8_0 |
| `qwen3-embedding-0.6b` | embedding | 0.6 GB | Q8_0 |

The largest model that fits each hardware tier:

| Tier | Chat, CPU only | Chat, with a GPU | Code, CPU only | Code, with a GPU |
|---|---|---|---|---|
| `8gb` | `qwen3.5-4b` | `granite-4.2-8b` | `qwen2.5-coder-1.5b` | `qwen2.5-coder-7b` |
| `16gb` | `granite-4.2-8b` | `gemma-4-12b` | `qwen2.5-coder-7b` | `qwen2.5-coder-14b` |
| `32gb` | `gemma-4-12b` | `qwen3.8-27b` | `qwen2.5-coder-14b` | `qwen2.5-coder-14b` |

Embedding models turn text into vectors for search. They are small enough for every tier.

**What gets in:** a GGUF published by the model's maker or by ggml-org (the llama.cpp project), as a single file, under a licence that allows redistribution. That last rule is why Qwen2.5 Coder 3B is missing: unlike the 1.5B, 7B and 14B, it has a research licence.

**To add or update a model**, copy the commit hash, size and SHA-256 from its Hugging Face page, then run:

```bash
npm run check               # offline: checks the file against models.schema.json
npm run catalogue:verify    # online: compares each entry with Hugging Face
```

`catalogue:verify` reads only metadata and downloads no models. CI doesn't run it, so a Hugging Face outage can't block a pull request. It allows `paramsB` to be 25% off, because publishers round their model names. It doesn't check an embedding model's `dimensions`: take that from the original model's `config.json`.

## Development

Requires Node.js 24 or later.

```bash
npm ci            # install dev dependencies from the lockfile
npm run check     # type check + unit tests
```

CI runs the same checks on every pull request. It never downloads models: anything that needs real model files stays a local, opt-in step.
