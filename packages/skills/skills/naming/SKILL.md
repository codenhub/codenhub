---
name: naming
description: Generates, researches, and judges names for anything people will say, type, or recognize, such as products, apps, companies, brands, agents, AI models, libraries, packages, CLIs, tools, projects, features, and codenames. Use when asked to name or rename something, suggest or brainstorm names, decide whether a name is good, compare candidate names, check a name for collisions or availability, or design a family of related names. Also covers naming code identifiers such as variables, functions, and modules.
---

# Naming

A great name is a compressed story. It points at one true thing about what it names, through a word that is short, sayable, and ownable, so that hearing it once is enough to remember it and connect it to the thing. Docker is a dock worker who loads containers. Helium is the lightest noble gas, for a lightweight browser. Haiku, Sonnet, and Opus run from a three-line poem to a 14-line poem to a major work, so the name tells you the model's size. Every recommendation this skill produces has to be able to tell its story in one sentence.

The default failures this skill exists to stop:

- **Description mush.** `TaskFlowManager`, `CodeAssist Pro`, `SmartSync`. It describes the thing, can't be owned, and everyone forgets it.
- **Cliché mythology.** Atlas, Apollo, Hermes, Phoenix, Titan, Orion, Nexus, Nova, Zenith, Aether, Vertex, Prism, Lumina, Echo, Spark, Pulse, Forge, Sentinel. Hundreds of products already use these. Use one only when its story fits better than anything else and the field isn't already crowded with it, and say why.
- **SaaS affixes.** `-ify`, `-ly`, `-hub`, `-io`, `-flow`, `-stack`, `-base`, `-AI`, `Get-`, `Try-`, a dropped final vowel. They make a name look generic. They don't make it distinctive. A category word is different: Zendesk and Chatwoot say what they are through "desk" and "chat", and work because the other half is distinctive and the whole stays short.
- **Invented facts.** A myth, etymology, or translation stated from memory and wrong. Verify every origin story before you rest a recommendation on it.
- **An unranked list.** Forty names with no pick and no reasons. The user needs a recommendation, a shortlist, and the reasoning behind each.

## Brand Names Or Identifiers

First decide which kind of name this is.

- **Brand names** are names people say out loud, recommend, search for, and recognize: products, apps, companies, agents, models, published libraries and packages, CLIs, services with their own identity, and codenames. The rest of this skill covers these.
- **Identifiers** are names read only inside code: variables, functions, classes, files, internal modules, database columns. Name them literally. Say what the thing is or does in the domain's own vocabulary, follow the project's conventions, use one term per concept, and match length to scope: short names for small scopes, full words for wide ones. Leave out metaphor and wordplay. A function called `heron()` makes every reader stop and look it up.

Some things need both. A package can have a brand name (`Zod`, `Vite`) while the code inside it uses literal identifiers. If you can't tell which kind the user wants, ask.

## Workflow

### 1. Understand The Thing

Before generating anything, find out:

