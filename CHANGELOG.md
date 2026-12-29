# Changelog

All notable changes to this project will be documented in this file.

## [0.2.127] - 2026-12-29

<!-- USER-EDITABLE SECTION START -->
Your card no longer calls a piercloud up to date on a check that never answered. It says the version you run and the last good backup, and says nothing about being current; where the check did answer, the claim stands and is dated by that check's own instant instead of the minute the page was opened. It is the sentence a person decides from, so it is said only when the piercloud's own record holds the answer.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- A verdict is said only when a finished check says it (closes #756)


## [0.2.126] - 2026-12-29

<!-- USER-EDITABLE SECTION START -->
The update window and the restart are chosen on your piercloud's own update page. The buttons for them on the Updates
page and the home card open that page, and the card still says which window is set and when a restart is due.

The Updates card dates the piercloud's own check by the look it really made, not by the minute the page was opened. The
system-package line says that a pass missed while the piercloud was off or asleep runs once it is back on, and it takes
"today" or "tomorrow" from the timer's own next run. The provider's install link names the product page. The line about the last restart says that it is the one for packages.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- The system-package line says a pass missed while off or asleep runs on return (closes #743)
- The package pass line takes its day from the timer next run, so an open window says today (closes #745)
- The provider's install link names the product page (closes #741)
- The check line dates the look the piercloud recorded, never the write of its document (closes #747)
- The Updates page's window and restart buttons open the update page (closes #749)
- The card's restart line says which restart it means: the last one for packages (closes #754)


## [0.2.125] - 2026-12-29

<!-- USER-EDITABLE SECTION START -->
bb needs the model relay for nothing any more. On a piercloud where it is switched off, "Keep cache warm" is read and
saved at the secrets broker, and Claude, ChatGPT and Copilot sign-ins go to the secret gate by themselves, with no
setting to lay first. A sign-in stays at the door it was started at, also when the relay is switched off meanwhile.
Where the relay is still on, nothing changes.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- bb keeps the cache switch and signs people in without the model relay (closes #736)


## [0.2.124] - 2026-12-28

<!-- USER-EDITABLE SECTION START -->
Every past time on the piercloud's cards says how long ago it was: "5 min ago", "2h ago", "3d ago", then the day. A tap
shows the same moment in UTC, and another tap goes back. Before, a card showed the reader's own clock, so two people
looking at one card read two times. A moment still to come stays on the reader's clock.

The Updates card names the update a restart is for.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- The Updates card names the update a restart is for (closes #730)
- The cards say how long ago, and a tap says it in UTC (closes #732)


## [0.2.123] - 2026-12-28

<!-- USER-EDITABLE SECTION START -->
Sign out and Switch account work when bb is at home-bb.<alias>. A piercloud can open Pi Roam at home and bb at
home-bb. There, bb didn't know the sign-in's address: Sign out ended only bb's own session, and the page was signed in
again at once, without a word. Now both lead to the sign-in's own question, as they do when bb is at home.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- Sign out works at home-bb too: whoami names the sign-in server there (closes #726)



## [0.2.122] - 2026-12-25

<!-- USER-EDITABLE SECTION START -->
A question an agent in Pi Roam asks now stands above bb's message box instead of over it. Before, on a phone-shaped
window, the "An agent in Pi Roam asks" card lay on the message box: a tap at the box's own place landed on the card,
the box stayed empty, and a person could not type a word until they answered a question that can wait. The card is
read above the box now, on Home and in a chat, and answered or put away there without touching the box. One card is
drawn at a time and it says how many questions wait after it, because a second card's buttons were off a phone's
screen. On the pages with no message box (Settings, a panel) the card keeps its place in the corner, where it covers
nothing. "Later", and the sentence a press leaves, are the page's: a question put away on Home stays put away there
when a chat opens.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- The other apps' question card stands above the message box, and the corner box stays for the pages without one (closes #721)



## [0.2.121] - 2026-12-25

<!-- USER-EDITABLE SECTION START -->
Agents' access to your computer is held only by the page that opened it. Before, an old tab whose access was
already stopped, or a copy of the tab, could keep a newer access open after you closed the page it came from. It
now ends two minutes after that page closes, and at the latest after the 1 or 8 hours you chose. Every other page
says "It also ends when the page that opened it closes", and a page whose access is over says so.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- Agents' access to a computer is held only by the tab that opened it (closes #717)


## [0.2.120] - 2026-12-25

<!-- USER-EDITABLE SECTION START -->
Settings › Updates now draws the press the update page draws. Where an update has stopped and your piercloud
can be tried again, the sentence that says you can still try it yourself carries the same control, in the same
words, as a link to your piercloud's own page — the one whose passkey takes it. A piercloud whose page reads an
older plugin, a release that was withdrawn, a newer one offered, and a run under way all draw exactly what they
drew before: no button, no empty row. And a page you open asks your piercloud itself, so a version its console
offered seconds earlier is drawn at once instead of up to half a minute later.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- A push that publishes no release is not a red run (closes #709)
- The release route publishes the story's one press beside its sentences (closes #711)
- A page that opens asks the console itself (closes #713)

### 📚 Documentation

- V0.2.119's live-proof rows, the own providers the card leaves out and the release's four assets (closes #707)


## [0.2.119] - 2026-12-25

<!-- USER-EDITABLE SECTION START -->
On a piercloud that keeps its keys in its own secret gate, the Model key page stops drawing what it cannot
do: the sentence about Secrets is one link, the grey lines no longer offer a form, and a sign-in this
window cannot start says so in one line. The Updates card's check line reads "Checked for a new piercloud
version at 05:28", so a clock cannot be read as a version number. And the Accounts card says why a
provider you added yourself cannot be used — its name and the reason, with nothing to press — where it
used to leave it out of the list.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- With the keys in Secrets, the sentence is one link, the grey lines stop promising, and a sign-in has a way out (closes #695)
- The check line says "at 05:28", so a clock cannot be read as a version (closes #701)
- A provider the person added that can't be used says why (closes #703)

### 📚 Documentation

- The start wait's live proof and v0.2.118's four assets (closes #699)


## [0.2.118] - 2026-12-25

<!-- USER-EDITABLE SECTION START -->
A chat's first message is no longer lost on a piercloud whose agent is still coming: the chat says in
one line that the agent is still starting and that the message goes out by itself when it is up, the
message is sent by itself the moment the agent answers, once, and an answer follows without anyone
pressing anything. If the agent does not come up, the chat says the message is kept and offers Resend,
and it no longer names a restart over a piercloud that was only starting.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- A chat's first message waits for the agent, and a start is not a failure (closes #689)


## [0.2.117] - 2026-12-25

<!-- USER-EDITABLE SECTION START -->
Where your piercloud keeps its keys in its own secret gate, the Model key card says where a key is set
now, and the Accounts card lists the accounts from the gate instead of the model relay: each account
keeps its kind, its nickname and its state, a key that is not in use reads "Not in use yet", and the
sentence points at Secrets to add, replace or remove one. No button on those cards reaches the model
relay any more: the form that pasted a key is gone and what cannot save is not drawn, while a sign-in
still works wherever the gate keeps the sign-ins. Where the switch is not there, the cards are as they
were, save that a list which does not answer leaves the model walk out.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- The model key and accounts cards read the secret gate where the piercloud has no model relay (closes #687)
- updates card: the window's lines name the version they are about (closes #685)
- The Accounts card draws no form that cannot save where the keys live in Secrets (closes #693)


## [0.2.116] - 2026-12-25

<!-- USER-EDITABLE SECTION START -->
The Updates card stops naming a day for a check that is minutes old: under twelve hours it draws the
clock alone ("Checked for a new piercloud version 23:27 (37 minutes ago)") and keeps the day word
("yesterday at", "on 24 Dec 2026 at") for a check older than that. The console's card and the
piercloud's own updates page now say it the same way.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- The check under twelve hours names its clock, not a day word (closes #680)
- bb takes its sign-in from the piercloud's own secret gate, where the piercloud says so (closes #679); off in this release, and its piercloud's half is pc-tenant #7518


## [0.2.115] - 2026-12-24

<!-- USER-EDITABLE SECTION START -->
The Certificates and names tab says one calm sentence for all the addresses that have your
piercloud's own certificate, with the link to get it, where it drew the same alarm for each of them.
A certificate log that could not be read is named once, with the reason in plain words. The line about
a subscribe link that never came is gone.
<!-- USER-EDITABLE SECTION END -->


## [0.2.114] - 2026-12-24

<!-- USER-EDITABLE SECTION START -->
An agent whose model keeps failing goes on with the next model of its own file, and its chat in bb
stays one turn: a line says which model took over, the answer follows, and the chat that started it
hears once how it ended. This needs a piercloud whose agent service has the same change.
One message can reach several agents at once with a pattern such as `voice-*`; this too needs the
agent service's half, and without it the message is refused in words. A message to a chat that is
working joins its turn. In a bb marked as shared, an agent can only message its own chat's tree.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- A pattern reaches several agents, and a message to a running agent joins its turn (closes #671) ([#672](https://github.com/piercloud-net/bb-plugin-pc-agentd/pull/672))


## [0.2.113] - 2026-12-24

<!-- USER-EDITABLE SECTION START -->
Only the owner answers another app's question: an approval that reaches your piercloud from
another app is accepted for the owner alone, and its record names the account that answered.
A new piercloud's setup guide no longer claims the agent is ready before a model key works, and
Settings says the missing key once instead of twice. The Updates card no longer prints the
Security updates heading over an empty line: when nothing is waiting it says so.
v0.2.112 was tagged with no files attached and is left as it is; this is the release that carries
the files.
<!-- USER-EDITABLE SECTION END -->


## [0.2.112] - 2026-12-24

<!-- USER-EDITABLE SECTION START -->
The agent row in bb's setup guide says Ready only when a model key really works: it used to say
it on a brand-new piercloud with no key, where the agent could not answer a turn. When there is
no key, the guide no longer claims the agent is ready, and Settings says the missing key once
instead of twice.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- The missing key is said once, not twice (closes #651)
- Ready only when a key really works, not because the plugin is installed (closes #653)
- The artifacts job takes the newest release, and refuses one whose tag is not this commit (closes #657)


## [0.2.111] - 2026-12-24

<!-- USER-EDITABLE SECTION START -->
Settings > Updates no longer explains how its check is made: it says what you can do with it. Your piercloud checks once an hour, the page says when it last refreshed, and a new version is one your piercloud installs from a release. Where the first line used to end in one of eight reasons our own check had failed, it says one sentence instead. An agent you start in bb that your piercloud runs as a fork of another chat stays in that chat: its watch, its place in bb and every message you send afterwards follow it to the conversation it runs in, including when the first answer never arrived.
<!-- USER-EDITABLE SECTION END -->


## [0.2.110] - 2026-12-24

<!-- USER-EDITABLE SECTION START -->
The times on the Updates card are now on your own clock, and the card says once which time zone that is. The update window keeps your piercloud's time zone, and names it when yours is different. Settings > Updates shows everything your piercloud says about its last update, up to six sentences: whether you need to do anything, when it tries again, and when the last good backup was. It used to stop after two. On the Accounts page, the second line of an account says whether it spends a subscription or pays per use, where your piercloud knows it.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- The second line says which wallet a call spends (closes #639) ([#640](https://github.com/piercloud-net/bb-plugin-pc-agentd/pull/640))


## [0.2.109] - 2026-12-24

<!-- USER-EDITABLE SECTION START -->
An agent you start in bb now runs on the model and the thinking level its own type's file names, and every later turn of that chat uses them too; the chat shows you which ones it is on. The message that starts it carries the id of the call that made the agent, and the chat that asked for it, so your piercloud can tell which run is speaking. When your piercloud cannot read that, or bb cannot name the chat that asked, the turn stops with a sentence instead of running with no limits. An agent still waiting in the queue keeps all of this. On a piercloud that does not carry its own half yet, nothing changes: an agent starts exactly as it did before.
<!-- USER-EDITABLE SECTION END -->


## [0.2.108] - 2026-12-24

<!-- USER-EDITABLE SECTION START -->
Installing a package your agent asks for no longer goes through a command of the plugin's own: the press asks the agent's own door, the card shows the package's name, version and fingerprint, so the install is the one you read, and the line under the message says what came of it — installed, declined, refused with the door's own reason, too big, or that the door was down. A patch run that started and did not finish is no longer announced as a run still to come: the Updates card says "Today's try didn't finish" — or names the day it happened on — and then the next run it will really get.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- A try that failed is not a run still to come (closes #6798)


## [0.2.107] - 2026-12-24

<!-- USER-EDITABLE SECTION START -->
The update page now dates the pass that actually installs packages, not the one that only downloads them, and says so when a pass found nothing to install. It names the next run only when your piercloud will really start it, and says plainly when automatic installs are turned off.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- The last patch run is the install pass, and the waiting count names the next one (closes #623)


## [0.2.106] - 2026-12-24

<!-- USER-EDITABLE SECTION START -->
A machine your piercloud stores no name for is called what it is in the Machines page, "Your computer" or "Your server", never the long id nobody recognises. And a chat no longer shows an error, or answers a message you never sent, when bb restarts while your agent is working: it picks the run up once and goes on.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- A machine with no name is called what it is, never by its id (closes #613) ([#619](https://github.com/piercloud-net/bb-plugin-pc-agentd/pull/619))
- The wake bb makes for a live run is answered with that run, never sent as a prompt (closes #612) ([#620](https://github.com/piercloud-net/bb-plugin-pc-agentd/pull/620))


## [0.2.105] - 2026-12-24

<!-- USER-EDITABLE SECTION START -->
A question your agent asks in bb also shows in Pi Roam, and one asked in Pi Roam shows in bb's corner: answer it in either. This needs a piercloud version that has it too; until then bb asks as before. A question the agent wants to send to piercloud waits above the message box until you answer. The update page says when packages install and no longer promises seven days. After a reset, admin access has a button to set it up again.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- The window schedules a new version, and the packages install in their own pass on the machine's clock (closes #603)
- The priority lines stop promising a seven-day install nothing runs (closes #607)
- The agent's question to piercloud waits above the composer (closes #611) ([#614](https://github.com/piercloud-net/bb-plugin-pc-agentd/pull/614))

### 🧪 Testing

- Judge the stalled message's second try by its watch frame (closes #617) ([#618](https://github.com/piercloud-net/bb-plugin-pc-agentd/pull/618))


## [0.2.104] - 2026-12-24

<!-- USER-EDITABLE SECTION START -->
A new chat shows only its own work and answers your message, also while another chat is running. Before, it could show the other chat's work and leave your message without an answer.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- A chat shows its own work and no other chat's (closes #599) ([#600](https://github.com/piercloud-net/bb-plugin-pc-agentd/pull/600))


## [0.2.103] - 2026-12-24

<!-- USER-EDITABLE SECTION START -->
A line an agent has for you, such as a cache miss, now always reaches the main chat, under the agent's name.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- An agent's quiet line always reaches the main chat, under the agent's name (closes #595) ([#596](https://github.com/piercloud-net/bb-plugin-pc-agentd/pull/596))


## [0.2.102] - 2026-12-24

<!-- USER-EDITABLE SECTION START -->
A helper works in the same folder as the chat that started it, also when that folder is a git repo; it no longer gets a copy of its own. And a chat without a project opens in your piercloud's work folder, ~/personal/pc. A piercloud that still keeps its work in ~/projects has to move it first.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- A quiet line of the agent, in its own chat and in the main chat (closes #588) ([#589](https://github.com/piercloud-net/bb-plugin-pc-agentd/pull/589))
- A chat without a project opens in the work folder the unit names (closes #587)
- A helper's chat works in its parent's folder (closes #591) ([#592](https://github.com/piercloud-net/bb-plugin-pc-agentd/pull/592))


## [0.2.101] - 2026-12-24

<!-- USER-EDITABLE SECTION START -->
A message sent while your piercloud's agent is not answering now waits for it. The chat says so after a moment, the message runs once when the agent is back, and Stop still gives it up. Before, it was shown as failed after five seconds and answered anyway, so sending it again ran it twice. And the access you give a computer lasts while its page is open.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- A computer access lasts while the page is open (closes #581)
- A message waits for a stalled agent and runs once (closes #583)


## [0.2.100] - 2026-12-24

<!-- USER-EDITABLE SECTION START -->
The home card says when the offer above it was checked, and it no longer hands you a press made from an answer it is not reading. The offer a person approves is not read by this card: it is your piercloud's own snapshot of the platform's answer, written by the updater's check when it runs, so the card could name an update and never say whether that check was a minute or an hour ago. It now draws the same dated check line the Updates page has always drawn, from that check's own instant. And where the card's read of your piercloud failed, the last answer it knew still stands -- it now says so, dates it, and draws no button: a control that acts should not stand on an answer the page is not reading live. The window's two controls also keep one row at 1280 again: "Save window" and "Remove window" had wrapped one above the other beside the fields. And an update that stopped partway says so on every page: the piercloud's own record knew that part of the failed version may be in place, while home, the card and Settings > Updates drew an account that cannot know it. Now each of them carries that sentence whenever the record does.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- The home card dates the offer it names and presses only from a live answer (closes #574)
- No account of a stopped update loses the fact that part of it may be in place (closes #579)


## [0.2.99] - 2026-12-23

<!-- USER-EDITABLE SECTION START -->
An update page prints one position, and it is your piercloud's own. While the slice's account of an update already carries its step ("Step 1 of 78."), the card drew the install executor's operation clock under it as well -- "step 1 since today at 21:58" -- so one page showed a count, a step in words and a bare second clock that named no version and no progress; the clock under a story is a claim about a step the story is not showing, and it is not drawn where there is a story. The guard that decided whether a story already names a step was case-sensitive, and the decider's own sentence capitalises it ("Step 3 of 78."), so the count being printed did not match it; one letter of a Go sentence decided whether the card printed one number or two, and now it does not. A pane that cannot draw itself is not an empty one: /settings/updates once came back as the section's sidebar and not one word of the update, over a piercloud that was installing, and came back whole minutes later. The pane now sits inside a boundary and the sidebar's own chrome outside it, a paint that throws is replaced by what this page last READ -- drawn from the same account the page draws when it works, with the age of that read -- and the tick keeps reading underneath, so the next navigation draws the fresh answer instead of the blank.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- The story carries its own step, and a pane that cannot draw says what it last read (closes #568)


## [0.2.98] - 2026-12-23

<!-- USER-EDITABLE SECTION START -->
The window's two controls are one row on the form's own line. "Save window" and "Remove window" sat one above the Day/Start/Length/Time zone fields and one below them, neither where a person reads a form's controls; now the pair is a single row bottom-aligned with the inputs at 1280, and at 390 it wraps under the fields instead of overflowing. The same two buttons, the same labels, the same conditions: Remove only where a window is set, and both off while the record cannot be read.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- The window's two controls are one row on the form's line (closes #564)


## [0.2.97] - 2026-12-23

<!-- USER-EDITABLE SECTION START -->
The name in the top right is an item of the row the slice already draws, not a box that measures its own corner. The slice's bb now leaves one empty item, immediately right of its own Apps button, and this plugin renders the name into it: [Apps] [name], laid out by the page, covered by nothing and covering nothing, with the same menu under it (switch account, sign out, the way out to the platform console). With no such item in the page -- an older bb, another host, a page the patch does not reach -- the name keeps exactly its old place in the corner, so nothing has to be upgraded in step.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- The name is drawn in the row the slice hands it, not in a corner (closes #560)



## [0.2.96] - 2026-12-23

<!-- USER-EDITABLE SECTION START -->
An update that stopped is told the same way on every page, from one account. When the platform took a release back, the card printed the withdrawal alone: the failed attempt under it and its reason were gone, and the console's sentence plus this build's own clause named the running version twice in one paragraph. Now the console's account of a stopped update — what stopped, your piercloud's own reason in its own words, what it keeps, that the release was taken back, and what is owed — is the card's story, and the withdrawal adds to the failure instead of replacing it. bb's own Updates page stops saying "Checking for a new piercloud version…" over an answer it already has, and its one paragraph names the running version once, because the account's sentence that only restated it is no longer printed beside it. The same walk read a window section with nothing under its heading while an install ran, and a card that named no step where the slice itself recorded one: the section now says the fact in one sentence and keeps the window it read last, and the card draws your piercloud's one position ("step 50 of 78", or the slice's own words where no total can be stood behind). A machine row the slice cannot name says so before the press — "Connect this machine again to use it", greyed, with Connect again and Remove — and a row whose machine is connected again goes by itself.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- A heading is never left alone, and the card draws the slice's one position (closes #548)
- A row the slice cannot name says so before the press, connects again from the card, and the old entry goes by itself (closes #551)
- The console's one account is the card's, the running version is said once, and a settled answer wins over the check (closes #553)


## [0.2.95] - 2026-12-23

<!-- USER-EDITABLE SECTION START -->
The apps this piercloud runs are one press away, in bb's own sidebar footer: a button with the 3x3 dots sits in the footer row between bb's own Mobile entry and Report a bug, and opens the list above it: your home, your docs, Pi Roam, your sites, your account, all your apps, and the way out to manage the piercloud, with the way out of every device last. Nothing about that row is drawn by this plugin: the button, its place, its size and the panel are bb's own footer surface (label "Apps", icon GridView, kind "disclosure"), so light and dark are bb's theme, and Escape and the panel's own scroll are bb's behaviour. Every row opens a new tab, so the app a person is in stays where it is. The list is the slice's own apps record, read from the pc-apps route the converge already writes; a row that is not an https address is not drawn.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- This piercloud's apps in bb's own sidebar footer (closes #544)


## [0.2.94] - 2026-12-23

<!-- USER-EDITABLE SECTION START -->
An updates check that came back "withdrawn" is drawn as the answer it is. A hosted piercloud whose platform took a release back records the withdrawal without naming a release in it, and this build refused that record for the missing name — so the updates card, the home rail and bb's own Updates page sat on "Checking for a new piercloud version…" over a verdict they already had, and the page whose subtitle is "The release this piercloud runs" named no release at all. Now the withdrawal ends the checking: the dated line ("Checked for a new piercloud version today at 15:22.") is drawn beside the withdrawal the slice recorded, and the Updates page names the release this piercloud runs again. An offer that names no release is still no answer, so nothing here invents a release it cannot name.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- A withdrawal the slice recorded is an answer, so the asking word ends (closes #540)


## [0.2.93] - 2026-12-23

<!-- USER-EDITABLE SECTION START -->
An Agent call's answer now rides the op a wake, a message and a stop already answer on. When the daemon's handshake says it can carry one ("agent-spawn-on-thread-result"), the bridge answers `thread-result` with started or queued; a daemon that predates the word keeps getting `agent-spawn-result`, which is now the deprecated alias and goes with the first release after every piercloud runs the new daemon. The words are read once per connection, so a daemon updated under a live bridge can change its answer. The updates card and the restart block under it read every instant in the reader's own clock, and a stamp that lost its zone is UTC.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- Every instant on the card and on the restart block under it is the reader's clock, and a stamp that lost its zone is UTC (closes #533)
- The answer rides thread-result when the daemon says it can carry one (closes #535)


## [0.2.92] - 2026-12-23

<!-- USER-EDITABLE SECTION START -->
An agent that messages another chat no longer reads "failed" about a message that had landed: the wake's claim marker now carries the attempt that wrote it, a read of that marker waits for the attempt's own outcome, and only a send that was really cut says it was not confirmed either way. SendMessage also reaches the top chat of the tree and another of the person's own chats on the slice, TaskStop stops a chat with the agents under it (or withdraws a spawn still waiting in the line, by the name it was given), and the updates card's held line promises no press its page cannot carry.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- Stop a chat and the agents under it, or withdraw a spawn still waiting in the line (closes #525)
- Main and session:<chat> name a chat outright, and the wake skips only the tree rule for them (closes #527)
- The window's held line promises no press the page may not carry (closes #460)
- A claim marker is read, not judged, so a landed message is never reported failed (closes #529)


## [0.2.91] - 2026-12-23

<!-- USER-EDITABLE SECTION START -->
Three surfaces stop saying one thing and drawing another. The updates card's window is a form the machines tab draws itself — its length, its time and its Stop — and the tab keeps its own 20 s beat, so a window another life opened shows up without anyone reloading. A spawn past the person's own cap waits in bb's own store instead of being refused, so the agent that asked reads a queue rather than a wall. And the rewind card is bb's own now, drawn in bb's item and above the composer, instead of the one Pi Roam used to draw for it. The accounts section gains one switch in the owner's own words — when every account for a model is used up, go on with the next model of the list — off unless the person turns it on, with their ordered list beside it, reorderable and drawn from the rows' own catalogs; the write goes to the relay's existing model list, so both halves read the same answer.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- The cap is the person's own setting, and past it the spawn waits in bb's own store instead of being refused (closes #520)
- The window's card, its Stop, and the tab's own 20 s beat (closes #505)
- Bb draws the card Pi Roam draws, in bb's item and above the composer (closes #517)
- One switch, in the owner's words, for going on with the next model of the list (closes #522)


## [0.2.90] - 2026-12-23

<!-- USER-EDITABLE SECTION START -->
The update surfaces say one thing each, and a read that failed says nothing where a person used to read it. The home card, the Updates card and Settings > Updates draw the same answer about this piercloud's update position — the slice's own move, carried in the release facts — and the three ways the platform's read can fail (a timeout, a 5xx, a body this build cannot read) no longer dress up as "up to date": a failed read makes no claim. There is a page of the owner's own machines, each with what it is, and the one step that adds one. Beneath the pages the bridge gains the two halves of the Agent tool — a spawn that puts one child chat under the chat that asked, woken by bb's own wake, a list that names bb's own children of that thread in one read, and a SendMessage that resolves the address it names before it wakes anyone — and a timer finally wakes somebody: the send goes through bb's /send route instead of a /messages the daemon never had. The accounts are their own settings page, findable by name because Pi Roam sends a person there when a chat runs out of credit, with the way back to that chat — and a sign-in saved in the models section says so out loud, so the accounts page reads again.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- The three ways the platform read fails are held to making no claim (closes #494)
- Start a turn in a thread this conversation may reach, and answer with thread-result (closes #497)
- The release facts carry the slice's own move (closes #499)
- The Agent tool's op, and one child chat under the chat that asked (closes #496)
- The send is bb's /send route, not a /messages that bb does not have (closes #506)
- The bridge's half of ListAgents, in one read of bb's own tree (closes #509)
- A page of the owner's own machines, each with what it is, and the add step that asks it once (closes #504)
- The accounts are their own section, so one page has a name (closes #501)
- The address a SendMessage names, then the wake that already exists (closes #512)


## [0.2.89] - 2026-12-23

<!-- USER-EDITABLE SECTION START -->
The home card now says what the Updates card says. Where this piercloud's own counts say packages are waiting, or say it cannot tell, the home no longer draws the release's "up to date" sentence over them: it names the release it runs and then the counts' own words, from the same document the Updates card reads. A document that carries no counts is never called up to date, in either place. And while an update installs, the home names the release the piercloud still runs, under the story that names the one arriving.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- The card carries the package counts and names the release it runs (closes #490)


## [0.2.88] - 2026-12-23

<!-- USER-EDITABLE SECTION START -->
Two answers the update card was misreading, on the card and on Settings > Updates. A withdrawal that named the release this piercloud already runs no longer reads as a silence — and where the plugin's own read has nothing, the answer the slice itself wrote down is drawn with that check's own instant, so "piercloud's own answer about a new release has not come back" no longer stands over an answer the page could print. And the checking word finally ends: an answer, of any kind, stands the asking sentence down, so the card always says when it last checked instead of saying it is still checking above the answer to that very check, and Settings > Updates always names the release the piercloud runs instead of losing that line to it. A settled withdrawal now keeps the page's own clock, so a release the platform publishes over one arrives without anyone reloading by hand.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- The card no longer calls an answer it has "nothing came back", and draws the answer the slice itself wrote down where our own read has none (closes #484)
- An answer ends the checking word, and a settled withdrawal keeps the page's clock (closes #486)


## [0.2.87] - 2026-12-23

<!-- USER-EDITABLE SECTION START -->
An update that stopped is one story, in the console's own words, on every surface. The home card and the plugin's release facts now print the account the console composes — what stopped, the piercloud's own reason, what is kept, that the release was taken back, and what is owed — so a release withdrawn after a failure no longer hides the failure it followed. Settings > Updates prints the same sentences on one line instead of only "runs version X", and where the console cannot be reached it prints the slice's own record in the same three sentences: the page is never silent about an update that stopped, and never says a release stopped that this piercloud did not attempt. Old failures go away when a newer version installs, because the account is the one the slice itself keeps.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- A rest carries its reason, and a clock only where the provider named one (closes #476)
- The card and the release facts print the console's ONE account of an update that stopped, so a withdrawal adds to the failure instead of replacing it (closes #478)
- Settings > Updates prints that account too, and prints the slice's own account where the console composed none, on any state that carries it (closes #480)


## [0.2.86] - 2026-12-23

<!-- USER-EDITABLE SECTION START -->
A chat whose run survived a bb restart no longer sits dead over a working agent: at every start bb is asked which runs the piercloud is still going, and each of those chats is picked back up — whatever bb calls the thread's status, once per bb life, and never for a run that failed for any other reason. The line that says nothing was lost is said once, even when bb holds two bridges of one chat, and "paused, not lost" finally gets its past tense when the agent is back.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- A run that kept working wakes its own page, says the line once per life, and the outage gets a past tense (closes #473)


## [0.2.85] - 2026-12-23

<!-- USER-EDITABLE SECTION START -->
A chat that bb interrupted when the app restarted no longer leaves you with only a retry that cannot work: your agent kept working the whole time, and the chat says so in one line as it reconnects to the run — nothing was lost.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- A reconnect that took a live run back says so, once, beside bb's retry row (closes #467)


## [0.2.84] - 2026-12-23

<!-- USER-EDITABLE SECTION START -->
Your card no longer calls a piercloud current when it has not heard from the console: where the console's answer does not come back, it says the release you run and nothing about being up to date, so a slice can no longer read "up to date" in the same minute its console offers a release. A chat that is open when the agent restarts picks the run back up from your piercloud's own daemon instead of guessing from this process's memory: a chat the daemon is still running is woken at bb's start, a run that ended while bb was down puts its answer in the chat, and an older daemon that cannot name the running turn simply changes nothing. The line that appears while a send has not started stops promising a countdown it cannot keep, and the advice to restart finally says where: your piercloud page in the console. Every instant this plugin prints is in one style, so one sentence cannot date the same fact two ways, and the Updates page of bb can now name what your piercloud is waiting to install and how the last try ended. And the wake itself can never loop: it is gated on the piercloud's own interruption event, so a retry that fails is never woken again, and no message is failed for having waited behind a run. Account sentences read the way a person says them: "your limit resets at 17:00 on Thu".
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- The day rides with the clock, so the sentences read, and the closing line's case no longer turns on the run's own midnight (closes #455)
- A wake cannot loop - bb's own interruption event gates both arms (closes #451)

### ⚙️ Miscellaneous Tasks

- *(release)* V0.2.84 - the release whose card stops calling an unanswered console up to date (closes #453)


## [0.2.83] - 2026-12-22

<!-- USER-EDITABLE SECTION START -->
When your piercloud's agent restarts — every update, every service change does it — a chat no longer freezes on "Working...". While the agent is away the chat says so in one line: "Your piercloud's agent is not running at the moment, so this answer is paused, not lost: it picks up where it stopped as soon as the agent is back." When it comes back the chat resumes exactly where it stopped, the answer the agent finished while it was away appears once, and the turn ends with the time it took. A step that a restart cut is closed honestly instead of spinning, and the chat no longer waits a bare "Working..." over an agent that is not there. Also in this release: the same step count is drawn on the Updates card and the home rail whatever the slice reports, and a release that a window's own attempt did not finish says so without blaming the window and without pointing above at an approval that is not there.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- bridge: a watch outlives the daemon's absence, and the acceptance opens its own turn (closes #444) ([#445](https://github.com/piercloud-net/bb-plugin-pc-agentd/pull/445))
- card: one step number while the slice's count is a line this build can read (closes #440) ([#441](https://github.com/piercloud-net/bb-plugin-pc-agentd/pull/441))
- card: the held release's sentences name no window as the attempt's author and point at no place (closes #442) ([#443](https://github.com/piercloud-net/bb-plugin-pc-agentd/pull/443))


## [0.2.82] - 2026-12-22

<!-- USER-EDITABLE SECTION START -->
Where a provider hands out keys, the welcome page now says so. Under Maple's note, beside "Choose Maple", it reads "Get a key at maple.ai" and opens Maple's own page for API keys, so the one row a person reaches with no key no longer leaves them at a password field with no path to one. The page it offers is the provider table's and not a sentence written into the app: Google's card draws its link the same way now, and a row whose table entry names no page draws no link. The menu chip that opens your piercloud is the last row of the menu, and it says where it goes.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- chip: the console is the app's way out, named and last (closes #434) ([#435](https://github.com/piercloud-net/bb-plugin-pc-agentd/pull/435))
- model page: the featured confidential row says where a key comes from (closes #436) ([#437](https://github.com/piercloud-net/bb-plugin-pc-agentd/pull/437))


## [0.2.81] - 2026-12-22

<!-- USER-EDITABLE SECTION START -->
When your piercloud has restarted to finish an update, its Updates card now says so in the act's own words — "Restarted to finish version 0.3.207001 today at 16:01." — for a restart that really finished an update and never beside a restart it still owes. And the restart line under Security updates names the window it belongs to: "The last restart in your update window was on 12/20/2026 at 4:00:52 AM", the same words the console uses, so it reads as the window's restart and not as the last restart that finished an update.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- The restart sentence names the window it belongs to (closes #430) ([#431](https://github.com/piercloud-net/bb-plugin-pc-agentd/pull/431))


## [0.2.80] - 2026-12-22

<!-- USER-EDITABLE SECTION START -->
When the piercloud moves a chat to another of your accounts because the provider returned an error, the chat now says that — it no longer claims the account is at its limit, which was not true. When every account of a provider failed in one turn, the chat names them, each with its own reason, says when the first one is back if your piercloud knows, and what to do next. And your Updates card and home rail now draw one step count while an update installs, the one that is really moving, instead of a second, frozen "step 4 since …" beside it.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- accounts: the chat says when a provider error moved it, and when every account failed (closes #426) ([#427](https://github.com/piercloud-net/bb-plugin-pc-agentd/pull/427))
- card: one step number on the Updates card and the home rail (closes #424) ([#425](https://github.com/piercloud-net/bb-plugin-pc-agentd/pull/425))

## [0.2.79] - 2026-12-22

<!-- USER-EDITABLE SECTION START -->
A subagent in bb is now its own chat, nested under the chat that started it. It opens as soon as the subagent gets its first message, so you see its steps from the start; you can write in it while it works (your message lands there as Steer, and the subagent answers it); its report arrives in the parent chat as that subagent's own words; and Stop in its chat ends only that subagent. If a chat cannot be opened you are told in one sentence in the parent chat, naming the subagent, saying it is running anyway, and that its answer will arrive there. Tool rows also now carry a title, so a step reads what it does.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- subagents: a subagent in bb is its own chat, nested under the parent (closes #421)

## [0.2.78] - 2026-12-22

<!-- USER-EDITABLE SECTION START -->
Your Model key settings now show each provider's accounts in your own order: move one up or down, remove it, add another, and switch accounts automatically when one runs out. The account a chat uses now reads "In use"; an account whose sign-in ended keeps its name and place with a way to sign in again; an account at its limit shows when it is back. A chat says one line each time it moves to the next account, and the next account's answer stays in the same turn; when every account is at its limit, the turn ends with one line saying when the first is back and what to do now.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- Test plugin UI in pc-tenant's bb sandbox, never on Pier's slices (closes #413)
- A provider's accounts in the Model settings, and one chat line per switch (closes #417) ([#418](https://github.com/piercloud-net/bb-plugin-pc-agentd/pull/418))


## [0.2.77] - 2026-12-22

<!-- USER-EDITABLE SECTION START -->
A chat no longer sits in front of nothing. If your piercloud's agent has your message but has not begun answering within fifteen seconds, the chat says so, and how long is left before it gives up; if it never begins, the send is given up on after a minute with one sentence saying what happened and what to do next: send it again, and restart your piercloud if it keeps happening. A turn that fails now also stops showing "Working..." under its own error.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- A submit the harness accepts and never starts says so at fifteen seconds, fails at sixty, and a failed turn's close carries its idle (closes #410)


## [0.2.76] - 2026-12-22

<!-- USER-EDITABLE SECTION START -->
Your Model key settings now carry a Prompt cache block: one "Keep cache warm" switch for each provider that keeps a prompt cache (Anthropic, GitHub Copilot, Radius), on by default. While it is on, your agent refreshes a conversation's cached prompt before it expires, whenever that costs less than writing it again; turning a provider's switch off stops it for that provider and nothing else, and the change takes effect without a restart. A provider that keeps no prompt cache has no switch, and warming asks for no retention setting of its own: your provider's own cache lifetime applies. The account chip also keeps clear of bb's right side panel at every width.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- The account chip keeps clear of bb's right side panel at every width, following it as it opens, closes and resizes (closes #402)
- The chip follows the right panel's 220 ms open/close transition and observes the panel's animating wrapper (closes #404)
- A per-provider Keep cache warm switch in the Model key settings, on by default, read live by pc-agentd (closes #406)


## [0.2.75] - 2026-12-22

<!-- USER-EDITABLE SECTION START -->
The model menu now lists every chat model of every provider whose key is set on your piercloud, and each chat keeps the model and thinking level you pick for it; your piercloud's default is only what a new chat starts with. A chat whose model's key is gone says so in plain words and tells you to pick another model or add the key back. The account chip gains a Console link to your piercloud's page on the console, and the home rail and Updates card pin the restarted story and the restart-owed control.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- Pin the restarted story and the restart-owed control on the home rail and Updates card (closes #392)
- The account chip links to the console's own page, above Switch account (closes #396)
- List every keyed provider's chat models in bb's model menu, carry each chat's model and thinking level on create and submit (closes #398)

### 🧪 Testing

- Pin updatesOneClock's clock so a run past local midnight stays today (closes #394)


## [0.2.74] - 2026-12-21

<!-- USER-EDITABLE SECTION START -->
The Updates card, the home card and the Updates page now date a running step with the executor's own clock (step_started_at) and say "step N since <clock>" instead of showing the consent approval time as the step's start. The old "The update started ..." line from the consent instant is gone, and a missing or malformed step clock draws no step time.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- Read step_started_at and say step N since its own clock, never the consent time as the step start (closes #389)


## [0.2.73] - 2026-12-21

<!-- USER-EDITABLE SECTION START -->
A hosted piercloud whose update is installed and owes a restart now sends you to its own update page to approve the restart with your passkey, instead of offering a local Restart now that no host carries out. The card and the Updates page link "Approve with your passkey" to https://id.<alias>/pc-update/ for the decider's one action kind approve, and both read the corrected 0.3.200 story from pc-install.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- A hosted restart that is owed links to the passkey approval on the update page (closes #386)


## [0.2.72] - 2026-12-21

<!-- USER-EDITABLE SECTION START -->
"Update now" and "Try again" on your Updates card and home card now take you to your piercloud's own update page, where you approve the update with your passkey. A tap on the card alone no longer installs an update: a signed-in session is not your approval of a release, and your piercloud now installs one only over the passkey approval its update page checked.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- 'Update now' links to the piercloud's passkey page, never a session-only apply (closes #382)


## [0.2.71] - 2026-12-21

<!-- USER-EDITABLE SECTION START -->
Your Updates card and home card now follow a platform release withdrawal even before your piercloud's updater next runs: they say the version was withdrawn and that your piercloud keeps the version it runs, and never offer "Try again", an approval, or "starts next run" for that withdrawn release. The card asks the console about the release your piercloud holds, and a stale failure is no longer drawn over the console's withdrawn answer.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- The console's withdrawn answer for the release the slice holds outranks a stale failure or approval (closes #380)


## [0.2.70] - 2026-12-21

<!-- USER-EDITABLE SECTION START -->
When an update fails, your Updates card keeps the retry the door and the console offer: "Try again with your passkey" on your piercloud's own update page. A later run that applied nothing no longer hides that failed attempt behind "your piercloud's own next run tries it".
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- A failed attempt keeps its retry link, never a stale no-intent run_end over it (closes #377)


## [0.2.69] - 2026-12-21

<!-- USER-EDITABLE SECTION START -->
In a shared space, each message reaches your agent framed by the sender's authenticated member name, so the model knows which member is speaking instead of calling everyone the piercloud's owner. A dedicated slice is unchanged.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- A shared space's messages carry their authenticated member sender to pc-agentd (closes #373)


## [0.2.68] - 2026-12-21

<!-- USER-EDITABLE SECTION START -->
Your Updates card and home card now draw the same one update story your piercloud's own update page draws: one headline, its sentences in order, and at most one control, with no second account composed by the card. The sidebar's update label is that headline too. A run that ended without installing its update is no longer called installed, and an update held for its boot chain no longer says there is nothing to approve beside the approval prompt.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- Draw pc-install's one update story verbatim and never call a not-applied run installed (closes #369)


## [0.2.67] - 2026-12-21

<!-- USER-EDITABLE SECTION START -->
Your Updates card no longer ends its held-chain sentence with "Nothing has changed until you do." When a new version also brings the software your piercloud starts with, the card tells you to approve it with your passkey to install both, and stops there — the same sentence your piercloud's own update page draws over that version. How an update is offered and installed is unchanged.

<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- The held-chain sentence drops its trailing "Nothing has changed until you do." (closes #365)


## [0.2.66] - 2026-12-21

<!-- USER-EDITABLE SECTION START -->
Your piercloud now says who you are signed in as. A small chip sits in the top right corner of the home and of every settings page — the account behind the passkey that opened this browser, and the name of this piercloud beside it — and it opens to show the account with Switch account and Sign out behind it. Threads keep their corner: a chip there would cost the title the room it needs on a phone. The name is the one your console already prints beside your alias, so the two surfaces finally say the same thing; the label your own Pocket ID shows is one you chose and is left exactly as it is. On a phone the chip gives up the piercloud's name first, then your own, and never takes the room your page's title needs.

Signing out ends both halves of a sign-in. Clearing this browser's session alone left the second half alive, so the next click was signed back in without asking — which is why "sign out" could not be offered honestly before. The chip now ends both, so whoever sits down next gets the passkey prompt and can pick their own account.

The Model key page's wait has an end: while it read your AI settings the page could wait for ever with nothing saying why. It now says it is reading, gives the read a few seconds, and says what happened when it stops.

And the dated line on your Updates card now says which check it is — the last one, or one that has stopped — instead of reading like a check that never happened.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- The Model key page's wait has an end, and a settings read is bounded in seconds (closes #357)
- The dated check line says which check it is, instead of reading as a check that stopped (closes #358)
- The name chip says who the passkey signed in, on the home and the settings pages and never on a thread (closes #361)


## [0.2.65] - 2026-12-21

<!-- USER-EDITABLE SECTION START -->
Your Updates card no longer offers a restart it cannot finish, and it says what it is offering. When your piercloud's updater tried the new boot chain and refused it, the card still drew "Ready to restart 0.3.194001 / Restart now" over "Updated to 0.3.194001 today at 14:57" — a press offered against the release your piercloud already runs, with nothing saying what the restart was for. The card now says what is true instead: the version that is running, your updater's own sentence for why the chain did not take, and that the next update brings the new boot chain again. Where a chain did install, the countdown stays and says what it does — "Restart to start on the new boot chain of X." A chain about an older release, and a countdown whose chain installed cleanly, are untouched. The security line also stops saying an unknown patch time twice, four lines apart: the line that names the run is the one that says its time is missing. This release also carries the same-origin route, behind bb's own session, through which a page of bb's reads your piercloud's own update document: it answers with what your slice already publishes and adds no authority.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- The piercloud's own release is readable on a page of bb's, behind its session (closes #350)
- A restart over a boot chain the updater refused is not offered and the card says what runs, and one unknown patch run is said once (closes #352, closes #353)


## [0.2.64] - 2026-12-21

<!-- USER-EDITABLE SECTION START -->
Every time on your Updates card is now written the way a person says it. The card used to carry one clock in the style you installed piercloud in — "Updated to 0.3.193 today at 13:51" — beside two stamps in an American date and a 12-hour clock: "Checked for a new piercloud version 12/21/2026, 2:18:32 PM" and "This page last read your piercloud's updates at 12/21/2026, 2:18:44 PM". Two clocks in two formats on one card cannot be compared, and they were not even the same fact: the check is your piercloud's own look for a new version, which moves when your piercloud runs, and the read is this page's, which moves on every load — so one of them stood still while the other advanced, and the card never said why. Both now read "today at 14:18", and so does every other instant on the card, including a failure's ("It failed today at 14:47"). The check still says how old it is, so a check that has stopped still reads as stopped rather than as fresh. Nothing your piercloud does changed: how often it checks, what it offers and when it installs are the same. While an update is installing, the card also says so: it is approved and installing, with the step it is on and how long ago it started, and the window line above it is about the update that comes next rather than the one already running.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- Every instant on the Updates card is the one 24-hour style a person says, and an install under way reads as approved (closes #347)


## [0.2.63] - 2026-12-21

<!-- USER-EDITABLE SECTION START -->
While an update is installing, your home card now says where the install is, in the same words as your piercloud's own update page: "Installing 0.3.192: part 2 of 2, step 15 of 33, started 12 min ago." A full install runs in two parts, and each part counts its steps from one; the card read only the step count, so on a piercloud that names the part it is on — every line of that install — it saw no count at all and said "Preparing 0.3.192" with no step, no part and no estimate, while your piercloud's own update page was counting two thirds of it. The card now reads the part, counts the bar the way that page counts it (47 of 66, not 14 of 33), and where a line names a part it cannot stand behind it keeps the count it always drew rather than inventing one. How an update runs is unchanged.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- The progress line's half of a full pass is read, and the card draws it (closes #344)


## [0.2.62] - 2026-12-21

<!-- USER-EDITABLE SECTION START -->
Your Updates card no longer promises to install an update by itself when it cannot. When a new version also brings the software your piercloud starts with, it is held until you approve that with your passkey, and the window cannot install it on its own — so the card now says what your piercloud's own update page says over that version, in the same words, instead of "it installs by itself in your window". Nothing is installed until you approve it.

And the card's left-hand version is now the version your piercloud really started on. After an update that applied and then came back on the release before it, the card still named the release that did not take — the marker the update files are written into — while your piercloud was running the earlier one. Where your piercloud's own record names the release it booted, that is the one the card prints, so the card and your update page name one version and not two. A piercloud running a release whose own boot chain is still waiting for your passkey keeps naming that release, exactly as before.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- A held release is not promised to the window, and the release that runs is the publication's (closes #341)


## [0.2.61] - 2026-12-21

<!-- USER-EDITABLE SECTION START -->
Your card now names the version your piercloud actually started on. When an update applied and the restart came up on the release before it, the card said "your piercloud runs version X, the current release" about the release that did not take, while your piercloud's own update page said that very version had been rolled back and your piercloud went back to the earlier one. The card reads the release your piercloud booted, so it says what you run and never calls you current over a move that went back — and it stops calling you current while an update's boot chain is still waiting for your passkey, too. Nothing else on the card changes: a piercloud that is up to date says so in the same words as before.

And the "Your piercloud" card on your home page no longer reads as finished before it has read anything. Opening the page showed the card's title and its one link with nothing in between, and filled the sentence in a moment later. Until your piercloud's status has been read the card says it is checking and tells assistive technology that it is still working, so a page that is reading is never mistaken for a page that answered.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- The release that runs is the one that booted, and the home card holds before its status arrives (closes #336)


## [0.2.60] - 2026-12-21

<!-- USER-EDITABLE SECTION START -->
When your piercloud's card cannot ask the platform whether a new version is out, it now keeps the last answer it got instead of forgetting it. On one piercloud the card's "Checked for a new piercloud version" line went backwards — 9:17 AM, then 9:00 AM from your piercloud's own hourly record, then forward again — and the one button under it renamed itself from "Try again with your passkey" to "Approve the update" and back, over one update that had not changed. A check that could not be made is no longer allowed to re-date the check or to take away what your piercloud's account already said about the attempt that failed, so the line only ever moves forward and one state keeps one button name. A card that cannot reach the platform now asks again at most every five seconds, instead of on every load.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- One refused read never re-dates the check backwards or renames the press (closes #329)


## [0.2.59] - 2026-12-21

<!-- USER-EDITABLE SECTION START -->
An update that is installing now says so on your Updates page. While an update ran on one of your pierclouds, the card said only which version you were on: nothing about the update that was installing, no button (there was nothing left to press, you had already approved it), and nothing on its row in the sidebar either — while your piercloud's own update page was saying the update was running. The card now says "Your piercloud is updating to version X" in the same words that page uses, adds when it started, and its one link opens the page that shows each step. It also stops saying it the moment your piercloud actually runs that version, which the platform's own record can lag by hours.
And a card whose piercloud says an update did not start no longer goes on saying it is updating. On one piercloud the update page said the run that installs updates had ended without applying anything, while the card home drew the platform's "updating to version X" nineteen minutes after that run had died — because the record of the ending lived only where the page that installs updates can read it. Your piercloud now writes that record where your card can read it too, so the card says what happened ("The update to version X did not start…", what still runs, and that nothing here can be pressed) instead of a move that is not happening.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- A move the console says is running is drawn, with the instant it began (closes #323)
- The ending the slice persisted is the card's answer over the console's move (closes #323)


## [0.2.58] - 2026-12-21

<!-- USER-EDITABLE SECTION START -->
After an update your piercloud could not finish, your Updates card now tells you what it is running again and when it went back. On Pier's own laptop the card named the release that did not take and then said nothing about the machine at all — no version, no date — so a rollback from the evening before read like something that had just happened. It now says "Your piercloud went back to 0.3.175008 on 12/20/2026, 5:04:22 PM when the update it tried did not take", with the same reassurance as before: nothing was lost, and the next release is offered when it arrives. One release is still named, and a record whose instant cannot be read draws no date rather than "just now".
The restart countdown is now your piercloud's own instant, counted down by your clock. The card counted from the seconds it had read plus the moment the card appeared, so a reload could show the same number twice — "Restart in 41 s" and, a minute and a half later, "Restart in 40 s" — while the piercloud's own page counted properly. Reload, leave the tab open, open it on your phone: the seconds agree, and the number cannot start over.
And a card that cannot read your piercloud no longer shows you its own defaults. The window's form — Every day, 04:00, 1 h, your time zone — used to be drawn (disabled) under "We cannot show your piercloud's updates right now", where a first option reads as the setting your piercloud has. On Pier's laptop that said "no window" for four minutes while the console said the window was set to every day, 04:00-05:00, Rome. Where the window has not been read, the card now says only that.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- Over a fallback it names the release that runs and when it went back, and the restart countdown is the slice own instant (closes #317)
- The window form is drawn only where the window was read (closes #319)


## [0.2.57] - 2026-12-21

<!-- USER-EDITABLE SECTION START -->
Your card's one sentence about a finished update now says where it came from using the record that update happened with. Between the moment an update installs and the moment your piercloud restarts to finish it, the record behind that sentence is still the previous update's — so on tutto the card read "Updated to 0.3.186 today at 06:17, from 0.3.170" over a piercloud it had said ran 0.3.175 thirty-nine minutes earlier, 0.3.170 being what the update before that came from. The card now takes an update's "from" from the same record it takes the instant from: your piercloud's own finished-update record when that is the one the sentence is about, and the countdown's own name for the release it started from while an update waits to restart. Where neither names a release, the sentence simply stops at the version — nothing is invented.
The card also stops letting a restart it is waiting on hide a newer release. On tutto it had just checked for updates and offered nothing, only "Restarting 0.3.186 / The restart has not started yet", while the piercloud's own update page said version 0.3.187 was available. A restart belongs to the release it just installed; when a newer one is offered, the card now says so, in the same words as that page, and draws the offer that installs it. An offer of the release the restart is already about changes nothing: that one is on its way.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- The release an update came from is named from the record its instant came from (closes #308)
- An offer newer than a standing restart is the card's answer and its block (closes #312)


## [0.2.56] - 2026-12-21

<!-- USER-EDITABLE SECTION START -->
Your Updates card no longer offers you an update that cannot happen. When the run that installs an update ends without applying it — you approved the version, the updater was launched for it, and it applied nothing — the card used to go on printing "Update available: A → B" with an Approve button, and pressing it re-recorded the same approval for the same release, so the next run refused the same way. The card now says what your piercloud's own update page says, in the same words: "The update to version B did not start: the run that installs updates ended without applying it", what your piercloud still runs, when that run ended, and that your piercloud's own next run tries it — with no button, because there is nothing left to press, and the sidebar's update mark goes dark with it. It does that only for the one reason a press cannot change; where an update ended for want of an approval, or on a failed attempt, the offer and the button stay, because a press is exactly what those need.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- A run that ended without applying the update is named, and no press replays it (closes #304)


## [0.2.55] - 2026-12-21

<!-- USER-EDITABLE SECTION START -->
The sentence your card prints after a failed update no longer claims that part of a version it does not name may be on your machine. It reads "the update to version X did not finish … part of it may already be in place", and "it" is X: the clause was switched on by any record of a stopped install, so a piercloud whose last attempt was for one version, and whose later and stopped pass was for the next one, told you that part of the FIRST was on a disk holding part of the second. The clause is drawn only when the record names the same release the sentence names, with the same comparison your piercloud's own update page makes — one sentence, one answer, on both surfaces — and a pass this card recorded itself still earns it on its own, because that pass is the move you are looking at.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- The partial clause is drawn only where the partial names the release the sentence names (closes #300)
- The console's withdrawn answer is an answer, so a release it took back is never offered again (closes #298)


## [0.2.54] - 2026-12-21

<!-- USER-EDITABLE SECTION START -->
Your card no longer tells one failed update's story twice, or in words that contradict your piercloud's own page. On a slice where an update stopped partway you read "stopped partway … may be left switched off" and, directly under it, "could not be set up, so it was not switched to it" — two sentences about one failure, one saying part is there and the other that it is not, while the piercloud's own update page said "did not apply". There is one sentence now, the same bytes on your card, on your front page and on that page: what did not finish, that your piercloud was not switched to the new version, what may already be on the disk, and that approving it again retries it. Nothing promises that a second try picks up where the first stopped, because it does not: the pass runs again from its first step.
The paragraph under it keeps the one fact the sentence cannot carry — when it stopped — instead of saying what did not happen a second time. And where the platform has already taken the release back, or says a press cannot change the outcome, the platform's own answer still speaks, because "approving it again retries it" would not be true there.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- The pins this repository carries get a config (closes #290)
- A failed update is ONE sentence in the piercloud's own page's bytes, and the updater's second telling under it is gone (closes #294)


## [0.2.53] - 2026-12-21

<!-- USER-EDITABLE SECTION START -->
The card and the front page say ONE version again. A piercloud that has taken a release and come up on the boot chain before it was told both numbers — the release it runs and the release its screens start with — and the second sentence is gone, with the pill and the tests that pinned it: one number per surface, and nothing on a card compares two. The fact itself did not go anywhere: the slice publishes it to the platform, which treats a mismatch as a fault and pages its operator, and no surface shows it to you.
The card also knows the updater's new word, "chain_unapproved": a release whose userspace is in place and whose boot chain waits for your passkey now says "Your update is waiting for your approval", beside the same Approve control, instead of quietly claiming nothing about the update.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- One version on every surface, and an update whose boot chain nobody approved says so (closes #288)


## [0.2.52] - 2026-12-21

<!-- USER-EDITABLE SECTION START -->
The Updates card no longer asks you to approve an update without telling you who signed it. On a piercloud whose release is offered by the platform rather than staged on the machine, the offer block drew a headline, one sentence and an enabled "Approve the update" — and nothing else — while the same block on a piercloud that had staged its release said "Signed by piercloud." beside the same sentence. The signer was already in the platform's own answer; the card's reader rebuilt that answer without it. Now the platform's offer names the signer the platform named, in the same words, and says what the update keeps (your data), and a platform that names nobody draws no line rather than a guess. The priority line is not drawn there: the platform's answer carries no severity for a release the piercloud has not staged yet.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- The platform's offer names the signer the console named, and what the update keeps (closes #284)


## [0.2.51] - 2026-12-21

<!-- USER-EDITABLE SECTION START -->
Your front page no longer calls your piercloud current, or everything up to date, when its own boot screens belong to an older release. An update can install the new release and still come up on the boot chain before it — that is the mixed state, and it has two facts, not one: the version your piercloud runs, and the version its screens start with. The Updates card has said both since v0.2.44; the line on your front page named the first and called it current anyway. Now the two say the same thing in the same words, including when operating system packages are waiting, so a card and a front page thirty seconds apart can no longer describe one piercloud as current and as starting a release behind.
<!-- USER-EDITABLE SECTION END -->

### Other

- The home card names the release it runs and the boot chain that starts it, in the door's own words, in its waiting-package and up-to-date answers (closes #280)

## [0.2.50] - 2026-12-21

<!-- USER-EDITABLE SECTION START -->
The Model key page no longer says anything about your piercloud it has not read yet. Until this release, its first paint — the frame you see for a fifth of a second on every cold load, before the page has asked your piercloud anything — drew "Needs a piercloud update" under Claude, ChatGPT and GitHub Copilot, with your connected line and your confidential block missing. On a slice that is fully up to date, with a working key, that reads as a broken piercloud. Now the page says it is checking, names the plan each choice requires (a fact about the choice, not about your piercloud) and draws the connected line and the confidential block the moment your piercloud answers — and it keeps saying it is checking for as long as that takes, instead of guessing in the meantime.
<!-- USER-EDITABLE SECTION END -->

### Other

- Model key: the first paint says it is reading, keeps the connected line and the confidential block for the answer, and no card names a release over a read that has not answered (closes #276)

## [0.2.49] - 2026-12-21

<!-- USER-EDITABLE SECTION START -->
One failed update now reads the same on your front page and on your Updates page. When an update stops before it is switched to, both surfaces carry one sentence about it — the release it was for, the moment it really failed (your piercloud's own record of the stop, never the moment the attempt happened to start) and, where part of it had already been set up, the warning that what it set up may be left switched off. If your piercloud has since taken that release back, both say so in your platform's own words and invite nothing: "withdrawn, nothing to do" instead of "did not install — approve it again" over a release nobody will ever install. The older failure a later attempt superseded is dated the same way: by the instant it failed, not by the start of the run that made it.
<!-- USER-EDITABLE SECTION END -->

### Other

- Updates: the foot line dates a failed attempt by the slice's own record of the stop, and carries the partial warning the ring writes as partial=yes (closes #268)
- Updates: a superseded failure is dated by the instant it failed, never by the newer run's start (closes #270)
- Updates: home draws the same failure sentence its own card draws, and a failure of a withdrawn release is the writer's own "withdrawn" words (closes #273)

## [0.2.48] - 2026-12-21

<!-- USER-EDITABLE SECTION START -->
A withdrawn update stops being offered everywhere. When your piercloud takes an update back, the Updates card and your home page stop offering it and say so in your platform's own words ("Version 0.3.184 was withdrawn, so there is nothing to approve. Your piercloud keeps the version it runs."), instead of going on inviting you to approve a release nobody will install: the card now reads your piercloud's own record of the withdrawal, which until today only your platform's console could see. No Approve button is drawn over an install that is already running either, because the card can tell a run in flight from a run that finished even when your piercloud has not yet rewritten its update record — so a press can no longer spend your passkey on an attempt that started by itself. And the line that dates your piercloud's version check now dates the check that actually happened, not the moment your piercloud last rewrote its record, so "Checked for a new piercloud version" can no longer stand for twenty-two minutes over an attempt that failed at a different time.
<!-- USER-EDITABLE SECTION END -->

### Other

- Updates: a release your piercloud's own updater recorded as withdrawn is not an offer and draws no press, printed in the withdrawal's own sentence on the card, in the pane and on your home page, and the check line dates the platform answer the card is drawing instead of the record's rewrite (closes #263)
- Updates: a run in progress withholds the press on the document's own marker or on your piercloud's converge marker, so no Approve and no Try again is drawn over an install nobody needs to start (closes #263)

## [0.2.47] - 2026-12-21

<!-- USER-EDITABLE SECTION START -->
The card offers the release your console is actually offering, and the sidebar icon agrees with it. On a piercloud whose console had moved on from a release the slice still held on disk, the card offered the old one with a live Approve button while the console offered a newer one, and the icon in the sidebar stayed lit over it: both read the slice's own leftovers instead of the answer your platform had already given. Now a release the platform replaced is not offered anywhere, and the platform's own release is, with one press. A platform that did not answer still changes nothing. The line that dates your piercloud's own version check also says how old that check is ("Checked for a new piercloud version 12/21/2026, 12:00:01 AM (48 minutes ago)."), so a check that has stopped reads as old rather than as fresh.
<!-- USER-EDITABLE SECTION END -->

### Other

- Updates: a release the platform replaced is not the card's offer, and a platform that did not answer replaces nothing (closes #257)
- Updates: the sidebar's door counts what the card offers, not what the slice still holds (closes #259)

## [0.2.46] - 2026-12-21

<!-- USER-EDITABLE SECTION START -->
The Updates card stops claiming things it did not read. An update that just failed no longer hands you an Approve button unless your console says trying again can change the outcome: the card says "The update to version 0.3.183 did not install, and your piercloud's account has not said that approving it again would work." instead of inviting the same tap twice. The attempt a later one replaced keeps its release, its time and its reason on the card ("An earlier attempt to update to version 0.3.179 did not install (12/20/2026, 6:48:58 PM)." with the reason under it) instead of shrinking to a collapsed "An earlier attempt did not install.". While an install is running the card no longer calls the version you are leaving "the current release", and a load that lands while your piercloud is rewriting its own update record keeps the facts it read and says "Still reading your piercloud's updates…" rather than "We cannot show your piercloud's updates right now". The card now also says when its own last read happened ("This page last read your piercloud's updates at …"), which is a fact that moves on every load, and one press has one name everywhere: "Try again with your passkey".
<!-- USER-EDITABLE SECTION END -->

### Other

- Updates: an approve is drawn only where the console vouches for a retry, on the failure block and on the card's own offer (closes #244)
- Updates: the attempt a later one superseded keeps its release, its instant and its reason, visible instead of collapsed (closes #246)
- Updates: a load that lands while the update record is being rewritten keeps the last facts the card read and says it is reading again (closes #249)
- Updates: no "current release" while the slice's own record says it is installing, the release named once, and a waiting package count that says what happens to those packages (closes #248)
- Updates: the pane dates its own last read in every state, and the offer block names a retry a retry (closes #252)

## [0.2.45] - 2026-12-20

<!-- USER-EDITABLE SECTION START -->
When piercloud takes an update back, the card and your home page stop offering it. On 20 December an update was withdrawn for two pierclouds while both their cards went on saying "Update available: 0.3.175 -> 0.3.183" with a live Approve button, and both their home pages still offered "Try again with your passkey": your piercloud's own record of what it had already downloaded outlived the withdrawal, and the console's answer — that it has no update for that piercloud — was being read as no answer at all. It is read as an answer now, and the card says it in one sentence: "There is no update to offer your piercloud right now: version 0.3.183 was taken back, so there is nothing here to press." Nothing is offered on a piercloud you run on your own machine changes: its releases come from its own card.
<!-- USER-EDITABLE SECTION END -->

### Other

- Updates: a release the console has taken back is withdrawn from the card, the home page and the next step, and the console's own "there is no update to offer" (a 404 with its sentence) is read as that answer rather than as a failed read (closes #241)

## [0.2.44] - 2026-12-20

<!-- USER-EDITABLE SECTION START -->
The card and the home page now name the release your piercloud runs and the boot chain it starts with as two separate things, in the same words your piercloud's own update page uses. On a piercloud an earlier update left half done (its userspace on a newer release, the signed files that start and unlock it still on the older one) the card reads "Your piercloud runs version 0.3.178009. The screens that start and unlock your piercloud are still from version 0.3.175008; they move with a later update." instead of calling one of them "the current release" and saying nothing about the other. The home page says the same two sentences in place of "Everything is up to date", and an update that did not take is drawn in its own words: what did not take, the chain it starts with, and the promise that the next release is the one that moves it.
<!-- USER-EDITABLE SECTION END -->

### Other

- Updates: the release that runs and the boot chain that starts it are two layers with one sentence each, the chain's sentence is your piercloud's own page's words, and neither "the current release" nor "up to date" is drawn over a chain an update behind (closes #238)

## [0.2.43] - 2026-12-20

<!-- USER-EDITABLE SECTION START -->
The card no longer contradicts itself about an update that stopped partway. It used to say "did not finish. Nothing changed" in one line and then, underneath, that a later try had stopped inside your piercloud. It now says what the console on your account says: the update stopped partway, your piercloud still runs the version it had, and what it had already set up may be left switched off. The line under a failed attempt is your piercloud's own plain sentence and the moment it failed, and it no longer prints the name of the step the run stopped at, the part of your piercloud it was in, or the number the run exited with: those are the platform's words for its own work, and the console stopped printing them for the same reason.
<!-- USER-EDITABLE SECTION END -->

### Other

- Updates: a pass that ran and stopped says so instead of "nothing changed", and the failed detail carries the plain reason and the failure's own instant with no task, role or exit status (closes #236)

## [0.2.42] - 2026-12-20

<!-- USER-EDITABLE SECTION START -->
When an update attempt did not finish, the card now says so even when it cannot read your piercloud's own update record. It names the release the attempt was for and what stands behind it: on a piercloud whose last attempt was 0.3.179 and whose next release is 0.3.182, the card reads "The update to version 0.3.179 did not finish. Version 0.3.182 is ready for your approval." instead of one sentence about not being able to show your updates. The sentence after a failure now follows what piercloud actually offers: another release, the same one, or nothing. Where a release has been taken back, the card no longer promises "approve it again" over a build that is gone, and where piercloud says another try cannot change the outcome it draws no press at all. The reason under a failed attempt now leads with your piercloud's own plain sentence, with the step it stopped at quoted under it.
<!-- USER-EDITABLE SECTION END -->

### Other

- Updates: the attempt the platform recorded is drawn over a document the card cannot read, the sentence after a failure follows the standing offer (never a retry of a release taken back), and the plain reason leads the detail (closes #230)

## [0.2.41] - 2026-12-20

<!-- USER-EDITABLE SECTION START -->
The page no longer offers to schedule restarts of a piercloud whose update state it cannot read. When the card could not read your piercloud's updates it said so at the top and then, underneath, still drew a live window form: "Every day 03:00", an hour, your zone, a Save button ready to write a schedule, with no line anywhere naming the release it was about. The form is still there now, but its controls are off and one line says why, so nothing can be saved over a state nobody has read.
<!-- USER-EDITABLE SECTION END -->

### Other

- Updates: the window form's controls are off while the document is unreadable, and the block says what it could not read instead of claiming no window is set (closes #226)

## [0.2.40] - 2026-12-20

<!-- USER-EDITABLE SECTION START -->
Three things the card said about itself are fixed. A press on an update your piercloud already tried now has one name everywhere: home said "Try again with your passkey" while the card said "Approve the update" for the same press, and both say the retry now. A card with no window set no longer blames "the attempt your window made" three lines under "No window is set". And the update mark on the sidebar, which a screen reader reads out on its own, now says "An update to 0.3.182 needs your approval" instead of "An update waits for your piercloud". The two lines on a page that is still reading now say what your piercloud has not been read for, instead of talking about the page itself, and the block that waits says it is busy until it has read.
<!-- USER-EDITABLE SECTION END -->

### Other

- Card: one label for one press (a release an attempt ended on is a retry, in the words pc-tenant's own page uses), the window's "the attempt your window made" sentence needs a window, the sidebar's accessible name names the release and the act, and the waiting paint speaks about the piercloud rather than the page, with aria-busy while it reads (closes #222)

## [0.2.39] - 2026-12-20

<!-- USER-EDITABLE SECTION START -->
When your piercloud is updating, the card now says so. One of the four answers the console gives — "an update is running, 0.3.175 to 0.3.182" — had no line of its own, so for the whole quarter of an hour a real update was taking, the home card read your piercloud's title and its one button with nothing in between and the Updates page called the release being replaced the current one. It now names the release the update is moving to and the release it is moving from, says your piercloud keeps working while it runs, and links to the page that shows each step. There is nothing to press: the approval that started it is already given, and a page can only say where it has got to.
<!-- USER-EDITABLE SECTION END -->

### Other

- Updates: the console's "updating" answer is drawn (from → to, keeps working, one link to the page that shows each step), no version line claims the current release over a running move, and the news of the update before it is not drawn over the move (closes #218)

## [0.2.38] - 2026-12-20

<!-- USER-EDITABLE SECTION START -->
If you mistype one of the card's addresses — or follow an old bookmark to a page it no longer has — the card now says so. It used to answer with the Updates page, heading and all, so a wrong address looked like a working one and nothing anywhere told you it was wrong. Now you get "No such page", the address you asked for, and every page the card really has as a link, and the sidebar stops pointing at a page you are not on. Opening the card itself still lands on its first page, as before.
<!-- USER-EDITABLE SECTION END -->

### Other

- Panes: an address the card has no page for says so, with the address named back and every page it does have as a link, and the sidebar marks no row where no row is the page (closes #214)

## [0.2.37] - 2026-12-20

<!-- USER-EDITABLE SECTION START -->
Your home card always says where your piercloud stands. Two of Pier's pierclouds were showing the card's title and its one button with nothing in between, and one of the states a card can be in said the same sentence twice; the card now has one state line in every state, and it never repeats itself. Separately, the advice that sends you to set a model key named a part of the settings page that the page does not have: it now says Pi (durable), Configuration, Model, which is what you will see there.
<!-- USER-EDITABLE SECTION END -->

### Other

- Home: the card's read-state line is drawn in every state and replaces the answer's own line instead of being printed above it, so no state is empty and none says the same sentence twice; the live status body the hosted slices answer with is a fixture (closes #211)
- Copy: the Sites notice and the setup guide name the settings rows the page really renders (Pi (durable), Configuration, Model) instead of a name the page has never shown

## [0.2.36] - 2026-12-20

<!-- USER-EDITABLE SECTION START -->
Opening your Updates page no longer shows you an empty page while it reads. Until your piercloud answered, the whole tab was one line, "Checking for updates…", and the window form, the restart sentence and the Security updates section were not there at all. They are drawn at once now: each says it has not been read yet, no line claims a window or a package state your piercloud has not told us about, and the form's controls are switched off until the answer is in, so nothing can be saved over a window nobody has read. Only the update block waits, and after a few seconds it stops calling itself a check: if your piercloud has not answered, the page says so and keeps asking, instead of prompting for minutes and then landing you on the page's error.
<!-- USER-EDITABLE SECTION END -->

### Other

- Updates: a page whose update read is still out draws its window form and its security section at once, claims no window or package state it has not read, keeps the form's controls off until it has read them, and stops calling itself a check after a few seconds (closes #208)

## [0.2.35] - 2026-12-20

<!-- USER-EDITABLE SECTION START -->
Your update card now reads the whole record your piercloud keeps about its updates, and says what it can even when one part of that record is a shape it does not know. Before this, a record it could not vouch for whole was thrown away: on a piercloud whose update failed and whose release was kept for another try, the Updates page showed one grey sentence and nothing else, while the release it runs, the attempt that failed and the offer were all in that same record. Now the failed attempt is named ("The update to 0.3.179 did not finish ... your piercloud still runs 0.3.175"), the offer is the page's one action, and where neither applies the page says which half of the record it could not read. No sentence on these pages tells you to reload any more: the page reads again by itself. An update that went back also asks for no passkey over the boot chain it left, and the card can name the release your piercloud is on even when the record names none.
<!-- USER-EDITABLE SECTION END -->

### Other

- Updates: the state the updater writes for a move that went back is read, the boot's own release is carried, no passkey is drawn over a chain the piercloud left, and a document this build cannot vouch for whole keeps the facts it read and never tells a person to reload (closes #204)

## [0.2.34] - 2026-12-20

<!-- USER-EDITABLE SECTION START -->
Your update card now says when an update did not take. If your piercloud installed a new version, restarted, and came back on the version it had before, the card and the home pill say so in the door's own three facts: which update did not take, which version your piercloud runs, and that nothing was lost and there is nothing to press, because the next release is offered when it arrives. Before this, that card said your piercloud runs the version that did not take and called it the current release, with a restart line under it, while the only page telling the truth was the updater's own. The release that did not take is no longer offered for approval either: a version is never re-issued, so the fix arrives as a higher one.
<!-- USER-EDITABLE SECTION END -->

### Other

- Updates: an update the restart went back from is never "the current release", a restart or a retry; the card and the pill say what did not take, what runs, and that nothing was lost (closes #201)

## [0.2.33] - 2026-12-20

<!-- USER-EDITABLE SECTION START -->
Your Model settings page is called **Model key** now, which is the name your home banner sends you to, and a piercloud with no key says so on that page instead of showing an empty space. Before this, the banner's own button opened a page that said the words "model key" nowhere and printed nothing where a piercloud with a key prints what it is connected to, so the one page you were sent to said nothing about the one thing it is for. The page now reads "No model key is set yet, so your agent cannot answer. Pick a provider below and paste its key." until a key is set, and the Sites page, which sent you to a page called "Providers" that has never existed, names this one.
<!-- USER-EDITABLE SECTION END -->

### Other

- The Model key page says a key is missing instead of drawing a blank slot, and the Sites notice names the page it means (closes #195)


## [0.2.32] - 2026-12-20

<!-- USER-EDITABLE SECTION START -->
Your Updates card names the release it runs once. When the card opens with the news of the update that happened ("Updated to 0.3.175 today at 15:54, from 0.3.170."), the sentence under it no longer opens with the same number again: it keeps the one thing the news does not say, that your operating system packages are a separate thing, which is the sentence that stops a count of waiting packages contradicting an "up to date" beside it. An offer your piercloud has staged is the same rule: the news is the only line the release gets. A card with no news reads exactly as it did.
<!-- USER-EDITABLE SECTION END -->

### Other

- Updates card: the news already named the release, so the line under it does not name it again, and with an offer staged the news is the only line the release gets (closes #191)

## [0.2.31] - 2026-12-20

<!-- USER-EDITABLE SECTION START -->
Your update card now reads the platform's offer, so it can no longer tell you the piercloud is current while the door and the console are waiting on your passkey: when a release is offered, the card's headline is that offer, its one action is your piercloud's own approval page, the Updates page draws the same offer where a staged one sits, the sidebar's mark lights, no surface says "up to date" or "Updated to" while it stands, and the card keeps reading it at the sidebar's own minute so an offer the platform withdraws leaves the page. The card also says which run it dates: "System patches install by themselves.", "The last system patch run finished <a time>" and "Checked for a new piercloud version <a time>" are sentences about two different things instead of one number with no subject. Your home card's one line agrees with the card below it — over waiting packages it names the release you run and the card's own count — and the Sites tab says where to see the list instead of promising a list it never draws. On the Certificates and names page, a check that could not read a node keeps those nodes in their own list under a line that says what it is ("Checked <a time>" where everything printed was read, "The check ran at <a time>" where it was not), the page draws the answer it last drew, or a checking line, while it reads instead of painting nothing for eight seconds, and "Security records" dates its freshness and its rows on your clock. The approval link is drawn only where the page it opens draws an approval, so a boot chain that is your own build no longer links to a page answering that there is nothing to update.
<!-- USER-EDITABLE SECTION END -->

### Other

- Home, Sites and Certificates: the home pill reads the Updates card's own count instead of saying everything is up to date over it (closes #174); the Sites tab says where the list is rather than promising one it never draws (closes #175); a node the check could not read is its own list, and the date line says whether the check read everything (closes #176)
- Certificates page: it draws the answer it last drew before it reads again, and that read is bounded and names itself when it refuses (closes #178); "Security records" dates its freshness and its request rows on the owner's clock (closes #179)
- Updates card: the approval link is drawn only where the page it opens draws an approval, so an own build's boot chain draws none and the sentence says where such a chain is approved (closes #181)
- Updates card: a card that draws an offer keeps reading it, at the sidebar door's own minute, so a withdrawn offer leaves the page (closes #183)
- Updates card: the last run is named and dated, and the piercloud's own check is dated from the document's own stamp (closes #185)
- Home card: the card reads the platform's offer, so no surface says the piercloud is current while the door offers a release (closes #187)

## [0.2.30] - 2026-12-20

<!-- USER-EDITABLE SECTION START -->
Your Updates card now says what actually happened. When a pass stops, the card names the task the pass stopped at, with the role it was reached in beside it, and dates the failure by the moment it failed rather than by the press that started it; where only the start is known, it says so instead of drawing the start as the failure. A read that never answers no longer leaves your card on "Checking for updates…" for ever: one read is bounded at ten seconds, a timeout is counted as a failed reading and retried, so the card either answers or says it is still waiting. The count of packages waiting that are not security fixes now says where they come from, because they arrive with the release image and nothing on your piercloud installs them. And no card prints an instant outside 2026 to 2100 as a date, whichever clock wrote it.
<!-- USER-EDITABLE SECTION END -->

### Other

- Updates card: the step that stopped is the task the pass stopped at, with the role it was reached in beside it, and the failure is dated by its own instant; an older release's class is the fallback, a start is never drawn as a failure, and a task record that names nothing names no step (closes #168)
- Home card: one read is bounded at 10 s and a timeout is counted and retried, the count of non-security packages says where those packages come from, and no instant outside 2026..2100 is printed as a date, whichever clock wrote it (closes #170)

## [0.2.29] - 2026-12-20

<!-- USER-EDITABLE SECTION START -->
Your Updates card stops promising things it cannot deliver. It no longer says the window will install the update by itself over a release your updater has given up relaunching, it no longer asks you to approve a failure your piercloud has already gone past, and when a pass does stop it names the pass that stopped rather than one that later passes replaced. The window it shows can be removed as well as saved, and the last run it prints is a time instead of a date four hundred years out. The update mark in your sidebar is the word, not a bare count, and the "Your piercloud" card names the release it runs. On a piercloud you run yourself, it says there is nothing to approve here instead of opening a page that can only refuse. Your agent now receives bb's own instructions, and your project's .bb/AGENTS.md with them.
<!-- USER-EDITABLE SECTION END -->

### Other

- thread/start forwards bb's agent instructions to pc-agentd, so a slice's agent reads bb's guidance and the project's .bb/AGENTS.md (closes #142)
- Updates card: the last apt run is printed as a time, and a stamp whose year is nonsense is not printed as a date (closes #145)
- Updates card: a saved window has a Remove beside Save, and the window line agrees with the save the card just took (closes #147)
- Updates card: no failure is drawn over a converge that is applying the same release, and one failure is said once (closes #149)
- The bridge no longer refuses a plugin tree that carries its own node_modules, so an agent can install the plugin it just wrote (closes #150)
- Updates card: a failure the slice has gone past stops asking the owner to approve it, and the card names the pass that actually stopped (closes #152)
- Sidebar: the update mark is a word, not a bare count badge (closes #154)
- Updates card: the window stops trying a release the updater has held (closes #156)
- "Your piercloud" card: it names the release you run, own build patch suffix included (closes #158)
- Updates card: on a piercloud you run yourself it says there is nothing to approve here, and draws no approval link (closes #160)
- "Your piercloud" card: it says its update state before a view, reads the running apply's own count, and opens the approval while it applies (closes #162)
- The last-run clock's two halves have a mutant each, so a partial break of the 2217 fix reds the case that proves it (closes #164)

## [0.2.28] - 2026-12-20

<!-- USER-EDITABLE SECTION START -->
You are no longer sent to your model key when the key is not the problem. A message that fails while a key is set used to end with the same sentence every time -- the agent could not reach its model, and here is where the key lives -- even when the provider had just answered and the key was fine. Now it says what the relay actually reports: if the provider answered, the agent could not use that answer, so send the message again; if the provider itself failed, it names the provider and says your key is fine; and the key page is named only when there is no key, or the provider refused the one you set.
<!-- USER-EDITABLE SECTION END -->

### Other

- A failed turn never points at the model key when a key is set and the provider answered; the key page is named only where the status says the key is the cause (closes #140)

## [0.2.27] - 2026-12-20

<!-- USER-EDITABLE SECTION START -->
Your Model settings page now asks which wallet first. **Subscription** holds the plans you already pay for -- Claude, ChatGPT, GitHub Copilot: sign in once and your agent runs on it. **API, pay per use** holds a key you paste -- Mistral, Google Gemini, or any provider in the full list -- and you pay for what you use rather than a plan. Below them, when your piercloud can serve one, confidential inference is featured as its own choice with the one sentence that matters: your prompt is encrypted on this machine, the proxy checks the enclave before it goes, and only that enclave can read it. A provider whose attestation nothing here checks is not offered there.
<!-- USER-EDITABLE SECTION END -->

### Other

- The Model page is two sections, Subscription and API, pay per use, so a choice says which wallet it spends (closes #137)
- Confidential inference is featured as one choice, drawn from the row the relay serves through its own helper rather than from anything its name says (closes #137)
- A row served through this release's own proxy says so in words, instead of telling you your key goes to 127.0.0.1 (closes #137)


## [0.2.26] - 2026-12-20

<!-- USER-EDITABLE SECTION START -->
Your Pi settings panel draws each provider as its own label, without the relay's machine id in parentheses beside it. The id still decides where a request goes -- it stays inside the choice instead of being read out -- so a row that says "Mistral" over a model that carries another vendor's name no longer looks like the settings page disagreeing with itself.
<!-- USER-EDITABLE SECTION END -->

### Other

- The provider row shows its label, not the raw relay id (closes #132)


## [0.2.25] - 2026-12-19

<!-- USER-EDITABLE SECTION START -->
A card no longer goes on saying an update is being prepared once its install has finished: when your piercloud's own records show the converge has ended, the card says the update is in place and asks for the restart that finishes it, without waiting for a reload. And the one step that needs your passkey on your piercloud's own page -- approving the boot chain a release brings -- is now named here, with a link straight to it, instead of being invisible until you went looking.
<!-- USER-EDITABLE SECTION END -->

### Other

- Updates card: the converge's own end outranks the document's stale "applying" (closes #128)
- Updates card: a boot chain waiting for your approval names the page that can take it (closes #128)


## [0.2.24] - 2026-12-19

<!-- USER-EDITABLE SECTION START -->
While an update installs, your Updates card now shows how far it has got -- the step, and which pass of the install it is in when there are two -- instead of the same unchanged sentence for the whole conversation between your piercloud and its converge. If the card's own reads stop answering, it says so after a few seconds and keeps the last thing it read on screen, rather than going on saying it is still reading. And the offer no longer promises a restart your piercloud takes by itself: the install finishes while you keep working, and the restart that finishes it is the card's own Restart now, which it offers as soon as the install is done.
<!-- USER-EDITABLE SECTION END -->

### Other

- Updates card: the converge's whole progress line (pass pair included), and a failed read that ends in an honest wait (closes #124)
- Updates card: the offer promises the restart this card performs, never a self-restart (closes #124)


## [0.2.23] - 2026-12-19

<!-- USER-EDITABLE SECTION START -->
Your Updates card now offers Restart only when a restart is the thing that would actually change your piercloud's boot chain. If your piercloud has already restarted since the new chain was armed and it came up on the chain it was already running, the card says the update is in place and asks nothing of you -- the same sentence your piercloud's own Updates page draws, because both read the one answer the updater writes. And in the minutes between a restart and your piercloud checking itself again, the card asks nothing at all rather than promising a restart it cannot know about.
<!-- USER-EDITABLE SECTION END -->

### Other

- Updates card: the boot chain's own verdict, drawn only for the boot it is about (closes #120)


## [0.2.22] - 2026-12-19

<!-- USER-EDITABLE SECTION START -->
When an update installs but the new boot chain could not be installed, your Updates card now says so instead of offering a restart that would start the same version again: the update is in place, your piercloud keeps starting the current boot chain, and the next update tries the new one. And a card offers one thing at a time: an update that is ready to install comes before a restart left owed by the update you already run.
<!-- USER-EDITABLE SECTION END -->

### Other

- Updates card: a chain that did not take is said, not restarted, and one card asks for one thing (closes #116)


## [0.2.21] - 2026-12-19

<!-- USER-EDITABLE SECTION START -->
Your piercloud's own Updates page now drops the line it wrote when you tapped Update now as soon as your piercloud answers that tap. An update that fails says so, and nothing says "Starting the update…" under it any more; an update that installs, and one your piercloud refused, end the same way, with the verdict alone.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- A failed attempt is offered as the retry it is, and a converge that is running is said so (closes #110)


## [0.2.20] - 2026-12-19

<!-- USER-EDITABLE SECTION START -->
Your agent can now ask you to add or change a model provider. The card says which provider it is, which models it would offer and where your requests would go — "Your piercloud will start sending requests to <host>" — before you tap Approve, and nothing is written unless you do. You can also add and edit providers yourself in the Models settings: the form shows you the same summary first, refuses to save over a list that changed while you were looking, and asks for the provider's account id, with the key, exactly where one is needed.
<!-- USER-EDITABLE SECTION END -->

### Other

- Model routes: an agent's provider row is written only by the owner's tap, and the tenant adds or edits their own rows in the Models settings beside it (closes #102)

## [0.2.19] - 2026-12-18

<!-- USER-EDITABLE SECTION START -->
When you tap Install on a pi package card, the package is now actually installed for you. The install runs as your own user, from the exact bytes the card showed you: the plugin hands the request to your piercloud's helper, which fetches the package once, checks the checksum you approved, installs that copy and leaves a receipt your piercloud re-checks on every update. If the helper is not on this piercloud yet, or its permission is missing, the card tells you which of the two it is instead of failing silently.
<!-- USER-EDITABLE SECTION END -->

### Other

- Pi packages: an approved card installs through the root helper, over stdin, with no arguments — and the three refusals (no helper, sudo refusing, the helper's own reason) each answer with their own sentence (closes #99)

## [0.2.18] - 2026-12-18

<!-- USER-EDITABLE SECTION START -->
Your agent can now ask you to install a pi package, one exact version at a time. Before anything happens you see what it would install: the package, its version, its checksum and its size, on a card with Install and Decline, and the agent cannot install anything by itself. This release is the asking half only: no package is installed yet, and an approved card tells you so.
<!-- USER-EDITABLE SECTION END -->

### Other

- Pi packages: the install card resolves the exact version, shows its checksum and stages the bytes; nothing installs yet (closes #96)

## [0.2.17] - 2026-12-18

<!-- USER-EDITABLE SECTION START -->
Your Updates page tells you the update happened only when your piercloud can prove it: if two releases carry the same boot code, nothing inside the machine can tell which one started, and the page now says which version you run instead of claiming an update it cannot see. When your piercloud records the version an update came from, the page also says it: "Updated to 0.3.147001 today at 21:02, from 0.3.145001", including after the restart that finished it.
<!-- USER-EDITABLE SECTION END -->

### Other

- Updates: Updated to is claimed only for the chain the updater could prove, and the release it came from rides the record the restart leaves (closes #93)

## [0.2.16] - 2026-12-18

<!-- USER-EDITABLE SECTION START -->
Your Updates page now opens with the update that happened. After your piercloud moves to a new version the page says so in one line, in your own words and your own time: today at 21:02, or the day it happened, followed by the version it came from when your piercloud recorded one. Under that line is a single sentence about the release you run, where the same version used to be printed twice. And the bottom of the page no longer quotes an internal note from your piercloud's updater, so a restart it recorded once is not drawn as if one were waiting now.
<!-- USER-EDITABLE SECTION END -->

### Other

- Updates: the update that happened is said first, the release is named once, and the updater's log line leaves the card (closes #90)

## [0.2.15] - 2026-12-18

<!-- USER-EDITABLE SECTION START -->
The download icon below your thread list is drawn only while your piercloud really has an update to get; with nothing to get there is no icon. The Updates page no longer asks a separate question about restarting: your window is when, and the restart inside it follows, so the sentence about a restart that can leave your piercloud locked stays and the switch is gone. And when the page cannot read your piercloud's update record, it now says which of the four things went wrong instead of telling you to reload a page that will never be allowed to read it.
<!-- USER-EDITABLE SECTION END -->

### Other

- Updates: the door is drawn only when an update is there, no restart switch, and a record the card could not read says why (closes #87)

## [0.2.14] - 2026-12-18

<!-- USER-EDITABLE SECTION START -->
The card that stages a release now says who signed it, and that signature decides which door the card offers: your own build is installed here, everything else keeps its passkey approval. The Sites page of your piercloud now tells you when this piercloud has no model key set, with one link to the page that sets it, instead of leaving you to ask an agent that cannot answer. The key form answers Save where you pressed it, and a failure looks different from a save. Side chats open again on this bb. And the card no longer promises a restart that has not started: a tap that did not land says so, and a landed one is drawn from the document rather than from the tap.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- updates card: who signed a staged release decides its door, and the card names the signer (closes #76)
- Sites: the page names a missing model key, and the key form answers Save where the press was (closes #78)
- the side chat opens through bb's plugin SDK, and claims no sender bb refuses (closes #80)

## [0.2.13] - 2026-12-18

<!-- USER-EDITABLE SECTION START -->
If your piercloud runs on your own machine and you hand it a release you built yourself, the update card now offers the button that can actually install it. Before this, the card offered one action for every update — a link to your piercloud's own update page — and that page has nothing to approve for a release the platform never offers you, so the tap ended on a sentence. Now your own build is installed from the card itself: press **Update now**, your piercloud applies the release it already verified, and it restarts to finish. Updates the platform sends you are unchanged and still go through your passkey on your piercloud's own page.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- Updates: the owner's own build is tapped here, because the console never offers it (closes #70)


## [0.2.12] - 2026-12-18

<!-- USER-EDITABLE SECTION START -->
The Updates card no longer says it cannot show your updates while an update is installing: a read it could not make is not a claim about your piercloud, and the card comes back by itself instead of waiting for a reload. When an update does not finish, the card now names the step it stopped at, in the words that step itself wrote. It no longer calls your piercloud up to date beside a count of your operating system's packages — the release and your packages are two separate things, and each count now says which one it is. If your piercloud's agent is not running, the card says so in plain words, and a message that cannot reach it answers with a sentence instead of an error string.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- Updates: a read that failed is not a claim about the piercloud, a failed update names the step its converge stopped at, and a missing agent is said in plain words (closes #66)


## [0.2.11] - 2026-12-18

<!-- USER-EDITABLE SECTION START -->
Your piercloud's home card now tells you when an update did not finish. If you approve an update and it stops part-way, the card says so in the same words your piercloud's own update page uses, names the version your piercloud still runs, gives the reason in one line, and offers the same approval again to retry it; before this, the card kept saying the update was installing and then showed nothing at all. An approval you tap a few minutes late still works, because the card waits as long as it says it will. And the certificates card says one sentence per name, in your own terms.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- The home card says what did not finish, and a tap's promise stops with the document (closes #56)
- The Certificates card says one true sentence per node, the logs say why they could not be read, and a failed update is not unreadable (closes #52)
- The approval card outlives the CLI: 11 minutes, and a sentence instead of a headers timeout (closes #54)


## [0.2.10] - 2026-12-17

<!-- USER-EDITABLE SECTION START -->
**Add a passkey** in the Terminal and admin access panel now takes you to the page where you make it: one tap opens your piercloud's Teleport passkey page in a new tab, the same way the first passkey was made. The sentence that used to appear under the buttons, saying the passkey that already signed in was still there, is gone; so is the extra link you had to press. What stays is the one message that matters: if the other passkeys on your admin account could not be put back, the panel says so and tells you to add them again.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- Add a passkey opens the slice's Teleport passkey page in a tab of its own (closes #48)


## [0.2.9] - 2026-12-17

<!-- USER-EDITABLE SECTION START -->
The Updates card says one thing at a time while an update runs. A failed attempt that a later attempt has already replaced is no longer drawn beside the install that replaced it; what the card says about a restart waits until the install finishes instead of promising one mid-flight; and a restart the slice still owes now has a **Restart now** button, with a line under it saying what waits if you do not press it.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- Updates card: a superseded failure and a premature restart claim leave the running install's side, and the owed restart says Restart now (closes #44)


## [0.2.8] - 2026-12-17

<!-- USER-EDITABLE SECTION START -->
After the one approval, home and the Updates page show what the update is doing: a progress bar (Preparing, Installing with a percent and the time left, Ready to restart), then a 60-second restart countdown with Restart now and Not now (tonight in your window, or in an hour), a line saying whether your piercloud opens by itself after the restart or asks for your passkey, and "Updated to <version>" with what changed once it is back.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- A progress bar, the restart countdown with Restart now and Not now, and Updated to (closes #41)


## [0.2.7] - 2026-12-17

<!-- USER-EDITABLE SECTION START -->
- **A card whose target is already gone resolves itself.** An agent asked its thread to remove a test provider plugin, the plugin was removed over the tenant's own API while that request was on its way, and the approval card asking the owner to decide it stayed up for its whole ten-minute bound, with the agent's tool call waiting behind it (closes #35). For the two verbs that can already be done, `uninstall` and `disable`, bb's own plugin table is read before anything is drawn: an action the table shows as done answers `uninstalled` / `disabled` with a sentence saying the plugin was already gone, and no card is raised at all. A read that fails is never the same claim: a table it could not read raises the card as before.
- **And a card that goes stale while it is up is withdrawn.** The server artifact re-reads the same table on a 2 s bound while the card waits; when the premise stops holding it aborts `bb.ui.requestInput`, which is what cancels bb's own interaction, so the card leaves the thread and the host answers the verb's status.
- **One question is one card.** The same sentence typed twice used to raise two cards, because each request raised its own. A second request naming the same thread, verb, id and fingerprint now waits on the card already up and reads that one answer.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- Every offer is the one approval on the piercloud's update page (closes #39)


## [0.2.6] - 2026-12-16

<!-- USER-EDITABLE SECTION START -->
<!-- Add your curated release notes here. -->
<!-- USER-EDITABLE SECTION END -->


## [0.2.5] - 2026-12-14

<!-- USER-EDITABLE SECTION START -->
- **bb commands for the agent.** pc-agentd's new `bb_command` tool commits a `bb.cli-request`; the bridge runs it here, inside bb as pc-bb, in the thread's own workspace, and answers with the new `bb-cli-result` op. Until now the tenant's agent was told by the Tasks, Automations and memory skills to run `bb tasks ...` / `bb automation ...`, and the dev zone's `bb` refuses every verb but plugin authoring: the agent was told it could plan work and schedule itself and could not (pc-tenant #1787).
- **What may run is one table, and it is deny-by-default.** `projects list`; `tasks list|show|create|comment`; `automations list|show|create|pause|resume|run`. argv is built here from validated values, never from a shell string, and a field the table does not name is refused before the CLI is spawned.
- **A scheduled run the agent creates is an agent automation.** `script` and `scriptFile` are refused by name: script mode runs a stored script on the slice as pc-bb, outside the harness, and stays a thing a person does in bb's UI, where they see what runs and as whom.
- **`protocol/pc-agent-1.json` re-vendored** with the `bb.cli-request` event and the `bb-cli-result` op (sha256 `35279de43019fd02a29ece6cac85b57c16a1d6999f97c7669b6410cd511e1876`).
<!-- USER-EDITABLE SECTION END -->

### 🚀 Features

- *(bridge)* Run the bb plugins' own commands for the agent, bb-cli-result (closes #20) ([#21](https://github.com/piercloud-net/bb-plugin-pc-agentd/pull/21))


## [0.2.4] - 2026-12-14

<!-- USER-EDITABLE SECTION START -->
- **pi's three choices on bb's own icons.** Fork into new thread (on an answer) and Edit message (on a message you sent) now ask what to do with the part of the conversation left behind: no summary, pi's default branch summary, or a summary with your own focus. The question is a card in the thread, asked right after the fork; a fork at the last answer leaves nothing behind and asks nothing.
- **Rewind here… is gone.** The extra message action and its side panel are removed, with the `rewind.arm` rpc and `deriveProviderOptions`: bb's own Edit message is the rewind.
- **How it works.** The fork lands at once with no summary (bb's fork request has a two-minute clock and its edit refuses while a card is open), then the card asks. Summarize forks again from the same point with pi's branch summary and the thread follows it; No summary, a closed card or a summary that fails keep the first fork. The edited message waits for the choice, so the summary is in context before it runs.
- **`protocol/pc-agent-1.json` re-vendored** with the fork answer's `left` (sha256 `3b306ea21b8371947428eda675fb48c3c5a92e07a0a10868265b18edd308ce48`).
<!-- USER-EDITABLE SECTION END -->


## [0.2.3] - 2026-12-14

<!-- USER-EDITABLE SECTION START -->
- **Rewind here…** A message action on your own messages goes back to that point of the conversation with pi's three choices for the branch left behind: no summary, pi's default branch summary, or a summary with your own focus. bb's own edit flow then lets you change the message and send it again from there.
- **`fork: "checkpoint"`.** The bridge now reports each turn's checkpoint (`providerCheckpointId`, the answer entry pc-agentd names on `turn.completed`) and answers `thread/fork` with pc-agentd's `fork` op, so bb can branch from an earlier turn. A summary is written before the fork; a failed summary refuses the fork and writes nothing.
- **`protocol/pc-agent-1.json` re-vendored** to the daemon's artifact with the `fork` op and `create.fresh` (sha256 `6dd6bc20e8497ee811b30c2f6f044c9f104c74eebb8f19f11a1d8219e0ec55bf`).
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- Go back to an earlier message with pi's three choices for the branch left (closes #13)


## [0.2.2] - 2026-12-14

<!-- USER-EDITABLE SECTION START -->
- **A steer goes into the run.** A message typed while the agent is working is no longer held and replayed: the bridge advertises `steerMode: "inject"`, hands the text to pc-agentd's `steer` op (pi-durable places it after the tool call in flight, inside the same run), and tells bb the text was taken by the running turn, so the row reads "Steer" instead of staying pending. What the bridge used to do — hold every steer and submit it as its own turn at the turn's boundary — was the fan-out where a stuck thread "continued to send all the 'continue'" when it unblocked.
- **No queue behind a turn.** A steer with nothing running to join answers bb's staleTurn hint (and so does the daemon's own `conflict` refusal), so the text opens an ordinary turn instead of waiting on a queue that does not exist.
- **`protocol/pc-agent-1.json` re-vendored** to the daemon's current artifact: `steer`, `tool.progress`, `skills` and `side-chat-result`, byte-identical again.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- A message typed while the turn runs goes into that turn (closes #9)


## [0.2.1] - 2026-12-14

<!-- USER-EDITABLE SECTION START -->
- **Add a passkey** in the admin access panel goes through the slice door instead of linking the account page (which asks for a re-auth with a passkey the person may not hold): the tap POSTs the door's additive verb, opens the page it answers, and says whether the passkeys already on the account were put back.
- **A running tool call shows its output**: pc-agent/1 gains `tool.progress`, a cumulative snapshot of what the call has written, and the bridge maps it to bb's `command.outputSnapshot` on the id the call opened. The event is in the vendored schema, so the suite validates every frame both ways.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- Add a passkey through the slice door, and a running call shows its output (closes #6)


## [0.2.0] - 2026-12-14

<!-- USER-EDITABLE SECTION START -->
- **TypeScript, strict.** `src/{app,host,server}.ts` and `test/*.ts` replace the JavaScript. bb picks a plugin entry's esbuild loader from its extension, so the `bb` block now names `.ts` and the build is unchanged: types are erased, nothing extra runs on a slice. `tsc --noEmit` in `strict` mode (`npm run check`, and a CI `typecheck` job) checks it, and the suite runs the TypeScript directly through node's own type stripping, so the package keeps its zero dependencies.
- **Re-synced with the source that has been serving piercloud slices**, which is where the last two weeks of fixes went. The user-visible ones: one bb item per committed assistant message, so a turn's answer is drawn after its narration; a thinking block is opened when the model begins it and closed when its text commits, so bb shows the block's real length instead of "Thought for 15 ms"; steered text is queued under its own `clientRequestId`; the plugin's skills are announced; and the updates, rate-limit records and Certificates cards with the side chat and the model-key section.
- **The eight model-facing strings that called the person "owner" now say "they" / "them"**, matching the daemon's own copy: the person is named by their display name, never by a role.
- **Package name back to `bb-plugin-provider-pi-durable`**, so the derived plugin id stays `provider-pi-durable` — the id every slice's install path, staging directory and RPC call already names. 0.1.1's rename never reached a slice; the repository keeps its name.
- **`protocol/pc-agent-1.json` re-vendored**: the `skills` and `side-chat-result` verbs and the `reason` a `respond` frame answers with.
- **Licence and hygiene**: MIT kept, `SPDX-License-Identifier` on every source file, the internal references in the comments generalised, and the gitleaks rule file rewritten for current gitleaks and the `.ts` sentinels.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- TypeScript, strict, and the single source (closes #3)


## [0.1.1]

- **Renamed** to `bb-plugin-pc-agentd`: the plugin is the client of a `pc-agentd` daemon over
  `pc-agent/1`, and the name now says so. The plugin id is `pc-agentd` (bb derives it from the
  package name), and on a slice the plugin lives at `/opt/pc-bb/plugins/pc-agentd`. The repository
  moved too; GitHub redirects the old URLs. The **provider id stays `pi-durable`**: bb stores it per
  thread (`threads.provider_id`) and threads already on a slice carry it.
- **Relicensed to MIT.** All copyright is ours, so this is a relicense of our own code; v0.1.0 stays
  published under Apache-2.0 and is not rewritten.
- **Display name** is `Pi Durable (piercloud)` (bb menu, provider registration, README).
- **A missing daemon is refused legibly**: the first turn says what is missing (the pc-agentd daemon at
  its socket), what the errno means, and what to do (`systemctl status pc-agentd` on a slice), instead
  of handing over Node's bare `ENOENT`.
- Adds `docs/protocol.md`, the one-page human version of the wire contract, next to the authoritative
  `protocol/pc-agent-1.json`.
- No behavioural change in the bridge otherwise.

## [0.1.0]

- First release of the adapter as its own repository: the bb host/server/app
  artifacts extracted from the private slice-provisioning repository that carried
  them (source commit d7a482c9, extraction head f19c3120), with the internal
  roadmap tags and private-repository references generalised, the pc-agent/1
  schema vendored under `protocol/`, and the Apache-2.0 licence applied.
- No behavioural change: the plugin id, the provider id, the `bb` manifest block
  and the five staged files are byte-identical to the copy this replaces.
