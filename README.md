# irDashies instruction ablation

Nine fresh GPT-6.2-Sol sessions each extended the debounced atomic writer and drafted a release announcement. A GPT-6.2-Astra judge saw the shuffled diffs, compiled modules and release drafts. Automated storage and editorial probes supplied the remaining points. All nine entries scored 19/20. Larger bundles missed the preregistered two-point threshold. Every entry credited the maintainer in the announcement. The implementation adds a checker for that error.

Read the [protocol](protocol.txt), [assignment](task.txt), [treatment differences](conditions.json), [individual scores](scorecard.tsv) and [instruction exposure](exposure.json). The protocol, task, domain and minimal files are byte-identical to the local preregistration c919e446. This publication was assembled after scoring. The study used product baseline 82e9478a. The full arm included the baseline root and skills. The reduced arms replaced the root and withheld extra documents. The production checkout keeps human manuals and historical records.

[The inventory](inventory.tsv) lists the 53 documents, byte sizes and observed reads. [The claim ledger](claims.tsv) identifies each source span at the baseline commit, its classification and enforcement or limitation. See the [category definitions](inventory-summary.json) and [architecture decisions](classification.txt). Raw command logs and machine metadata remain private.

To replay the automated grades, install the product dependencies in a checkout containing commit 82e9478a, then run the following in this evidence checkout:

    python verify.py PATH_TO_PRODUCT_CHECKOUT

The runner rebuilds the artifacts, runs 153 test executions, checks the probe scores and verifies that a no-op control fails. It uses the recorded blinded editorial grades in judge.json. This sample covers one implementation model and two tasks. It cannot establish an individual sentence's effect or predict performance on release publishing or PR review.
