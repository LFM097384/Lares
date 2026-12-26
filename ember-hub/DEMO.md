# Ember Hub demo: one meeting, five readers

One transcript becomes one set of **sealed minutes**: a single signed file whose public part anyone can read, while the rest is encrypted per person. Everyone opens the same file and sees only what is theirs.

## 1. Seed the demo (about 40 seconds)

```powershell
node ember-hub/tool/demo.mjs --start    # English meeting; add --zh for the Chinese one
```

The script runs the fictional *Knowledge Lab weekly* (`ember/seal/demo/kl-weekly.txt`, five speakers) through the real pipeline with DeepSeek (key in `.data/ember-hub/deepseek.env`; `EMBER_HUB_LLM=mock` runs offline, with poor text). It publishes the draft **without anyone reading it over**, which is fine for a demo and wrong for a real meeting, then prints one link per role:

| Link | Who | What they see |
|---|---|---|
| `/demo/ana` | Ana Ruiz, organiser, did not speak | everything that stayed in the room, and how many people spoke per topic |
| `/v/…#k=…` | Tomas Rivera and Hana Sato, spoke | the same passages, plus “You said this” on their own points |
| `/v/…#k=…` | Sam Lee, was there, did not speak | the passages, no marks |
| `/p/…` | anyone else | the public part, with wax over the rest |

Open each in its own private window. `/demo/ana` works only while demo mode is on.

## 2. Walk through it

1. **Ana.** Open the meeting, then *Change the text*. This is the review: select a point to see the lines it came from, drag over a few words and choose *Seal the selection*, undo it. Switch to *Preview by person* and go through the names: the preview is sealed in the browser and opened with that person’s key.
2. **Everyone’s links.** Copy a message for one person. Remove someone, publish again, and reload that person’s page: only the public part is left.
3. **Tomas.** His link opens without an account, and the key disappears from the address bar. Choose *Keep it in this browser*, then *Ask about this meeting*: “What did I say about the budget?”
4. **The public link.** Search the page: none of the speakers’ names is there.

## 3. Your own meeting

*New meeting*, drop in a `.vtt`, an `.srt` or “Name: text” lines, say which one is you, wait about half a minute, read it over, publish.

## Keep in mind

- On localhost the links work only on this computer. The share page says so.
- A personal link is a key: whoever has it reads that person’s copy.
- The organiser supplies the transcript and makes the links, so the organiser can open every copy. The server sees plain text while it processes and publishes.
- The trust model and the limits are in [README.md](README.md) (Chinese).
