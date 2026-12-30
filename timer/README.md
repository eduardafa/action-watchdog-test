# Hourly timer

GitHub starts scheduled workflows late, or not at all. This small Cloudflare Worker asks GitHub to start them on time:
the tag check at :05 and the rebuild at :25, every hour. GitHub's own schedule stays on as a backup.

It has no web address, so nobody can trigger it from outside.

## Set up
1. **Make a GitHub key** at <https://github.com/settings/personal-access-tokens/new>:
   - Repository access: *Only select repositories*, then `action-watchdog`
   - Permissions: *Actions*, set to *Read and write*. GitHub adds *Metadata: read-only* itself. Nothing else.
   - Expiration: up to a year. Put a reminder in your calendar.
2. **Publish the timer** from this folder, in your own terminal:
   ```sh
   npx wrangler@4.177.0 login
   npx wrangler@4.177.0 deploy
   npx wrangler@4.177.0 secret put GITHUB_KEY
   ```
   The last command asks for the key. Paste it there, and nowhere else.
3. **Check it.** Cloudflare can take 15 minutes to start a new schedule. After the next :05, a run marked
   `workflow_dispatch` should appear in the repository's Actions tab.

## What the key can do
It can start, cancel and switch off workflows in this one repository, and delete their logs. GitHub has no narrower
option. It can't change code or reach other repositories. If it leaks, delete it on GitHub's token page.

## When it stops working
The public page warns when the last check is two hours old. The usual cause is an expired key: the Worker's logs then
say `GitHub answered 401`. Make a new key and run the last command again.

To remove the timer: `npx wrangler@4.177.0 delete`.
