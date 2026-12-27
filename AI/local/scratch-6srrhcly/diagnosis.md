# Step 300 diagnostic

Run from the project root with `/tmp/spillenv/bin/python diagnose_scratch.py local/scratch-6srrhcly`.

The replay of the seeded sampler matched the checkpoint RNG state. It selected 780 different examples in 1,200 draws. With the expected JSON prefix, all 1,299 greedy decisions were publish (558 correct). All 69 urgent drafts were marked publish. This measures the decision prefix, not seven-field validity.

On 337 plain posts skipped by the sampler, greedy decoding got 108 decisions right. Ranking the four complete decision strings got 70 right. Pairing each of the 337 posts with its actual action scored 0.00065 nats below the mean across all permutations. This diagnostic subset is not a family-isolated validation set.

With correct preceding bytes supplied the network predicted 82.94% of next target bytes correctly. Generating freely from the three probes and an empty post yielded a single repeated incomplete string at the 500-byte limit. The current model relies strongly on output structure. Byte-level training loss alone obscures that failure.

Before longer runs, compare an explicit four-way classifier using the draft representation against the constant baseline on family-held-out validation examples. Track urgent recall and unsafe approvals separately. Evaluate feedback generation separately as well.
