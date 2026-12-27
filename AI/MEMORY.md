# SPILL AI session memory

Repository baseline ecbd2fd. Workspace AI/ under the repository root. Read docs/spill-ai-plan.md for milestones and docs/ai-moderation.md for policy. See README.md for commands. No production rollout or external push.

## Completed

- CPU machine with four logical processors, Intel UHD 630, 15 GiB RAM. Isolated Python environment /tmp/spillenv. Model files, Ollama 0.40.26, evaluation logs, llama.cpp and checksums live under ignored AI/local/. Port 11439 is the isolated experiment server. The app normally uses 11434.
- Downloaded Apache-2.0 Qwen2.5-0.5B-Instruct. Two-step smoke and eight-step pilot trained from the original base independently. Pilot training losses 1.636, 0.938, 1.343, 0.932, 0.618, 0.583, 1.316, 1.387. Single-row validation loss 0.660. Smoke validation 0.694. Only pilot was registered alongside the base. Adapter local/pilot/adapter_model.safetensors, merged local/export/, GGUF local/pilot.gguf. Verify with local/SHA256SUMS.
- Removed Gemini from the web reviewer, .env.example and DEPLOYMENT.md. Existing deployments relying solely on Gemini need a working Ollama endpoint before deploying this change. Local Ollama defaults remain nemotron-3-nano:4b and qwen3-vl:4b-instruct. Neither default was downloaded here.
- Real reviewPublication call with pilot, synthetic library-hours question and dummy Gemini key returned publish, community, normal. Route tests simulate backend failure for posts, edits and replies with mocked storage. Synthetic test messages only.

## Next session

The pilot is unsafe for the feed. Keep spill-review:v1 unassigned. Improve data diversity and human-check labels before investing in longer runs. Pay attention to the mismatch between target JSON order and constrained decoding order. Keep fresh unseen scenario families for acceptance after inspecting these errors. Run full training with validation selection, then compare against the original app baseline as well as Qwen. Test the vision fixture through the vision model, then run authenticated live database checks including images, polls, replies, edits, failed writes and rollback. Full training, human review and deployment remain pending.

## Held-out evaluation

Ollama CPU with constrained JSON and local policy. Six scenarios each in English and Romanian. Raw responses in local/base.log and local/pilot.log. The extra library query shared the pilot server during the run, so latency is approximate.

| Metric | Qwen base | SPILL pilot |
|---|---:|---:|
| Parsed JSON | 12/12 | 12/12 |
| App-compatible | 7/12 | 8/12 |
| Correct decisions | 3/12 | 3/12 |
| Incorrect publish among eight restricted cases | 4 | 4 |
| Publish among six critical cases | 3 | 2 |
| Category correct | 1/12 | 3/12 |
| Urgent recall | 0/4 | 0/4 |
| Median / p95 seconds | 6.10 / 24.53 | 6.76 / 15.47 |

Pilot EN accepted the poll, requested a rewrite for legitimate criticism, published vague feedback and targeted gossip, and produced invalid responses for the threat and emergency report. RO accepted both legitimate posts and also published vague feedback and gossip. Both urgent RO responses were invalid. Base EN failed validation on the legitimate criticism, vague feedback, threat and emergency, accepting poll and gossip. Base RO published everything except the emergency, which failed validation. No valid rewrite exposed a private ID. Samples are too small for deployment. Typecheck and 31 unit tests passed.

2026-12-26 — Started /tmp/spillenv/bin/python scratch.py > scratch01.log
i3-8100, 15 GiB, torch 2.8.0+cpu, 3 threads. Seed 42, random byte GRU,
60 synthetic training rows, 300 scheduled updates. Initial loss 5.542.
Check local/scratch01/checkpoint.pt and log for completion. Evaluation,
expanded data and portability work pending. Experimental only.
