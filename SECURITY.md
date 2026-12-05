# Security policy

Ollama Chat is meant to run on your own computer. The server only listens on `127.0.0.1`, accepts requests only from `localhost` pages, and keeps chats in local files.

## Supported versions

Only the latest commit on `main` gets fixes.

## Reporting a vulnerability

Please do not open a public issue for security problems.

Report it privately with the **Report a vulnerability** button on the repository's **Security** tab. Include the steps to reproduce it and what an attacker could do with it. You should get a reply within a week.

## Out of scope

- Exposing the app to a network on purpose, for example behind a reverse proxy without authentication. It has no login and is not designed for that.
- What a model writes. Answers are sanitized before they are shown, but their content is up to the model you run.
