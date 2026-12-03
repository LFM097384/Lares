# Try Ember: a one-page guide

Ember (炉灵 in Chinese) is an AI participant that sits in a video meeting. It follows a rule inspired by the
Chatham House Rule. The rule is our own, unofficial, and not affiliated with Chatham House: **what is said in the
meeting may be shared, but not who said it.** Ember transcribes what people say, removes names and affiliations
before anything is kept, answers questions about the discussion in the meeting chat, and drafts minutes that carry
no names. It does not record audio or video.

This is a self-hosted **test server**. Please don't use it for confidential meetings.

## 1. Open the page

**https://107-173-80-39.sslip.io/ember/**

If you were sent a link ending in `?code=…`, open that instead and the invite code is filled in for you. Otherwise
paste the code into **Invite code**. The certificate is a normal Let's Encrypt one, so you should see no browser
warning.

## 2. Start a meeting

1. Leave **Meeting language** on **English**.
2. Leave **Add a demo speaker** ticked if you are trying this alone. A simulated participant called
   "Demo Speaker" joins once you are in the room and reads a short **fictional** meeting snippet (about 50 seconds).
   It covers a project called "Project Lantern", a deadline, a budget figure and one disagreement, then mutes itself.
3. Optionally type your display name.
4. Click **Start a meeting with Ember**. The meeting opens in a new tab in a fresh random room, and Ember is
   already joining. Allow microphone access in that tab. The landing page stays open as a **status panel**: it shows
   whether Ember has joined, whether it is transcribing, when the last transcript arrived, and what the Demo Speaker
   is doing. It also has a **Make Ember leave** button.

To bring Ember into a room that already exists on this server, use **Invite Ember** with the room name or link.

## 3. In the meeting

- **Ember** appears in the participant list and posts an announcement in the chat (open the chat panel). The
  announcement explains the rule and the commands.
- Talk normally, or let the Demo Speaker read its snippet. Transcription lags speech by a few seconds.
- Ask questions in the **chat** (not by voice). Type `@Ember` followed by your question. Some to try:
  - `@Ember what is the budget?`
  - `@Ember what is the deadline?`
  - `@Ember what was the disagreement about?`
  - `@Ember who said the agency would cost too much?` (it should decline to say who)

  Answers appear in the public chat, without names.
- `@Ember minutes`: Ember sends you a draft of the minutes privately. `@Ember approve D1` publishes it in the chat;
  one approval is enough on this test setup.
- `@Ember end`: Ember posts a short receipt, leaves, and wipes the in-meeting record. Only the first person who
  joined (the convener, normally you) can end the meeting. Otherwise use **Make Ember leave** on the landing page.
  If you just close the tab, the Demo Speaker leaves about 90 seconds later and Ember about 2 minutes after
  the room is empty.
- `@Ember help` lists all commands.

## What to expect

- Ember says nothing unless someone addresses it.
- Answers and minutes refer to the discussion ("it was argued that…", "participants agreed…"), never to people.
- The Demo Speaker reads the snippet once. Ask about the budget about 10 seconds after it finishes.

## Known limitations

- **Speech recognition** is the small *base* whisper model, running on CPU only on a 4-core server. Expect a few
  seconds of delay and the odd misheard word, especially for names and numbers.
- **Testing on this server is simulated only**: synthetic voices and scripted participants. It has not yet been
  tested here in a real meeting with several people talking over each other.
- **Consent is temporarily switched off** for testing. Normally each person opts in before they are transcribed.
  For now, everyone in the room is transcribed once Ember is present, and the announcement says so.
- Jitsi display names are not verified. Approvals are counted per connection, not per verified person.
- It is a **self-hosted test server** with no meeting authentication. Anyone who knows a room name can join that
  room, though inviting Ember needs the code. At most 2 meetings with Ember can run at once (3 processes including a
  demo speaker), and a meeting lasts at most 3 hours.
- The answers and minutes are written by DeepSeek, a hosted LLM, which only sees the de-named text.
