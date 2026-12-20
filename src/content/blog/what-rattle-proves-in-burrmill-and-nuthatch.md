---
title: "What Rattle proves in Burrmill, and what it only tests in Nuthatch"
date: "2026-12-20"
description: "Nuthatch is a local onchain indexer. Its SQL engine, Burrmill, has an exact-integer crate that Rattle proves can't panic, run forever or hit undefined behavior. Nuthatch's fetch-window code builds with Rattle too, but only as a parity test. What is proved, what is tested, and what is not done."
author: "cargopete"
tags: ["nuthatch", "burrmill", "rattle", "formal-verification", "rust"]
draft: false
---

Nuthatch is a local onchain indexer: it pulls chain data to your machine and lets you query it there. I built it. Workers wrote much of the code, and I read it and decide what ships.

Two pieces build with Rattle. One is proved, one is only tested.

## Proved: Burrmill's integer kernel

Burrmill, Nuthatch's SQL engine, keeps its checked integer maths in `burrmill-arith`, a no_std crate. Cargo builds it. Rattle builds the same source marked total and proves it can't panic, can't run forever and has no undefined behavior. That is [burrmill PR #629](https://github.com/nuthatch-org/burrmill/pull/629).

As a negative control I swapped `checked_mul` for a plain `a * b`, and the proof failed.

Not proved: that it refuses at exactly the right moment.

## Tested: Nuthatch's window code

The fetch window arithmetic is a separate crate in [nuthatch PR #3401](https://github.com/nuthatch-org/nuthatch/pull/3401). Cargo and Rattle both build it and match on 12,369 test cases. That is parity testing, no proof.

## Where it stands

Nuthatch pins Burrmill v0.5.3, which predates the proved crate. Cargo still builds the binary you install.

As far as we know, Nuthatch is the first blockchain indexer with any code built by Rattle. I found no other on GitHub.
