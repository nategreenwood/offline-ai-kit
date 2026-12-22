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
- [x] Hardware probe: detect RAM, CPU and GPU, then recommend a tier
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

Operating systems report slightly less RAM than is installed (Windows shows about 15.8 GB on a 16 GB machine), so tier matching allows 1 GB of slack. Graphics cards do the same on a smaller scale (a 12 GB RTX 5070 reports 11.94 GB), so VRAM gets 0.25 GB.

Below 8 GB RAM, local chat models are too slow or too small to be worth it, so the kit doesn't target those machines.

The table lives in code in [`src/tiers.ts`](src/tiers.ts), and the hardware probe uses it, so if you change one, change the other.

**Rules of thumb behind the numbers**

- A model file at Q4_K_M takes about **0.6 GB per billion parameters**: a 7B model is roughly 4–5 GB.
- The runtime needs extra memory on top of the file for the **KV cache**, which grows with the context window.
- On CPU, speed is limited mostly by **memory bandwidth**, not core count. Expect a few tokens per second for an 8B model on a typical laptop.
- A GPU helps only if most of the model fits in its VRAM. Layers that don't fit run on the CPU, which slows everything down.

## Hardware probe

Find out what your machine can run:

```bash
node src/cli.ts           # readable report
node src/cli.ts --json    # the same data, for scripts
```

It has no dependencies and needs no internet: Node.js 24.12 or later runs the TypeScript files directly, so you don't need `npm ci` first. Example output:

```
This machine
  RAM         31.5 GB
  CPU         Intel(R) Core(TM) Ultra 7 265KF, 20 threads
  GPU         NVIDIA GeForce RTX 5070, 11.9 GB VRAM

Recommendation (tier 32gb)
  Runtime     ollama, cuda backend
  Start with  ~14B at Q4_K_M (8.0 GB of weights), 16K context, all on the GPU
  Stretch     ~32B at Q4_K_M (18.2 GB of weights), 16K context, about 39% on the GPU; expect it to be slow
```

- **Start with** is the largest model, up to the tier's limit, that fits entirely in GPU memory, at the best quantization that fits. Without a suitable GPU, it's the tier's CPU limit at Q4_K_M.
- **Stretch** is the tier's limit when that is bigger. Part of it runs on the CPU, so it's slower.

| System | GPU memory is read from |
|---|---|
| NVIDIA (Windows, Linux) | `nvidia-smi` |
| Other GPUs on Windows | the display driver's registry key |
| AMD on Linux | `/sys/class/drm/card*/device/mem_info_vram_total` |
| Apple Silicon | not read: the GPU shares system RAM, so the CPU-only sizes apply |

Known gaps: Intel GPUs on Linux and NVIDIA machines with unified memory (such as DGX Spark) aren't detected, several GPUs aren't added together, and the memory figures are estimates (weights + KV cache + 0.75 GB of overhead), not measurements. The probe doesn't check that your GPU driver is recent enough for Ollama; see its [hardware support page](https://docs.ollama.com/gpu).

## What "open-weight" means

A trained model is two things: the **code** that runs it (the architecture) and the **weights**, billions of numbers learned in training. An *open-weight* model publishes its weights so you can download and run them yourself.

That is not the same as *open source*. Open-weight releases usually do **not** include the training data or the full training recipe, and their licences range from fully permissive to quite restrictive. "You can download it" doesn't mean "you can do anything with it".

Weights come in a few file formats. This kit uses **GGUF**, the single-file format used by llama.cpp and Ollama, because it bundles the weights, the tokenizer and the metadata, and supports quantization (storing weights at 4–8 bits instead of 16) so models fit in ordinary RAM.

## Licence basics

Every model in the catalogue will list its licence. The common families are:

- **Permissive (Apache 2.0, MIT):** use, modify and redistribute, including commercially. Keep the licence notice.
- **Custom "community" licences:** some vendors publish their own terms, often with an acceptable-use policy and sometimes with conditions on very large commercial users or on naming derived models. Read them before you redistribute a model, for example on a USB stick you hand to someone else.
- **Non-commercial or research-only:** fine for personal learning, not for products.

Packing a model into a kit to give away is *redistribution*, so the pack script will copy each model's licence file next to the model.

This repository is under the [PolyForm Noncommercial 1.0.0](LICENSE.md) licence. You can use, copy and change it for personal, educational, research or charity use, but not for any commercial purpose, which includes selling it. That covers the scripts and docs here, not the models: each model keeps its own licence.

## Development

Requires Node.js 24.12 or later.

```bash
npm ci            # install dev dependencies from the lockfile
npm run check     # type check + unit tests
```

CI runs the same checks on every pull request. It never downloads models: anything that needs real model files stays a local, opt-in step.
