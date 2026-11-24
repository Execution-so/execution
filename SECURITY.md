# Security

## Reporting a vulnerability

Please do not open a public issue for a security problem.

Report it privately through GitHub: open the **Security** tab of this repository and choose **Report a vulnerability**. Only the maintainers can read the report.

Include what you can:

- What the problem is and what an attacker could do with it.
- Steps to reproduce it, or a proof of concept.
- The commit you tested, and whether the install was self-hosted or Execution.so Cloud.

You will get a reply as soon as a maintainer can read the report, usually within a week. We will tell you when a fix ships, and credit you in the release notes if you want that.

## Supported versions

Fixes land on the `main` branch. Self-hosted installs should stay on the latest commit of `main`.

## Scope

In scope: the code in this repository.

If you come across a problem in Execution.so Cloud, report it the same way. Please do not run automated scans against the hosted service, and do not run tests that could touch another customer's data.

Out of scope: denial of service by volume, social engineering, and findings that need physical access or an account that is already compromised.
