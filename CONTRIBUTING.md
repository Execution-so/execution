# Contributing to Execution.so

Thanks for taking the time. This page covers how to report a problem, how to propose a change, and what we need before we can merge it.

## Questions, bugs and ideas

- **Questions and help:** GitHub Discussions.
- **Bugs:** open an issue with the bug template. Say what you did, what you expected and what happened.
- **Security problems:** never in a public issue. See `SECURITY.md`.
- **Feature ideas:** open an issue with the feature template before you write code, so we can agree on the shape first.

## What lives in this repository

This is the free edition of Execution.so, under the AGPL-3.0 licence. Execution.so Cloud adds paid features that live in a separate, private codebase. Two promises:

1. A free feature never moves to paid.
2. Self-hosting has no user limit.

A pull request that adds a feature the paid edition already sells will probably be declined. Ask in an issue first if you are unsure.

## Development setup

Follow the README to get the app running, including its section on the test database. Then:

```bash
npm run check        # TypeScript
npm test             # server tests
npm run test:client  # client tests
```

Run `npm run verify` to run all three checks and build the app using your prepared test database. All three checks must pass before a pull request is reviewed. CI runs them again, with the build: `.github/ci.sh test` is that same run, and `.github/ci.sh boot` is its Docker check.

## Pull requests

- Keep one change per pull request, and keep it small.
- Add or update a test for any change in behaviour.
- Use conventional commit messages, for example `fix(roadmap): keep the bar inside its lane`.
- Describe what changed and how you checked it.

## Contributor licence agreement

Before your first pull request can be merged, you sign the contributor licence agreement ([CLA.md](CLA.md)) once. A bot comments on your first pull request with a link to it; to sign, read it and reply on the pull request with the sentence the bot gives. The bot records your GitHub username and covers every later pull request.

Why it exists: the agreement lets the project ship your contribution in both the free edition and the paid Cloud edition. You keep the copyright in your work.

## Conduct

Be kind and assume good intent. Harassment and personal attacks get you removed from the project.
