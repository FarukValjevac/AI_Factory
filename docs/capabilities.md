# Capabilities

What a model can be asked to do. Every model in [factory/models.yml](../factory/models.yml) lists the capabilities it is a candidate for, and routing picks a model per capability: your coding agent for all text and image input, a paid model for `speech` when voice is switched on, and none for `image_generation`, which is off. The list itself is `CAPABILITIES` in [src/models/registry.ts](../src/models/registry.ts); a test keeps this page in step with it.

Each capability has one example task and a note on what good output looks like, so an eval can score it.

## planning

- **Example:** turn "users can split a bill by percentage" into a spec with acceptance criteria and a plan of small tasks.
- **Good output:** every criterion can be checked by a test or a command; tasks touch few files each, say how to verify, and list their dependencies; nothing is invented that the request did not ask for.

## coding

- **Example:** implement one plan task: add percentage splits to the expense service, with its tests.
- **Good output:** the change compiles, the project's checks pass, it is the smallest change that meets the task, and it follows the code around it.

## review

- **Example:** review a pull request's diff against its spec, with no other context.
- **Good output:** each finding names a file and line, says why it matters and is real (no style noise); a missed acceptance criterion or a security problem is never approved.

## tests

- **Example:** write tests for the percentage split, including rounding and a split that does not add up to 100%.
- **Good output:** the tests fail without the change and pass with it, cover the edge cases, and test behaviour instead of internals.

## docs

- **Example:** update the usage guide for a new command.
- **Good output:** correct against the code, short, in plain words, with a runnable example; no claims the code does not back.

## summaries

- **Example:** summarise a job's log and the review rounds into five lines for the owner.
- **Good output:** the outcome first, then what needs a decision; every fact appears in the source; nothing important left out.

## translation

- **Example:** translate the app's English interface strings into German.
- **Good output:** natural wording in the target language, the same meaning and tone, placeholders and markup kept intact.

## image_understanding

- **Example:** compare a screenshot of the running app with the design mock-up and list the differences.
- **Good output:** the differences that matter (layout, missing elements, wrong text), located on the screen, without guessing at what is not visible.

## image_generation

- **Example:** draw three logo options for a decision card.
- **Good output:** matches the brief, readable at small size, no garbled text, distinct options.

## speech

- **Example:** transcribe the owner's voice message from Telegram and extract the request.
- **Good output:** a faithful transcript, names and numbers right, and the request stated in one line.
