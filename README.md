# PG Rent Manager (flat zip: upload all files to the repo root)
1. SQL Editor > paste the WHOLE schema.sql > Run. It is re-runnable and uses pg_ prefixed names, so it won't clash with your other site. Must finish with no red error.
2. Auth > Providers: Email on. (Turn off "Confirm email" while testing.) Add your Vercel URL under Auth > URL Configuration.
3. config.js is already filled with your project URL and publishable key.
4. Push to GitHub, import in Vercel (Framework: Other, no build command).
## Must-pass tests
- Check in 2 tenants to the same bed (second tab/user) -> second must fail.
- Sign up a second owner -> must see zero of owner 1's data.
- Generate dues twice for a month -> second run creates 0.
- Pay more than pending -> rejected. Pay partially -> status Partial/Overdue, pending correct.
- Check out with unpaid rent -> refund = deposit - dues - deductions, bed becomes Vacant.
## Known limits (v1)
No pro-rated first/last month rent; dues are not auto-created (owner clicks generate); no edit/void for wrong payments (needs a reversal entry); no email reminders.
