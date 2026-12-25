# Changelog

## [1.9.0](https://github.com/FarukValjevac/AI_Factory/compare/v1.8.0...v1.9.0) (2026-12-25)


### Features

* the reviewer names every place of a repeated mistake ([#601](https://github.com/FarukValjevac/AI_Factory/issues/601)) ([3239116](https://github.com/FarukValjevac/AI_Factory/commit/3239116e5a37dd9af7206cdbd04beb69c0e219c2)), refs [#502](https://github.com/FarukValjevac/AI_Factory/issues/502)


### Bug Fixes

* close four gaps in the attribution check ([#598](https://github.com/FarukValjevac/AI_Factory/issues/598)) ([2126cc9](https://github.com/FarukValjevac/AI_Factory/commit/2126cc90de9372f0ca384637017dbf1174622c5f)), refs [#575](https://github.com/FarukValjevac/AI_Factory/issues/575)

## [1.8.0](https://github.com/FarukValjevac/AI_Factory/compare/v1.7.0...v1.8.0) (2026-12-25)


### Features

* an owner's own rule can send work to the factory ([#587](https://github.com/FarukValjevac/AI_Factory/issues/587)) ([e633f96](https://github.com/FarukValjevac/AI_Factory/commit/e633f962f37f28488a15a2961587e3bbe8024a3c))


### Bug Fixes

* factory cost says when a cloud session has no numbers ([#592](https://github.com/FarukValjevac/AI_Factory/issues/592)) ([1eda08e](https://github.com/FarukValjevac/AI_Factory/commit/1eda08e464b09df7ed0926928074a658591a84a5)), refs [#590](https://github.com/FarukValjevac/AI_Factory/issues/590)

## [1.7.0](https://github.com/FarukValjevac/AI_Factory/compare/v1.6.2...v1.7.0) (2026-12-25)


### Features

* a fresh conversation per issue and at most two full reviews ([#583](https://github.com/FarukValjevac/AI_Factory/issues/583)) ([35a3be2](https://github.com/FarukValjevac/AI_Factory/commit/35a3be28142550135664ae2357efec376ac6ae17))

## [1.6.2](https://github.com/FarukValjevac/AI_Factory/compare/v1.6.1...v1.6.2) (2026-12-25)


### Bug Fixes

* the budget answer of the kickoff sets the caps ([#582](https://github.com/FarukValjevac/AI_Factory/issues/582)) ([2b93b0b](https://github.com/FarukValjevac/AI_Factory/commit/2b93b0b391876114245af20af05a2b79d6966942))

## [1.6.1](https://github.com/FarukValjevac/AI_Factory/compare/v1.6.0...v1.6.1) (2026-12-25)


### Bug Fixes

* the attribution check stays fast on very long commands ([#578](https://github.com/FarukValjevac/AI_Factory/issues/578)) ([1185b77](https://github.com/FarukValjevac/AI_Factory/commit/1185b773604a77eebf4bc21ba0df790e8a0018b5))

## [1.6.0](https://github.com/FarukValjevac/AI_Factory/compare/v1.5.0...v1.6.0) (2026-12-25)


### Features

* queued jobs go on after a usage limit resets ([#562](https://github.com/FarukValjevac/AI_Factory/issues/562)) ([8f9f8c7](https://github.com/FarukValjevac/AI_Factory/commit/8f9f8c7f0a08956d18fdc5516f0ad79e2d0cdc40))


### Bug Fixes

* attribution check reads more spellings and refuses less by mistake ([#574](https://github.com/FarukValjevac/AI_Factory/issues/574)) ([6f836ac](https://github.com/FarukValjevac/AI_Factory/commit/6f836ace6dee98751722972b1215093f2a022c50))

## [1.5.0](https://github.com/FarukValjevac/AI_Factory/compare/v1.4.0...v1.5.0) (2026-12-25)


### Features

* a switch keeps Claude attribution out of GitHub texts ([#566](https://github.com/FarukValjevac/AI_Factory/issues/566)) ([62cb5a2](https://github.com/FarukValjevac/AI_Factory/commit/62cb5a22dc595d2112ebec3f1aa2c6b9a4cf071f))
* owner defaults answer the kickoff in every project ([#568](https://github.com/FarukValjevac/AI_Factory/issues/568)) ([9881fc3](https://github.com/FarukValjevac/AI_Factory/commit/9881fc38b8122f78fac2be07b4dbabda12bbe826))
* working rules and first setup come with the factory commands ([#571](https://github.com/FarukValjevac/AI_Factory/issues/571)) ([584c7e0](https://github.com/FarukValjevac/AI_Factory/commit/584c7e0315ea06ddee6fe2d05c7a43bdf1287c3a))


### Bug Fixes

* check a clean Mac before each release, not before each merge ([#573](https://github.com/FarukValjevac/AI_Factory/issues/573)) ([4529afc](https://github.com/FarukValjevac/AI_Factory/commit/4529afc79c5422b6fbe2324eb447b1951f060097))

## [1.4.0](https://github.com/FarukValjevac/AI_Factory/compare/v1.3.0...v1.4.0) (2026-12-24)


### Features

* a job goes on by itself after a usage limit resets ([#560](https://github.com/FarukValjevac/AI_Factory/issues/560)) ([0f8af9d](https://github.com/FarukValjevac/AI_Factory/commit/0f8af9d73887a5cb331c07bfe2013b8bd4018ba2))
* the factory notes what holds it up and turns what repeats into issues ([#559](https://github.com/FarukValjevac/AI_Factory/issues/559)) ([e80680d](https://github.com/FarukValjevac/AI_Factory/commit/e80680d14b5237aa28e99fc5090091e093fa3807))


### Bug Fixes

* a check that hits its time limit stops with everything it started ([#555](https://github.com/FarukValjevac/AI_Factory/issues/555)) ([b489f91](https://github.com/FarukValjevac/AI_Factory/commit/b489f9149c6eeb6b3e5a414e95b38625472353be))
* a helper that never started frees its place after five minutes ([#551](https://github.com/FarukValjevac/AI_Factory/issues/551)) ([3ec448c](https://github.com/FarukValjevac/AI_Factory/commit/3ec448cc22d92a9ac36a819fe12544f8abeabcbc))
* a push after a merge and prefixes before git and gh no longer get past the guard ([#556](https://github.com/FarukValjevac/AI_Factory/issues/556)) ([df59bc1](https://github.com/FarukValjevac/AI_Factory/commit/df59bc1a379aa9f5269c736cd804e057fea281dd))
* the guard for main reads nested quotes and comments as a shell does ([#546](https://github.com/FarukValjevac/AI_Factory/issues/546)) ([d8b67fc](https://github.com/FarukValjevac/AI_Factory/commit/d8b67fc071123266f76330bea7da04ebe9b3c4e6))

## [1.3.0](https://github.com/FarukValjevac/AI_Factory/compare/v1.2.0...v1.3.0) (2026-12-24)


### Features

* a project moves between the cloud and a computer ([#530](https://github.com/FarukValjevac/AI_Factory/issues/530)) ([5b9e7d5](https://github.com/FarukValjevac/AI_Factory/commit/5b9e7d5162ac16985d51f5e252232e526729fc9c))
* switch Telegram off and on without removing the setup ([#533](https://github.com/FarukValjevac/AI_Factory/issues/533)) ([ec97dc4](https://github.com/FarukValjevac/AI_Factory/commit/ec97dc48442c88a5957b0fca43833edd18960f20))


### Bug Fixes

* /factory:run and factory merge work in cloud sessions ([#527](https://github.com/FarukValjevac/AI_Factory/issues/527)) ([8e1be1e](https://github.com/FarukValjevac/AI_Factory/commit/8e1be1e06ce0f2b0849b3c449b02be779186762c))
* merges over REST wait for green checks, and headless jobs say they cannot run in the cloud ([#535](https://github.com/FarukValjevac/AI_Factory/issues/535)) ([9512545](https://github.com/FarukValjevac/AI_Factory/commit/9512545b19710d0f2346764ed358588d6b807cf2))
* one Telegram hub per computer, and each message is handled once ([#524](https://github.com/FarukValjevac/AI_Factory/issues/524)) ([7a86257](https://github.com/FarukValjevac/AI_Factory/commit/7a86257c578e8fe4b7497c97a7710bbdce4363e5))
* the check after an edit runs in the edited file's project ([#538](https://github.com/FarukValjevac/AI_Factory/issues/538)) ([8fbf278](https://github.com/FarukValjevac/AI_Factory/commit/8fbf27844fa5835ef5b5fd161cb204c5290568de))
* the clean text workflow runs on pull requests ([#539](https://github.com/FarukValjevac/AI_Factory/issues/539)) ([cd3525f](https://github.com/FarukValjevac/AI_Factory/commit/cd3525f29e06a712f74cc53dc9645b9dd208d29c))

## [1.2.0](https://github.com/FarukValjevac/AI_Factory/compare/v1.1.0...v1.2.0) (2026-12-24)


### Features

* cloud sessions alert the owner on Telegram with a link to answer ([#519](https://github.com/FarukValjevac/AI_Factory/issues/519)) ([a3aa64c](https://github.com/FarukValjevac/AI_Factory/commit/a3aa64ce4177f1cef1716baef9982e73a8d86a98))

## [1.1.0](https://github.com/FarukValjevac/AI_Factory/compare/v1.0.1...v1.1.0) (2026-12-24)


### Features

* the kickoff sets what needs the owner's approval ([#517](https://github.com/FarukValjevac/AI_Factory/issues/517)) ([324f4ce](https://github.com/FarukValjevac/AI_Factory/commit/324f4cef925d84a9e1960a1d215d7b4903ef3d50))

## [1.0.1](https://github.com/FarukValjevac/AI_Factory/compare/v1.0.0...v1.0.1) (2026-12-24)


### Bug Fixes

* the guards leave projects alone that do not use the factory ([#515](https://github.com/FarukValjevac/AI_Factory/issues/515)) ([9ce397e](https://github.com/FarukValjevac/AI_Factory/commit/9ce397ee5203dd6096917e7ec6b2264e4d6e670c))
* the hygiene guard checks text sent with gh api ([#512](https://github.com/FarukValjevac/AI_Factory/issues/512)) ([8be2793](https://github.com/FarukValjevac/AI_Factory/commit/8be2793bd7a3d771505ef484da5e4fdc77e04f70))

## [1.0.0](https://github.com/FarukValjevac/AI_Factory/compare/v0.21.0...v1.0.0) (2026-12-24)


### Documentation

* the README says what version 1.0 is ([#504](https://github.com/FarukValjevac/AI_Factory/issues/504)) ([a72d858](https://github.com/FarukValjevac/AI_Factory/commit/a72d858ad542a6ad395d2d8a1cef3385f879f084))

## [0.21.0](https://github.com/FarukValjevac/AI_Factory/compare/v0.20.0...v0.21.0) (2026-12-23)


### Features

* a clean install says what is missing ([#494](https://github.com/FarukValjevac/AI_Factory/issues/494)) ([6164931](https://github.com/FarukValjevac/AI_Factory/commit/6164931b8d83c7cb9e8179a6c3a60160397bde1c))
* the audit names agent files that are too long or repeat each other ([#496](https://github.com/FarukValjevac/AI_Factory/issues/496)) ([0ab1300](https://github.com/FarukValjevac/AI_Factory/commit/0ab1300fdd4822d23859611898e11faa930918d8))


### Bug Fixes

* the project register belongs to the user ([#492](https://github.com/FarukValjevac/AI_Factory/issues/492)) ([0b8aae5](https://github.com/FarukValjevac/AI_Factory/commit/0b8aae56049bbff6c11cc6ee536ec87e761e413d))

## [0.20.0](https://github.com/FarukValjevac/AI_Factory/compare/v0.19.0...v0.20.0) (2026-12-23)


### Features

* the factory decides technical questions itself ([#487](https://github.com/FarukValjevac/AI_Factory/issues/487)) ([ada9a2e](https://github.com/FarukValjevac/AI_Factory/commit/ada9a2e251509321180b54c03fb5e029aa2c3a79))

## [0.19.0](https://github.com/FarukValjevac/AI_Factory/compare/v0.18.3...v0.19.0) (2026-12-23)


### Features

* better design, shorter notes and smaller contexts ([#486](https://github.com/FarukValjevac/AI_Factory/issues/486)) ([3639ebb](https://github.com/FarukValjevac/AI_Factory/commit/3639ebb9969ac11aa420d6789e14742c725e5b57))


### Bug Fixes

* the weekly run starts with the factory instead of a timer ([#484](https://github.com/FarukValjevac/AI_Factory/issues/484)) ([06d6eeb](https://github.com/FarukValjevac/AI_Factory/commit/06d6eeb66c20924139753923bf79930940b6437c))

## [0.18.3](https://github.com/FarukValjevac/AI_Factory/compare/v0.18.2...v0.18.3) (2026-12-23)


### Bug Fixes

* guards read variables and a cd on its own line ([#473](https://github.com/FarukValjevac/AI_Factory/issues/473)) ([40c8eb3](https://github.com/FarukValjevac/AI_Factory/commit/40c8eb3199b8357c821f6de598939031f08793df))

## [0.18.2](https://github.com/FarukValjevac/AI_Factory/compare/v0.18.1...v0.18.2) (2026-12-22)


### Bug Fixes

* start stories without sub-issues and let a README credit the factory ([#470](https://github.com/FarukValjevac/AI_Factory/issues/470)) ([8bc2549](https://github.com/FarukValjevac/AI_Factory/commit/8bc25490226af0055805c8cf379ef1f61d867801))

## [0.18.1](https://github.com/FarukValjevac/AI_Factory/compare/v0.18.0...v0.18.1) (2026-12-22)


### Bug Fixes

* the secrets guard lets texts name a settings file ([#465](https://github.com/FarukValjevac/AI_Factory/issues/465)) ([7987601](https://github.com/FarukValjevac/AI_Factory/commit/79876014e057cdbd09336462734302a54d5495dd))

## [0.18.0](https://github.com/FarukValjevac/AI_Factory/compare/v0.17.0...v0.18.0) (2026-12-22)


### Features

* scripts gate reviews and merges, /factory:run works through open issues ([123ad13](https://github.com/FarukValjevac/AI_Factory/commit/123ad13e49ab18d2ee8e7467a1c1a17342cfd089))
* small tasks run with less ceremony ([efe33d4](https://github.com/FarukValjevac/AI_Factory/commit/efe33d4301c4649909fab05ac1f671614f1807e6))


### Bug Fixes

* guards stop blocking harmless commands ([#461](https://github.com/FarukValjevac/AI_Factory/issues/461)) ([41d2bd4](https://github.com/FarukValjevac/AI_Factory/commit/41d2bd4ce5f132e6fe40fb8172ade1870ae6632d))
* the merge block reads the checks of the latest commit ([#463](https://github.com/FarukValjevac/AI_Factory/issues/463)) ([faddb04](https://github.com/FarukValjevac/AI_Factory/commit/faddb048493243efdd0382e29b6ba7a161b311e9))

## [0.17.0](https://github.com/FarukValjevac/AI_Factory/compare/v0.16.0...v0.17.0) (2026-12-22)


### Features

* a running CI is a requirement for every project ([#455](https://github.com/FarukValjevac/AI_Factory/issues/455)) ([dbb3d9b](https://github.com/FarukValjevac/AI_Factory/commit/dbb3d9b742ada085c9d429ddee40cdef99b1f0a1))
* jobs started in a session clean up after their helpers ([#453](https://github.com/FarukValjevac/AI_Factory/issues/453)) ([b260cfb](https://github.com/FarukValjevac/AI_Factory/commit/b260cfb57edc462179d117ad847e52f1426ac10c))
* the audit checks its findings before the owner sees them ([#448](https://github.com/FarukValjevac/AI_Factory/issues/448)) ([9b0ed67](https://github.com/FarukValjevac/AI_Factory/commit/9b0ed67614bc4241c9e89430edf4581442e982a5))
* the audit keeps security findings out of public issues ([#445](https://github.com/FarukValjevac/AI_Factory/issues/445)) ([6cb13b2](https://github.com/FarukValjevac/AI_Factory/commit/6cb13b2deb3f271dccce3ef1c77fc368e9b7d224))


### Bug Fixes

* the hygiene guard stops blocking harmless commands and notes ([#452](https://github.com/FarukValjevac/AI_Factory/issues/452)) ([6a3d225](https://github.com/FarukValjevac/AI_Factory/commit/6a3d225e2c0ef5ef922af79ff039082b1a0977bc))

## [0.16.0](https://github.com/FarukValjevac/AI_Factory/compare/v0.15.0...v0.16.0) (2026-12-22)


### Features

* /factory:audit and /factory:selfcheck check a project from the session ([#440](https://github.com/FarukValjevac/AI_Factory/issues/440)) ([ce2c5e8](https://github.com/FarukValjevac/AI_Factory/commit/ce2c5e88bc70c6ed5bc8dd017d3aa74a9379662c))
* every session in a factory project listens to Telegram by itself ([#443](https://github.com/FarukValjevac/AI_Factory/issues/443)) ([84b3e82](https://github.com/FarukValjevac/AI_Factory/commit/84b3e820252ef11ffb5aca9eca0ea77e412b5967))

## [0.15.0](https://github.com/FarukValjevac/AI_Factory/compare/v0.14.0...v0.15.0) (2026-12-22)


### Features

* a project's settings pick up new factory defaults by themselves ([#437](https://github.com/FarukValjevac/AI_Factory/issues/437)) ([8499922](https://github.com/FarukValjevac/AI_Factory/commit/8499922e89457c365e70bd9161cef5f5d88c6785))

## [0.14.0](https://github.com/FarukValjevac/AI_Factory/compare/v0.13.0...v0.14.0) (2026-12-22)


### Features

* job reports are shortened by the project's own agent, with a slim prompt ([#431](https://github.com/FarukValjevac/AI_Factory/issues/431)) ([7744575](https://github.com/FarukValjevac/AI_Factory/commit/77445759b382df2e958d887487d55e2bcbd7558c))
* no job starts while the subscription's limit is nearly used up ([#435](https://github.com/FarukValjevac/AI_Factory/issues/435)) ([2aa93e0](https://github.com/FarukValjevac/AI_Factory/commit/2aa93e0a3f3a2e8b063499dfb62f6b9de98109f0))
* no paid models besides your coding agent's; OpenRouter optional, voice opt-in ([#433](https://github.com/FarukValjevac/AI_Factory/issues/433)) ([649916b](https://github.com/FarukValjevac/AI_Factory/commit/649916becd07c442f826a70757cc3bcc5418a939))
* the coding agent fills the levels strong, mid and cheap, and init sets it ([#429](https://github.com/FarukValjevac/AI_Factory/issues/429)) ([da0f2f9](https://github.com/FarukValjevac/AI_Factory/commit/da0f2f960cdfc69c25363c229354198198b60cdd))


### Bug Fixes

* remind the owner once per prompt, also after the hub restarts ([#434](https://github.com/FarukValjevac/AI_Factory/issues/434)) ([20a5a2f](https://github.com/FarukValjevac/AI_Factory/commit/20a5a2fda95d40e7d3f87a4d5a89cf565daa8942))

## [0.13.0](https://github.com/FarukValjevac/AI_Factory/compare/v0.12.0...v0.13.0) (2026-12-22)


### Features

* job reports to the owner are shortened by Haiku on the subscription ([#417](https://github.com/FarukValjevac/AI_Factory/issues/417)) ([284e719](https://github.com/FarukValjevac/AI_Factory/commit/284e7199b02e5f1af2bc1176fb34884062b15943))
* kickoff asks its questions in batches on Telegram ([#413](https://github.com/FarukValjevac/AI_Factory/issues/413)) ([04cca47](https://github.com/FarukValjevac/AI_Factory/commit/04cca4760c86129812a4c98d5d2a7c3c18dc99ac))
* the Telegram hub restarts itself when the factory updates ([#415](https://github.com/FarukValjevac/AI_Factory/issues/415)) ([c68aa84](https://github.com/FarukValjevac/AI_Factory/commit/c68aa8490c8927bf7da44dd881d29a838e7f0c4d))

## [0.12.0](https://github.com/FarukValjevac/AI_Factory/compare/v0.11.3...v0.12.0) (2026-12-22)


### Features

* gardener flags docs that present closed issues as open work ([#409](https://github.com/FarukValjevac/AI_Factory/issues/409)) ([d32e305](https://github.com/FarukValjevac/AI_Factory/commit/d32e305dd7d66353867175754ccc109390d0fd64))

## [0.11.3](https://github.com/FarukValjevac/AI_Factory/compare/v0.11.2...v0.11.3) (2026-12-22)


### Bug Fixes

* hold back the caps of running jobs from the daily budget ([#408](https://github.com/FarukValjevac/AI_Factory/issues/408)) ([929a005](https://github.com/FarukValjevac/AI_Factory/commit/929a005a1c48536e81ccd29c8a6445df1ba0494e))

## [0.11.2](https://github.com/FarukValjevac/AI_Factory/compare/v0.11.1...v0.11.2) (2026-12-22)


### Bug Fixes

* publish releases without a draft step ([#405](https://github.com/FarukValjevac/AI_Factory/issues/405)) ([a2eacfe](https://github.com/FarukValjevac/AI_Factory/commit/a2eacfe889ac1f00415f0b5e6bcd43642d792380))

## [0.11.1](https://github.com/FarukValjevac/AI_Factory/compare/v0.11.0...v0.11.1) (2026-12-22)


### Bug Fixes

* Prettier skips the CHANGELOG release-please writes ([#402](https://github.com/FarukValjevac/AI_Factory/issues/402)) ([784e06b](https://github.com/FarukValjevac/AI_Factory/commit/784e06bff2f068a91e9f88fb212e7edf2e519956))

## [0.11.0](https://github.com/FarukValjevac/AI_Factory/compare/v0.10.1...v0.11.0) (2026-12-22)


### Features

* a job keeps the guards it started with when it switches branches ([#139](https://github.com/FarukValjevac/AI_Factory/issues/139)) ([58f02d3](https://github.com/FarukValjevac/AI_Factory/commit/58f02d3630ce5cf4f003a5dd5dbabe17866b0d4a))
* activate pm and keep three trial roles in the agent library ([#309](https://github.com/FarukValjevac/AI_Factory/issues/309)) ([b8128a4](https://github.com/FarukValjevac/AI_Factory/commit/b8128a45239816215609a7258fcd5936716762d8))
* add activation.yml with schema and tests ([#82](https://github.com/FarukValjevac/AI_Factory/issues/82)) ([988d9af](https://github.com/FarukValjevac/AI_Factory/commit/988d9af9c60ced349bb963de646eaa1d9b429bf3))
* add Claude Code hooks for formatting, typecheck and guards ([#69](https://github.com/FarukValjevac/AI_Factory/issues/69)) ([fbc64a8](https://github.com/FarukValjevac/AI_Factory/commit/fbc64a828920165c99eb8bc84e3ac1baba24328a))
* add decisions.yml policy with schema ([#88](https://github.com/FarukValjevac/AI_Factory/issues/88)) ([4f13980](https://github.com/FarukValjevac/AI_Factory/commit/4f139804f7488e99887d429467252c9d5622e27d))
* add golden examples for spec, PR, tests and review ([#86](https://github.com/FarukValjevac/AI_Factory/issues/86)) ([d758f91](https://github.com/FarukValjevac/AI_Factory/commit/d758f9176aeec48238f2a98007596d99124d733e))
* add invoice-kit fixture and 20 validated eval tasks ([#92](https://github.com/FarukValjevac/AI_Factory/issues/92)) ([ddf60b4](https://github.com/FarukValjevac/AI_Factory/commit/ddf60b47aae989baeb1cac41760b6f8e71c3627a))
* add security-baseline skill ([#84](https://github.com/FarukValjevac/AI_Factory/issues/84)) ([f9b84d8](https://github.com/FarukValjevac/AI_Factory/commit/f9b84d84fb60b208e1031e540e6d0467c5a1170f))
* add spec, plan and review handoff templates ([#78](https://github.com/FarukValjevac/AI_Factory/issues/78)) ([bde3dba](https://github.com/FarukValjevac/AI_Factory/commit/bde3dba0fabbe75556567efff5296a44a5a0aec2))
* add stack-typescript skill ([#85](https://github.com/FarukValjevac/AI_Factory/issues/85)) ([b4e7424](https://github.com/FarukValjevac/AI_Factory/commit/b4e7424fb74198f985384e975952d2b901e991c3))
* add testing-strategy skill ([#83](https://github.com/FarukValjevac/AI_Factory/issues/83)) ([2fc8171](https://github.com/FarukValjevac/AI_Factory/commit/2fc817184696ce2715885ac5ac801c10bdbd1cc3))
* add the Clerk role ([#81](https://github.com/FarukValjevac/AI_Factory/issues/81)) ([0261ac3](https://github.com/FarukValjevac/AI_Factory/commit/0261ac36028b42679508824fc4b95498ad81fcf0))
* add the Implementer role ([#79](https://github.com/FarukValjevac/AI_Factory/issues/79)) ([82f076f](https://github.com/FarukValjevac/AI_Factory/commit/82f076fd5666abc8b57af41c225bb385a77f2e9b))
* add the Lead role ([#77](https://github.com/FarukValjevac/AI_Factory/issues/77)) ([c262553](https://github.com/FarukValjevac/AI_Factory/commit/c262553aba9494f39ef5c697728b9325f4cc8efa))
* add the Reviewer role ([#80](https://github.com/FarukValjevac/AI_Factory/issues/80)) ([ee49e7a](https://github.com/FarukValjevac/AI_Factory/commit/ee49e7a684b09a59cb144ecb231547c3685a5b9c))
* an agent library that keeps every agent, and the agents command ([#299](https://github.com/FarukValjevac/AI_Factory/issues/299)) ([0678fa3](https://github.com/FarukValjevac/AI_Factory/commit/0678fa30ca599cf430590384280da5a05aa695c7))
* audit report and the owner's pick of findings ([#344](https://github.com/FarukValjevac/AI_Factory/issues/344)) ([53787f9](https://github.com/FarukValjevac/AI_Factory/commit/53787f982d54baa0bb3ff5530280777fb92589c7))
* batch open decision cards; three decision kinds stay the owner's ([#384](https://github.com/FarukValjevac/AI_Factory/issues/384)) ([79d2c5a](https://github.com/FarukValjevac/AI_Factory/commit/79d2c5a52926dfa14ac2fd0c8c32f5898678f0e8))
* check depth rules, plan column and factory depth ([#333](https://github.com/FarukValjevac/AI_Factory/issues/333)) ([cf4bd7f](https://github.com/FarukValjevac/AI_Factory/commit/cf4bd7ff092a90eba7631ac52a7d92ee47d41acf))
* choose a project's job orchestrator in its activation ([#368](https://github.com/FarukValjevac/AI_Factory/issues/368)) ([4bf4b18](https://github.com/FarukValjevac/AI_Factory/commit/4bf4b186287181ad213b496421b97131d3ff42da))
* commit the baseline eval run with known weaknesses ([#115](https://github.com/FarukValjevac/AI_Factory/issues/115)) ([c65f4b5](https://github.com/FarukValjevac/AI_Factory/commit/c65f4b5cacae7b738cc3de05d46dbd2994bc3479))
* context ordering rules and volatile-prefix check ([#101](https://github.com/FarukValjevac/AI_Factory/issues/101)) ([aaedaff](https://github.com/FarukValjevac/AI_Factory/commit/aaedaffb184eab6cefd3b451a352af5931f33667))
* daily model and product budgets and a free-only switch ([#329](https://github.com/FarukValjevac/AI_Factory/issues/329)) ([48abe21](https://github.com/FarukValjevac/AI_Factory/commit/48abe21fae81c4c8c264e195ea16da2135612964))
* debugging and review-handling skills adapted from superpowers ([#204](https://github.com/FarukValjevac/AI_Factory/issues/204)) ([875884a](https://github.com/FarukValjevac/AI_Factory/commit/875884a0ae8a24ec0e6b2c41404b88b82dfe485f))
* delegate vs Claude comparison tooling ([#337](https://github.com/FarukValjevac/AI_Factory/issues/337)) ([c7d6a65](https://github.com/FarukValjevac/AI_Factory/commit/c7d6a65ff9f14d98509403ddf35b81b6f88f6ec9))
* deterministic intake checks for an existing repository ([#342](https://github.com/FarukValjevac/AI_Factory/issues/342)) ([9c521c8](https://github.com/FarukValjevac/AI_Factory/commit/9c521c82ed8f208af47fe96478ed9e8b74148950))
* enforce context token budgets and must-do caps in CI ([#70](https://github.com/FarukValjevac/AI_Factory/issues/70)) ([4a40020](https://github.com/FarukValjevac/AI_Factory/commit/4a400206bd7e0934997ae6b9aee22a8704d0d770))
* eval decisions are counted by policy event ([#116](https://github.com/FarukValjevac/AI_Factory/issues/116)) ([af8780d](https://github.com/FarukValjevac/AI_Factory/commit/af8780d0cab1a1b14d4c696c851f2129220f5e39))
* eval format and runner for non-agent capabilities ([#348](https://github.com/FarukValjevac/AI_Factory/issues/348)) ([d40f900](https://github.com/FarukValjevac/AI_Factory/commit/d40f9008a9b167d5a3973123e1f804e4144ca3bf))
* eval runner, scorecard and ablation ([#99](https://github.com/FarukValjevac/AI_Factory/issues/99)) ([b6b8b1f](https://github.com/FarukValjevac/AI_Factory/commit/b6b8b1f717c26f08c7fd52209e739885ebd204a5))
* eval runs can override a role's model and effort ([#134](https://github.com/FarukValjevac/AI_Factory/issues/134)) ([bded8b4](https://github.com/FarukValjevac/AI_Factory/commit/bded8b460571453ab731d4500436f55d6a3cb40a))
* eval runs stop on runs the model never worked on, and can resume ([#146](https://github.com/FarukValjevac/AI_Factory/issues/146)) ([bd20f49](https://github.com/FarukValjevac/AI_Factory/commit/bd20f49c84ff613ad5ab23efad5d7b8c2a76ab4c))
* eval task sets cut from real project history, kept local ([#302](https://github.com/FarukValjevac/AI_Factory/issues/302)) ([fc8f549](https://github.com/FarukValjevac/AI_Factory/commit/fc8f549fb80f078891d5b797eea21c4ca5c620ec))
* factory delegate command ([#334](https://github.com/FarukValjevac/AI_Factory/issues/334)) ([c06f1f3](https://github.com/FarukValjevac/AI_Factory/commit/c06f1f32554a1c067519d77a3ce25f1c0bb2af50))
* failure triage template ([#109](https://github.com/FarukValjevac/AI_Factory/issues/109)) ([15bfbfa](https://github.com/FarukValjevac/AI_Factory/commit/15bfbfa8b0807a6deaa40e9691ec33005d65f6f4))
* fake model provider for tests and simulations ([#323](https://github.com/FarukValjevac/AI_Factory/issues/323)) ([9b55e04](https://github.com/FarukValjevac/AI_Factory/commit/9b55e041c9dbae4b3a5605ead9607bf835d415dd))
* fallback chain in the model router ([#328](https://github.com/FarukValjevac/AI_Factory/issues/328)) ([b8ddddf](https://github.com/FarukValjevac/AI_Factory/commit/b8ddddfbf75cbcb08cf44a7051972e2c07202b44))
* final acceptance keeps evidence for every check ([#288](https://github.com/FarukValjevac/AI_Factory/issues/288)) ([dbd3ffb](https://github.com/FarukValjevac/AI_Factory/commit/dbd3ffb64fd23201fb61d226df1bb9dec62974b8))
* final acceptance of a finished job on a fresh copy, with one merge card ([#286](https://github.com/FarukValjevac/AI_Factory/issues/286)) ([72cdaf8](https://github.com/FarukValjevac/AI_Factory/commit/72cdaf8f4db5f6f983c40bdf49842442c873b8fb))
* finished jobs tick the acceptance criteria they meet and note the unmet ones ([#282](https://github.com/FarukValjevac/AI_Factory/issues/282)) ([9ee9df0](https://github.com/FarukValjevac/AI_Factory/commit/9ee9df07849ece3d7cae62c4a24ee1df7bd93760))
* gate self-check plants known defects and reports the ones the checks miss ([#273](https://github.com/FarukValjevac/AI_Factory/issues/273)) ([56c7ed6](https://github.com/FarukValjevac/AI_Factory/commit/56c7ed69aec3b532553900dd9da5d6fa762f46f9))
* hard eval tasks h01-h08 for ablations and role trials ([#120](https://github.com/FarukValjevac/AI_Factory/issues/120)) ([20c3359](https://github.com/FarukValjevac/AI_Factory/commit/20c335938d751761be85fd3cedba52e547f26f80))
* headless runs authenticate with the owner's subscription ([#107](https://github.com/FarukValjevac/AI_Factory/issues/107)) ([394ed63](https://github.com/FarukValjevac/AI_Factory/commit/394ed63a8b3849a4ed0f0d70a3cf0b2f0e24c825))
* hidden acceptance scenarios that the building roles never see ([#285](https://github.com/FarukValjevac/AI_Factory/issues/285)) ([12f2880](https://github.com/FarukValjevac/AI_Factory/commit/12f28807535e6d96fbfa9169ae544c8a3c433643))
* hygiene guard keeps factory words out of project commits, branches, PRs, issues and files ([#189](https://github.com/FarukValjevac/AI_Factory/issues/189)) ([667370f](https://github.com/FarukValjevac/AI_Factory/commit/667370ff143abc10ca985cf699101d7932d12851)), closes [#186](https://github.com/FarukValjevac/AI_Factory/issues/186)
* image generation saves files with their prompt ([#352](https://github.com/FarukValjevac/AI_Factory/issues/352)) ([c6d71b2](https://github.com/FarukValjevac/AI_Factory/commit/c6d71b22a7b154e9552fd25e6b82b1b64e506a0d))
* image understanding through delegate --image ([#351](https://github.com/FarukValjevac/AI_Factory/issues/351)) ([4e01c8d](https://github.com/FarukValjevac/AI_Factory/commit/4e01c8d7153c17b2f61564fbef5b00b7be39c1d4))
* install the factory as a plugin in any repository ([#111](https://github.com/FarukValjevac/AI_Factory/issues/111)) ([f076c39](https://github.com/FarukValjevac/AI_Factory/commit/f076c39aaa7041a7382ab907e5b2000c6a2ded30))
* job queue and scheduler with a committed simulation ([#361](https://github.com/FarukValjevac/AI_Factory/issues/361)) ([db0dc93](https://github.com/FarukValjevac/AI_Factory/commit/db0dc93eaa969dd661d6f980c069e19300f1aedb))
* job runner image built and smoke-tested in CI ([#364](https://github.com/FarukValjevac/AI_Factory/issues/364)) ([a6ceaf7](https://github.com/FarukValjevac/AI_Factory/commit/a6ceaf744829e2056f2b71f48a6c929ac642be0c))
* jobs load only the project's active library agents ([#300](https://github.com/FarukValjevac/AI_Factory/issues/300)) ([38b8ebe](https://github.com/FarukValjevac/AI_Factory/commit/38b8ebeb909a659400ca8fb04d54ed1374b4fbfe))
* jobs merge task PRs into their own branch, never into main ([#165](https://github.com/FarukValjevac/AI_Factory/issues/165)) ([9933765](https://github.com/FarukValjevac/AI_Factory/commit/993376544f0137a889b7be50e73e0473ac74befe))
* jobs write project skills under skills/ and send their own decision cards ([#177](https://github.com/FarukValjevac/AI_Factory/issues/177)) ([494170d](https://github.com/FarukValjevac/AI_Factory/commit/494170d0182d72a61f6807d6ca62acb74cad0b20))
* keep the Mac awake while long factory commands run ([#293](https://github.com/FarukValjevac/AI_Factory/issues/293)) ([159b5a7](https://github.com/FarukValjevac/AI_Factory/commit/159b5a74d4a5643d8487d716830c04a5bc76bad5))
* kickoff checklist the owner settles before a project's first job ([#155](https://github.com/FarukValjevac/AI_Factory/issues/155)) ([412f2cc](https://github.com/FarukValjevac/AI_Factory/commit/412f2cc6b9fb60b1728aff4684b6419d84c43727))
* kickoff on an existing repository starts the audit ([#345](https://github.com/FarukValjevac/AI_Factory/issues/345)) ([4009eee](https://github.com/FarukValjevac/AI_Factory/commit/4009eeec14b2d2678ed45fe8f810fddc96c836cd))
* local model server as a provider, and a self-hosting benchmark kit ([#370](https://github.com/FarukValjevac/AI_Factory/issues/370)) ([4a08dac](https://github.com/FarukValjevac/AI_Factory/commit/4a08dacf33c469b863a5ae85c087a1c050d4b593))
* local preview of a built app, started on the owner's approval ([#385](https://github.com/FarukValjevac/AI_Factory/issues/385)) ([d36b039](https://github.com/FarukValjevac/AI_Factory/commit/d36b0395844963467c3947ee474551a9cd4f3261))
* log every owner decision in docs/decisions ([#90](https://github.com/FarukValjevac/AI_Factory/issues/90)) ([3da889d](https://github.com/FarukValjevac/AI_Factory/commit/3da889d618d31d3bb49f4d1bbf836796d9b60d00))
* model registry (factory/models.yml) and factory models ([#324](https://github.com/FarukValjevac/AI_Factory/issues/324)) ([da978d3](https://github.com/FarukValjevac/AI_Factory/commit/da978d3bd0b2b7b42d1f8c97559b977cc302dce8))
* model review of what the intake checks cannot judge ([#343](https://github.com/FarukValjevac/AI_Factory/issues/343)) ([7143c31](https://github.com/FarukValjevac/AI_Factory/commit/7143c31bc31b9547c3b0bad90d035473cdf7fc3d))
* model tiers and aliases in routing.yml ([#331](https://github.com/FarukValjevac/AI_Factory/issues/331)) ([952fde5](https://github.com/FarukValjevac/AI_Factory/commit/952fde5057753700dec6192e66765bf210dc2eb9))
* mount a job's guards read-only in its container ([#366](https://github.com/FarukValjevac/AI_Factory/issues/366)) ([3a6ab4e](https://github.com/FarukValjevac/AI_Factory/commit/3a6ab4e5c029c24f85211a0c3d77a11fd0ffd434))
* OpenRouter client behind a model-neutral interface ([#322](https://github.com/FarukValjevac/AI_Factory/issues/322)) ([ea21005](https://github.com/FarukValjevac/AI_Factory/commit/ea21005294476afcb7e2ce53d373c18d399576e4))
* orchestrator adapters for evals (claude, codex, opencode) ([#356](https://github.com/FarukValjevac/AI_Factory/issues/356)) ([d5426b9](https://github.com/FarukValjevac/AI_Factory/commit/d5426b94e983b3a594c96131ac58f5229c5ed97d))
* parallel implementers in worktrees with an enforced cap ([#108](https://github.com/FarukValjevac/AI_Factory/issues/108)) ([fd989c0](https://github.com/FarukValjevac/AI_Factory/commit/fd989c0d1f2ef6867bee92429e13a6842acdb944))
* per-call usage log, cost by role and cache-break alert ([#100](https://github.com/FarukValjevac/AI_Factory/issues/100)) ([8d821d8](https://github.com/FarukValjevac/AI_Factory/commit/8d821d8725e6cb227b06905e5739a1ab4cd19c01))
* per-project factory home outside the repo ([#185](https://github.com/FarukValjevac/AI_Factory/issues/185)) ([a86c1ba](https://github.com/FarukValjevac/AI_Factory/commit/a86c1ba8142022692d185b6f6ac3fd11b57ba40e))
* per-project job commands; jobs pause when a decision cannot reach the owner ([#163](https://github.com/FarukValjevac/AI_Factory/issues/163)) ([f4d1456](https://github.com/FarukValjevac/AI_Factory/commit/f4d1456c8debd64873676a384dfb75d58ad9d8f4))
* privacy filter keeps code, secrets and project data from may_train models ([#330](https://github.com/FarukValjevac/AI_Factory/issues/330)) ([9073def](https://github.com/FarukValjevac/AI_Factory/commit/9073def3d879153b81a0e16be915fec56c8b2c16))
* project register with live job and GitHub numbers ([#151](https://github.com/FarukValjevac/AI_Factory/issues/151)) ([0638f5e](https://github.com/FarukValjevac/AI_Factory/commit/0638f5e7a2c075d1459700180de9f0b83d45f37b))
* role-addition protocol with eval trials and trial roles ([#110](https://github.com/FarukValjevac/AI_Factory/issues/110)) ([560a738](https://github.com/FarukValjevac/AI_Factory/commit/560a738d369481305c4b18a4d2738831318a76ec))
* routing.yml with per-project and per-task overrides ([#327](https://github.com/FarukValjevac/AI_Factory/issues/327)) ([45af1ca](https://github.com/FarukValjevac/AI_Factory/commit/45af1ca801c6fd27942a2e1bd4954fe745991923))
* run factory jobs from the factory issue label ([#105](https://github.com/FarukValjevac/AI_Factory/issues/105)) ([12c9a26](https://github.com/FarukValjevac/AI_Factory/commit/12c9a26bc6b74c97666661fecae8f055eb47e7e5))
* scorecards per model and capability, recorded in the registry ([#350](https://github.com/FarukValjevac/AI_Factory/issues/350)) ([e4d4b5a](https://github.com/FarukValjevac/AI_Factory/commit/e4d4b5a7530f9def7cd3503486302e9b7f9a5483))
* seed the model registry with candidate models ([#325](https://github.com/FarukValjevac/AI_Factory/issues/325)) ([ae79bcf](https://github.com/FarukValjevac/AI_Factory/commit/ae79bcf6bcd4a6e71e91df1ed3074d38befb5527))
* send decision cards with diagrams to Telegram ([#89](https://github.com/FarukValjevac/AI_Factory/issues/89)) ([c80adf9](https://github.com/FarukValjevac/AI_Factory/commit/c80adf9ae5349350db425368ac356dca8e7b63c7))
* session store per delegated task ([#335](https://github.com/FarukValjevac/AI_Factory/issues/335)) ([271c137](https://github.com/FarukValjevac/AI_Factory/commit/271c13736e893e2c853abe4c65abce0eb279d719))
* skill-creator for skills, and the lead uses the agent library ([#291](https://github.com/FarukValjevac/AI_Factory/issues/291)) ([535f783](https://github.com/FarukValjevac/AI_Factory/commit/535f7837a9371a607df240fa60a7c761db83a224))
* SSH server backend for workers, with a setup guide ([#367](https://github.com/FarukValjevac/AI_Factory/issues/367)) ([776f6f6](https://github.com/FarukValjevac/AI_Factory/commit/776f6f67e93e7fb2fdb9ca6b7050831e882ff0ec))
* state in a SQLite database with migration and backup ([#359](https://github.com/FarukValjevac/AI_Factory/issues/359)) ([dd7e450](https://github.com/FarukValjevac/AI_Factory/commit/dd7e4506979c7027b6880ece3b78134c97b8c28a))
* summaries and translation eval sets ([#349](https://github.com/FarukValjevac/AI_Factory/issues/349)) ([4aa0f59](https://github.com/FarukValjevac/AI_Factory/commit/4aa0f594409d6cc9d1ce4821cbf9fe3128deed7f))
* Telegram approval bridge for headless runs ([#103](https://github.com/FarukValjevac/AI_Factory/issues/103)) ([6fd5b9b](https://github.com/FarukValjevac/AI_Factory/commit/6fd5b9b70751f1036d7eaee1d54758d4617c884c))
* Telegram hub: messages as prompts, /usage, /status, usage and stall alerts ([#175](https://github.com/FarukValjevac/AI_Factory/issues/175)) ([22c1222](https://github.com/FarukValjevac/AI_Factory/commit/22c1222d820ca9e2e8ea9ebfffac9198b44dc88d))
* Telegram links every PR and issue; design questions come with example pictures ([#173](https://github.com/FarukValjevac/AI_Factory/issues/173)) ([3af48b4](https://github.com/FarukValjevac/AI_Factory/commit/3af48b499555cdd95a483f115f6a9a9c2ce56875))
* the Lead skips the reviewer on light-depth tasks ([#341](https://github.com/FarukValjevac/AI_Factory/issues/341)) ([fd64eee](https://github.com/FarukValjevac/AI_Factory/commit/fd64eee2d55749241f03524d3d7d964f43088d4d))
* trials load a candidate role from the agent library ([#312](https://github.com/FarukValjevac/AI_Factory/issues/312)) ([c52bd84](https://github.com/FarukValjevac/AI_Factory/commit/c52bd84d17db36aac4d416f56dfd3b0755a7512b))
* usage discipline in the Lead, Implementer and Reviewer roles ([#206](https://github.com/FarukValjevac/AI_Factory/issues/206)) ([511f2d2](https://github.com/FarukValjevac/AI_Factory/commit/511f2d250087940dc5f5057efad25ad2c0aaf660))
* use the owner's agent-skills marketplace ([#94](https://github.com/FarukValjevac/AI_Factory/issues/94)) ([312e19b](https://github.com/FarukValjevac/AI_Factory/commit/312e19b43ee4031a80c85b14e5da69c78aebd799))
* voice messages to prompts with a confirmed transcript ([#353](https://github.com/FarukValjevac/AI_Factory/issues/353)) ([ff64691](https://github.com/FarukValjevac/AI_Factory/commit/ff6469111614fd746b4d40fe75baf072a50dc113))
* warn when hidden tests import modules the task never names ([#306](https://github.com/FarukValjevac/AI_Factory/issues/306)) ([9c3d848](https://github.com/FarukValjevac/AI_Factory/commit/9c3d848bec44b0c40c66e49608a7ba59e8f11da8))
* watchdog in the Telegram hub watches every job without AI and wakes steering only on events ([#193](https://github.com/FarukValjevac/AI_Factory/issues/193)) ([e60636d](https://github.com/FarukValjevac/AI_Factory/commit/e60636d78344aa54f552f678a8c521d4c1fe1404))
* weekly Agent Coach ([#112](https://github.com/FarukValjevac/AI_Factory/issues/112)) ([bd3d8cf](https://github.com/FarukValjevac/AI_Factory/commit/bd3d8cf2f980e6b727cef69f78f98d1e7e273691))
* weekly Coach and Gardener scheduled on the owner's machine ([#283](https://github.com/FarukValjevac/AI_Factory/issues/283)) ([e89d2ff](https://github.com/FarukValjevac/AI_Factory/commit/e89d2ff741be8933b21991e6424a9bfaf7e6bb15))
* weekly Context Gardener ([#123](https://github.com/FarukValjevac/AI_Factory/issues/123)) ([c791ed1](https://github.com/FarukValjevac/AI_Factory/commit/c791ed120ad9cc8641842ecba05839b02ecdf0f2))
* worker backend interface and local Docker backend ([#362](https://github.com/FarukValjevac/AI_Factory/issues/362)) ([07a91d4](https://github.com/FarukValjevac/AI_Factory/commit/07a91d46fe059a9f03380ca276732942475d634c))


### Bug Fixes

* --help prints where commands are documented and runs nothing ([#381](https://github.com/FarukValjevac/AI_Factory/issues/381)) ([5fdfcb1](https://github.com/FarukValjevac/AI_Factory/commit/5fdfcb1424ccb711d2571ab9c9f6810214c9d7fd))
* a job is done only when its final pull request exists ([#197](https://github.com/FarukValjevac/AI_Factory/issues/197)) ([4770a0c](https://github.com/FarukValjevac/AI_Factory/commit/4770a0c96faa4bb1eece37427a95454d8f5ae29a))
* bump the plugin to 0.2.0 so projects get new hooks ([#169](https://github.com/FarukValjevac/AI_Factory/issues/169)) ([ed5d739](https://github.com/FarukValjevac/AI_Factory/commit/ed5d739d607678e2a9655c1fa1e6e1ee1b761fe4))
* cost estimates and token counts follow new Claude versions ([#340](https://github.com/FarukValjevac/AI_Factory/issues/340)) ([e67e305](https://github.com/FarukValjevac/AI_Factory/commit/e67e3058d42394805e130faccea3374b1628e6a7))
* don't ask before an agent deletes its own temp folder ([#179](https://github.com/FarukValjevac/AI_Factory/issues/179)) ([333e7a8](https://github.com/FarukValjevac/AI_Factory/commit/333e7a8fd41d3a7dbd64293a14285157c7d12759))
* factory init skips OS junk files ([#159](https://github.com/FarukValjevac/AI_Factory/issues/159)) ([fb432d7](https://github.com/FarukValjevac/AI_Factory/commit/fb432d78a1c3f6f9c0b8a6ae8bbec3adb729d88e))
* gardener reads the eval command table and skips quoted examples ([#382](https://github.com/FarukValjevac/AI_Factory/issues/382)) ([6cd7895](https://github.com/FarukValjevac/AI_Factory/commit/6cd78954791792b9e8c08fdcdcd7aefae4fe471c))
* h05 prompt states fractional quantities and dropped fields ([#383](https://github.com/FarukValjevac/AI_Factory/issues/383)) ([fc88ba8](https://github.com/FarukValjevac/AI_Factory/commit/fc88ba8362d1b2baa65432e9387129f0fb9f8f13))
* headless jobs can wait for a decision card ([#128](https://github.com/FarukValjevac/AI_Factory/issues/128)) ([99fa4ce](https://github.com/FarukValjevac/AI_Factory/commit/99fa4ce610bbe697cbfbda2cd2f0ddd033182912))
* headless jobs refuse harmless off-allowlist commands instead of pausing ([#121](https://github.com/FarukValjevac/AI_Factory/issues/121)) ([9452ab0](https://github.com/FarukValjevac/AI_Factory/commit/9452ab008bb132be399a3ce0789ecdc6f94fd69c))
* headless jobs start the plugin's Lead in projects without their own ([#157](https://github.com/FarukValjevac/AI_Factory/issues/157)) ([11c13c6](https://github.com/FarukValjevac/AI_Factory/commit/11c13c63abced0e081749dd6c0eab3378a5d7979))
* jobs delete merged task branches and their worktrees ([#183](https://github.com/FarukValjevac/AI_Factory/issues/183)) ([dddefab](https://github.com/FarukValjevac/AI_Factory/commit/dddefab8b9554e5766b02edbb920e5aaedd0869e))
* jobs stop the containers they start ([#195](https://github.com/FarukValjevac/AI_Factory/issues/195)) ([da53402](https://github.com/FarukValjevac/AI_Factory/commit/da5340272c2191e8538ab0eed909f10ff7744e8d))
* lean audit review call that does not repeat failed checks ([#372](https://github.com/FarukValjevac/AI_Factory/issues/372)) ([a6a69f1](https://github.com/FarukValjevac/AI_Factory/commit/a6a69f1186cd7ff80c75198578d59b848bc05455))
* name the file and line of a broken ledger entry ([#376](https://github.com/FarukValjevac/AI_Factory/issues/376)) ([0875fe0](https://github.com/FarukValjevac/AI_Factory/commit/0875fe0ab79feef0962e08d06942d9cb1cd9bf55))
* npm run check fails on a stale bundled CLI, as CI does ([#314](https://github.com/FarukValjevac/AI_Factory/issues/314)) ([ea3c656](https://github.com/FarukValjevac/AI_Factory/commit/ea3c656ed57d50165baa6e2c8eb59286695781dd))
* pause detection uses a marker from the approval bridge ([#132](https://github.com/FarukValjevac/AI_Factory/issues/132)) ([de88b67](https://github.com/FarukValjevac/AI_Factory/commit/de88b671756986487ffff65f0cb3991c5d6fbea7))
* quieter collisions, job helpers' containers removed, checkout warning ([#202](https://github.com/FarukValjevac/AI_Factory/issues/202)) ([8e4f6ce](https://github.com/FarukValjevac/AI_Factory/commit/8e4f6ce545f1916d37fe5b236f3c8e331a3e191f)), closes [#199](https://github.com/FarukValjevac/AI_Factory/issues/199) [#200](https://github.com/FarukValjevac/AI_Factory/issues/200) [#201](https://github.com/FarukValjevac/AI_Factory/issues/201)
* retry eval tasks the model never started and keep them out of the score ([#281](https://github.com/FarukValjevac/AI_Factory/issues/281)) ([42cd575](https://github.com/FarukValjevac/AI_Factory/commit/42cd575b5fa253ac4ea6da47276ea560a8a0c81a))
* run-issue works only issues by the owner or collaborators ([#378](https://github.com/FarukValjevac/AI_Factory/issues/378)) ([8e0774b](https://github.com/FarukValjevac/AI_Factory/commit/8e0774bf986ea2e2f6abe13ef3c30edd733c08c2))
* secrets guard checks shell commands too ([#374](https://github.com/FarukValjevac/AI_Factory/issues/374)) ([52df267](https://github.com/FarukValjevac/AI_Factory/commit/52df267ec8b938ca93d27b8d640c5bf3f0e3d86e))
* the agent and skill gate compares with current main ([#130](https://github.com/FarukValjevac/AI_Factory/issues/130)) ([fe2d42b](https://github.com/FarukValjevac/AI_Factory/commit/fe2d42bf47cafd966dffc18f2f2c70dd4608a0f9))
* the coach skips CI runs that never started ([#321](https://github.com/FarukValjevac/AI_Factory/issues/321)) ([03b8dc6](https://github.com/FarukValjevac/AI_Factory/commit/03b8dc63e50cb484d0571b6892959e6ccfa06ba1))
* the guard checks the repository a git command names ([#347](https://github.com/FarukValjevac/AI_Factory/issues/347)) ([deb366a](https://github.com/FarukValjevac/AI_Factory/commit/deb366a3583d30c9553c3f7354ee9ec89caa402f))
* use the renamed faruk-agent-skills marketplace ([#98](https://github.com/FarukValjevac/AI_Factory/issues/98)) ([27c2c5e](https://github.com/FarukValjevac/AI_Factory/commit/27c2c5e736c7866fede991e1b351468010f2532f))
* warn when macOS would block the weekly job's folder ([#308](https://github.com/FarukValjevac/AI_Factory/issues/308)) ([7fa6729](https://github.com/FarukValjevac/AI_Factory/commit/7fa6729398e349c1f43222887f8e934b27ee3158))
* weekly roles never get the job's merge permission ([#167](https://github.com/FarukValjevac/AI_Factory/issues/167)) ([a872120](https://github.com/FarukValjevac/AI_Factory/commit/a8721206f4d7eeed396170139632e85c3efb3525))
