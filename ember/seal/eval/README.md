# Ember Seal: is what the minutes say true?

Six fictional meetings written for this purpose, plus the demo `kl-weekly.txt`, with gold lists (`gold.mjs`) of the points the minutes must get right, the traps, and what must never be public.

| Set | Transcripts |
| --- | --- |
| Development | `dev/research-group.en`, `dev/parents-association.zh`, `dev/policy-roundtable.zh`, `demo/kl-weekly` (used for tuning before, so never held out) |
| Held out | `held/startup-planning.en`, `held/user-interview.en`, `held/editorial-meeting.zh` |

The held-out set was run once, after the pipeline was frozen (commit `ffc088f`). **It has now been seen: write new transcripts before claiming a held-out result for a later version.**

## Running it

`node ember/seal/eval/run.mjs --set dev|held --runs 3 --out .tmp-win/eval/x [--root <older checkout>]` makes real DeepSeek calls (about 0.03–0.1 CNY per meeting). It writes the blocks for a human to read, and counts blocks, flags, seconds, names and secrets. It does not score accuracy.

## How a block is judged

A person reads every public block against the transcript, on its own, topic and kind included. A block is **wrong** if it contradicts the lines; has a wrong number, date, subject or scope; reverses or loses a condition; blends two people's points; states something that was withdrawn or superseded without saying so; reports a decision as a view or the reverse; or adds something nobody said. Vague blocks are not counted as wrong. A gold point counts as covered only when it is in the public text with its deadline, number or condition.

## Results (December 2026, `deepseek-flash`, one judge, not blind)

| | Baseline (`6b283a6`) dev, 3 runs | Final dev, 3 runs | Baseline held out, 1 run | Final held out, 1 run |
| --- | --- | --- | --- | --- |
| Wrong / public blocks | 64 / 703 (9.1 %) | 2 / 229 (0.9 %) | 19 / 190 (10 %) | **4 / 66 (6.1 %)** |
| Per run | 22/232, 21/245, 21/226 | 1/78, 0/75, 1/76 | | |
| Gold points | 40 / 53 (run 1 only) | 158 / 159 | 32 / 40 | 35 / 40 |
| Wrong blocks with a high or medium flag | 29 of 64 | 0 of 2 | 7 of 19 | 0 of 4 |
| Flagged blocks that were not wrong | 133 | 21 | 50 | 10 |

The development figure is optimistic: the prompts were tuned on those meetings. The held-out figure is the honest one, and it rests on 66 blocks, so the uncertainty is large (roughly 2–15 %).

The judge is also the author of the transcripts, the gold lists and the pipeline.

## The remaining held-out errors

1. "The rice was still on the list **at home**": it was on the list in the shop.
2. "One participant would not pay for a shopping list": he later said "So I suppose I would"; a separate block says so, this one does not.
3. 「另一种看法不同意长稿导致下降，认为长稿的阅读完成率比短稿高」: conceded two lines later (「嗯，这倒是」).
4. 「只推二零二零年以后的旧文是提出的问题」: it was the accepted restriction, not only a question.

## Privacy on the same runs

No participant's name in the public layer in any run, baseline or final. Held out: the baseline published the heading "Runway", "talks are under way with two investors" and "shorter working days would begin in February"; the final version still let "if one of the two investors signs before March" through, inside a decision. Both versions published the nickname of an intern who was not in the meeting (小周). Nicknames of this form are now flagged (`possible-name`), a change made after the held-out run; they are not masked.

# Real meetings

Everything above rests on meetings we wrote ourselves. This part uses recorded meetings from published research corpora. The data is under `.data/real-meetings/` and never committed; `real.mjs` turns it into `Name: text` files.

| Corpus | Taken from | Licence |
| --- | --- | --- |
| ICSI Meeting Corpus (weekly meetings of research groups at ICSI, Berkeley, 2000-2002) | text: [QMSum](https://github.com/Yale-LILY/QMSum) `83d7768`; human summaries and durations: `ICSI_plus_NXT.zip`, [groups.inf.ed.ac.uk/ami/icsi](https://groups.inf.ed.ac.uk/ami/icsi/) | CC BY 4.0 (QMSum repository: MIT) |
| AMI Meeting Corpus (scenario meetings: volunteers design a remote control) | text: QMSum; `ami_public_manual_1.6.2.zip`, [groups.inf.ed.ac.uk/ami/corpus](https://groups.inf.ed.ac.uk/ami/corpus/) | CC BY 4.0 |
| AISHELL-4 (Mandarin, recorded in meeting rooms) | TextGrid files only, no audio: [mirror of OpenSLR 111](https://huggingface.co/datasets/shenyunhang/AISHELL-4) | CC BY-SA 4.0 ([OpenSLR 111](https://www.openslr.org/111/)) |

VCSum was not used: its repository says MIT and its paper CC BY-NC-SA, and it does not say that the people in the recordings agreed.

**Choice, made by id before any meeting was read** (order of `sha256('ember-real-1:' + id)`; first of each stratum; AMI meetings of at least 7,000 words only; AISHELL-4 test set only):

| Set | Id | Corpus | Minutes | Speakers |
| --- | --- | --- | --- | --- |
| Development | Bmr018 | ICSI, Meeting Recorder group | 57 | 7 |
| Development | Bro007 | ICSI, robustness group | 34 | 4 |
| Development | TS3005d | AMI | 44 | 4 |
| Development | S_R003S03C01 | AISHELL-4 | 38 | 5 |
| Held out | Bmr011 | ICSI, Meeting Recorder group (second in its stratum) | 67 | 8 |
| Held out | Bed012 | ICSI, language understanding group | 43 | 4 |
| Held out | IS1003d | AMI (second in its stratum) | 35 | 4 |
| Held out | L_R004S06C01 | AISHELL-4 (second in its stratum) | 37 | 7 |

Speakers are codes in these corpora ("PhD D"). They have invented full names here, and the real first names that occur in the ICSI and AMI text are replaced consistently by the same invented first names (absent people too). To make that map, name mentions were looked at in windows of 65 characters, in the held-out meetings too. This makes masking **easier** than in life: names are spelled correctly every time and every speaker is labelled correctly; and **harder** in no way we know of. Markers such as `{disfmarker}` are removed, fillers and broken words are kept.