- **What it does**, in one plain sentence, and **how it works**, since mechanism is often where the best metaphor is (Docker, Tor's onion layers).
- **Who uses it** and the languages and markets they work in.
- **The feeling or promise.** Fast, calm, powerful, playful, trustworthy, rebellious. Pick one or two words.
- **The essence.** The single attribute that would be true of this thing and not of its competitors.
- **The category's names.** Look at what competitors are called, so the new name stands apart from them.
- **How literal.** Whether someone should guess the category from the name. From most to least literal: descriptive (Zendesk, AnyDesk), suggestive (Intercom, LogMeIn), arbitrary (Apple, Notion), and invented (Kodak). This choice changes every candidate, so settle it before generating a full round: a round at the wrong level is wasted however well it's researched. When the request and the material don't settle it, your first reply asks, with a sampler of two names per level for the user to react to, and stops there. Label sampler names as unchecked illustrations of a level, not proposals; they need no research, but leave out any you already know is taken or famous. In the same reply, ask only the two or three other open questions whose answers would change the candidates most, each with the default you'll use, and state the rest as assumptions the user can correct.
- **Constraints.** Package registry, domain, maximum length, an existing family or brand to fit, naming guidelines already on record, and names the user already likes or has ruled out. Record which ones are hard requirements, such as a free npm name or a domain. When a constraint can be read two ways, such as "no desk" meaning no "-desk" ending or no "desk" anywhere, restate your reading before generating, since the wrong one silently removes a whole family of names.
- **What gets a name.** When the request covers parts with different audiences, such as an app people say out loud and the protocol or library developers read, offer a name for each. A story-heavy name can suit the protocol while the app needs one that says what it does.

In a codebase, read the README, the package manifest, existing names, and any branding or naming docs before asking anything. Ask the user only about what the material doesn't answer and what would change the result. Taste belongs to the user: if they've named things they like, treat those as the strongest signal.

### 2. Generate Broadly

Write down the attributes from step 1: function, mechanism, feeling, promise, audience. Then work each one through several source lanes:

- **Myth and religion.** Figures, creatures, places, and objects from Greek, Roman, Norse, Egyptian, Mesopotamian, Hindu, Buddhist, Chinese, Japanese, Celtic, Slavic, Yoruba, Polynesian, Mesoamerican, Jewish, Christian, and Islamic tradition. Go for the specific story that matches (Ariadne's thread, Huginn the raven of thought, the Golem), not the most famous god.
- **History.** People (Claude, widely read as a nod to Claude Shannon; Ada; Turing; Hypatia), cities and empires (Alexandria, Samarkand, Byzantium), and artifacts (Rosetta, Antikythera, Quipu, Codex).
- **Science and phenomena.** Elements, minerals, particles, astronomy, weather, biology, mathematics, and named effects (Helium, Obsidian, Googol, Mycelium, Doppler).
- **The field itself.** Objects, tools, trades, places, and actions directly related to the thing (Cursor, Docker, Blender, Steam).
- **Language roots.** Latin, Greek, Sanskrit, Japanese, Romance-language, and other words whose meaning fits (Manus is Latin for "hand", Vista is "view", Meta is "beyond").
- **Arts and culture.** Musical and literary forms, archetypes, and roles (Opus, Sonnet, Rockstar).
- **Nature.** Animals, plants, and landscapes whose behavior or character matches the thing.
- **Coined forms.** Blends (Netflix, Pinterest), phrase fusions that join a field word to a particle (LogMeIn, Hopin), misspellings or truncations of a meaningful word (Google from googol), and invented words built from alternating consonants and vowels (Kodak, Xano).

When the user brings names to judge, compare, or check, start at step 3 with their names, and generate new ones only if they ask or every name fails. Otherwise, generate 30 to 60 candidates across at least four lanes before judging any of them. Breadth across lanes beats synonyms within one lane: everyday words from the field are the easiest to think of and the most often taken, so if most of your pool comes from one lane, generate more in the others before moving on. For seeds, techniques, and the cautions that go with each lane, read [references/sources.md](references/sources.md).

For blends and phrase fusions, run `node scripts/screen-names.mjs --roots <words> --particles <in,on,up> [--avoid <competitors>] [names]` from the skill directory to build every combination of the field's words, and to flag length, syllables, endings that read as another word, letters doubled at the join, and closeness to competitors' names. Its flags are traits to weigh against what the name gains, not cuts: a short name that reads as "asking" without the "g" can still be the best one. Choose from its output with judgment; it can't tell a good name from a bad one.

Then screen the pool on say-and-spell, length, and fit to the brief before checking availability. Availability decides which good names survive, never which names count as good: a pool narrowed by free domains first fills with long, awkward compounds.

### 3. Research

Do this for every name you will present, the pick and each alternative, and for any candidate you're unsure about:

- **Verify the meaning.** Confirm the myth, etymology, or translation, and the pronunciation of any existing word you use, from a reliable source before presenting the name, whether as the pick or an alternative. A compound or phrase of common words, such as Doorkey or LetMeOver, needs no pronunciation source beyond its parts. For a coined name, give the pronunciation you intend and label it as proposed. If you can't confirm a story, drop the candidate or list it under rejected names with "unverified" as the reason.
- **Check collisions.** Search the web for the name together with the category's general term, not only your niche: "docket task queue" finds a Python task queue named Docket that "docket postgres queue" misses. Search the name alone too: when the search engine corrects it to a competitor's name, everyone who hears your name ends up there. A product with the same name and purpose in another language ecosystem or country still collides. Check the registry the thing will ship in (npm, PyPI, crates.io, app stores, and so on), GitHub, and the obvious domains. Record each collision's purpose, prominence, and evidence of current activity or dormancy, with sources, then apply the collision gate in step 4. Missing evidence leaves activity unresolved and does not qualify a candidate for the dormant-project exception.
- **Check other languages.** Look up the name, and words that sound like it, in the audience's major languages, including slang. Mist is manure in German. A name that's harmless in English can be crude, sacred, or comical somewhere else.
- **Flag trademark risk.** Note obvious registered marks in the same class. This isn't legal clearance, and say so when the stakes are commercial.
- **Check availability with the script.** Run `node scripts/check-availability.mjs [--tld com,dev,app,io] [--skip npm,scope,github] [--json] <names>` from the skill directory; it needs Node.js 18 or newer and network access, and `GITHUB_TOKEN`, when set, raises GitHub's limit. Subagents run the same script, so every result means the same thing. Without a token, GitHub allows 60 lookups an hour shared by every run on the machine: when the GitHub CLI is installed and signed in, set `GITHUB_TOKEN=$(gh auth token)` for the run; otherwise have subagents pass `--skip github` and check GitHub yourself for the finalists only. When lookups come back unknown from a rate limit, rerun only those after a minute. Report its three answers as they are: "free" means no registration record, not for sale, since a registry can hold a domain back or price it as premium; "unknown" is never free, whether from a rate limit, a timeout, or a domain ending with no registration lookup, which falls back to DNS that can prove a domain taken but never free. The script sends every name to the registries and GitHub; when the user has said a name is confidential, ask before running it. Where it cannot reach them, as in a sandbox without internet access, report every name as unchecked and list the checks for the user to run.
- **Check npm beyond the bare name.** npm refuses to publish a new unscoped name that matches an existing one once punctuation is removed, or that sits a letter or two from a popular package, and it applies this only at publish time. Note a popular package close to the name, recommend shipping libraries under the scope, which the rule doesn't touch, and say that only publishing a placeholder proves the bare name is usable.

When your searches are limited, run the meaning and collision checks once for every name you will present before searching further on any one name.

If you can't search the web or query registries, say exactly which checks weren't done instead of implying the name is free.

### 4. Screen And Rank

Cut any candidate that fails a gate, except a near miss kept as an alternative under the rule below:

- **Collision.** A known product in the same or an adjacent field already has the name. The exception is a small dormant project: disclose it, verify that the intended registry identifier is available when one is needed, and explain why confusion is unlikely before keeping the candidate. Active or famous products do not qualify for the exception. Dormancy alone does not establish availability or legal clearance. When activity or confusion remains unresolved, treat the collision as an unresolved doubt under the rule below.
- **Say-and-spell.** Someone who hears it once can't type it correctly, or someone who reads it once can't say it.
- **Bad meaning.** It's crude, offensive, or ridiculous in a major language of the audience.
- **Length.** It runs past a length limit the user set. Without one, more than three syllables or about ten letters is a trait to weigh, not a cut: keep such a name only for a strong reason, and name the reason.
- **No story.** You can't say in one sentence why this name fits this thing.
- **Requirements.** It misses a hard requirement the user set in step 1, such as a free npm name or domain.

The recommended name passes every gate you could check. When no candidate passes every gate you could check, say so and recommend none, not even as a provisional, preferred, or leaning pick; present the strongest candidates as alternatives with their misses named, and generate a new round if the user wants one. A gate you couldn't check, such as a registry you couldn't query, is neither a pass nor a miss: name it as unchecked, and don't imply the name is available or cleared. A concrete doubt your research turned up and couldn't resolve, such as a dictionary listing a possible slur, counts as a miss until someone resolves it. A mitigation, such as registering a likely misspelling, reduces the harm of a miss but doesn't make it a pass, since the owner pays for the miss every time the name is said. A strong candidate that misses one gate narrowly can appear only as an alternative, with the miss and its mitigation named.

Rank the survivors by these strengths, as judgments rather than added-up scores:

- **Fit.** How directly and truly the story maps to the essence. A name that's exactly right for one attribute beats one that's vaguely right for all of them.
- **Distinctiveness.** It stands out in its category. A common word used in an unexpected field (Apple in computers, Notion in software) is distinctive. The same word in its literal field isn't.
- **Sound.** It's pleasant and has the right energy when said out loud. Use the sound guidance below.
- **Reach across languages.** It's easy to say and spell for the intended audience.
- **Brandability.** It suggests a mark or image (an animal, an object, a strong initial letter), and it can grow into a family, a verb, or sub-products.

### 5. Present

Lead with the recommendation, or with the statement that no candidate passed, then two to four alternatives that take meaningfully different directions, ideally from different lanes, not variations of the pick. Present only names you put through step 3; the level sampler from step 1 is the one exception, since it illustrates levels and proposes nothing. A candidate you didn't verify or check belongs under rejected names, or in a list for the next round, not among the alternatives; a name whose origin or pronunciation you would have to mark "not verified" is one you didn't verify. For each, give:

- the name and its pronunciation, sourced for an existing word, labeled as proposed for a coined one, and plain for a compound of common words;
- its origin, verified, in one line;
- why it fits this thing, as a one-sentence story, and the name in the sentence people will say, such as "use <name> to reach your home computer instead of TeamViewer", which shows whether it works as the kind of name the user asked for;
- risks, including the weaker sides of its sound and its reach across languages;
- what you checked for collisions and availability and what you found, with the checks you couldn't run named as unchecked.

Then list notable rejected candidates with a reason for each in a few words, so the user can see the search and steer it. Ask what they like or dislike, and in the next round lean toward the lanes and sounds they respond to.

Example of one finalist (illustrative; re-run the checks for real use):

> **Escrow** (ES-kroh), for a Postgres job queue that enqueues a job only if the app's transaction commits. Origin: from Anglo-French _escroue_, a scroll or deed; in law, something a third party holds and releases only once a condition is met. Fit: the job is held and released to workers only if the transaction commits, the one promise a separate queue can't make. Sound: two syllables, one common spelling, and it works as a verb ("escrow a job"). Risks: searches will mix in payment and fintech results; non-native English speakers may not know the word. Checked: no job-queue library uses the name; npm `escrow` is an empty placeholder, so it would ship scoped; domains and trademarks weren't checked.

## Sound

These effects are tendencies documented across languages, not laws. Use them to match the name to the feeling from step 1:

- Front vowels (the short "e" in Zed, the "i" in Figma) suggest small, quick, light, and precise. Back vowels (Opus, Apolo, Docker) suggest large, deep, steady, and powerful.
- Hard stops (k, t, p, b, d, g) and the letters z and x feel sharp, fast, and punchy, as in Docker, Zed, Xano, and Tor. Liquids and nasals (l, m, n, r) and soft sibilants feel smooth and calm, as in Notion, Zen, and Manus.
- Names built from alternating consonant and vowel syllables (A-po-lo, Ma-nus, Xa-no, Ge-mi-ni) travel well across languages. Consonant clusters (str, thr), "th", the w/v contrast, silent letters, and dropped vowels (Flickr, Tumblr) cause misspelling and mispronunciation outside English.
- An unfamiliar Latin- or Greek-looking word sounds like a medicine or a protein (Pronuba, Desmin). That suits a protocol or a research tool better than a product people recommend to each other.
- A name gets stuck in memory through rhythm and repetition (YouTube, Coca-Cola), a strong initial letter, or a single surprising sound.

## Families And Renames

- **Families.** When names will multiply, such as model sizes, product tiers, releases, or sibling packages, choose a system with an order built into it, such as size (Haiku, Sonnet, Opus), the alphabet, or a numbered sequence. Then each new name explains itself. Members must be hard to confuse with one another in speech and in writing; Violin and Viola fail that test.
- **Renames.** Renaming something already published or depended on changes public surface: imports, URLs, package names, search results, and what people remember. Present the rename as a decision with its migration cost, and get approval before changing anything. In a codebase, record the decision where the project records decisions.
