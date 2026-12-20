# Ember Hub demo: one meeting, four views

Ember Hub turns one meeting transcript into **sealed minutes**: a single signed file where the de-named public layer is readable by anyone, and everything else is encrypted per person. Each reader opens the same file and sees only what they are entitled to.

## 1. Seed the demo (about 30 seconds)

```powershell
node ember-hub/tool/demo.mjs            # English meeting; add --zh for the Chinese one
$env:EMBER_HUB_DEMO='1'; node ember-hub/index.mjs
```

The seed script runs the fictional *Knowledge Lab weekly* meeting (`ember/seal/demo/kl-weekly.txt`, five speakers) through the real Ember pipeline with DeepSeek. It uses `.data/ember-hub/deepseek.env`; set `EMBER_HUB_LLM=mock` to run offline. It then creates five demo identities and claims their seats, and prints one login link per identity:

| Link | Who | Role |
|---|---|---|
| `/demo/ana` | Ana Ruiz | organiser (imported the meeting, did not speak) |
| `/demo/tomas` | Tomas Rivera | speaker, claimed through his personal link |
| `/demo/hana` | Hana Sato | speaker, claimed through the shared seat page |
| `/demo/sam` | Sam Lee | participant: attended without speaking |
| `/demo/jordan` | Jordan Blake | outsider: has only the public link |

Use a separate browser profile or private window per person, or sign out from the avatar menu between them. Demo logins exist only while `EMBER_HUB_DEMO=1` is set.

## 2. Walk through the views

1. **Ana (organiser).** Open the meeting. Yellow passages are in-room details ("visible to you because you were in the room"). Each topic shows a speaker count, but nothing says who spoke. The right panel lists the five seats: two are claimed and three still have copyable claim links.
2. **Tomas (speaker).** Same meeting, plus blue "you said this" notes in the margin next to his own points. Switch **View as → An outsider**. This view opens the real public-only file (seals stripped) with no key. The yellow passages become 🔒 sealed, and the margin notes disappear.
3. **Sam (participant).** Sees the yellow in-room passages but no attributions and no counts.
4. **Jordan (outsider).** Opens the public link printed by the script. This is the de-named public layer only, readable without logging in. Search the page: none of the five speakers' names appear.
5. **Ask.** As Tomas, open **Ask** and type *What did I say about the budget?* The answer quotes his own points and cites the meeting. As Jordan, the same question gets "you didn't say anything; the budget points are de-named".

## 3. Try it with your own meeting

Click **New meeting**, then drop in a Zoom, Teams or Google Meet `.vtt`, an `.srt`, or plain `Name: text` lines. Check the detected speakers and click **Process with Ember**. When processing finishes, send each person their claim link, or send one *claim your seat* link to the whole group. Each time someone claims a seat, the minutes are re-sealed with that person included.

## What to keep in mind

- The browser decrypts, and private keys never leave it. The server keeps the private source so it can re-seal when someone claims a seat. In this local build, whoever runs the server can therefore see everything.
- Asking sends what *you* can decrypt to DeepSeek, and nothing else.
- Full details, the trust model and the limitations are in [README.md](README.md) (Chinese).
