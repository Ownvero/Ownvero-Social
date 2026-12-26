# Staging on Render: deployment and rollback checklist

For the branch `claude/kind-mccarthy-m4ki0e`, based on `main` at `1117ae3`. **Nothing here has been carried out.** Creating the Blueprint starts paid resources and needs a clear yes from the owner first.

Staging is made from [`render.staging.yaml`](../render.staging.yaml). It has its own names, database, disk and generated keys. Real platforms are switched off, and only invited people get in.

## 1. Before creating anything

- [ ] The owner approved the cost. Render listed about 7 USD a month for the service, 6 USD for the database, 0.25 USD per GB of disk and 0.30 USD per GB of database storage when this was written. Check [the current prices](https://render.com/pricing).
- [ ] The exact commit to deploy is written down: `__________`
- [ ] Types, unit, integration and browser tests pass on that commit ([BUILD-STATUS.md](../BUILD-STATUS.md)).
- [ ] If a production Blueprint already exists, its **Auto Sync** is off, so that no push can change production.
- [ ] No production value is at hand to paste: no `MASTER_KEY`, database address, platform key, Resend key or backup.

## 2. Create

- [ ] Render Dashboard, **New**, **Blueprint**, repository `Ownvero/Ownvero-Social`.
- [ ] Branch: `claude/kind-mccarthy-m4ki0e`. Blueprint path: `render.staging.yaml`. **The default path is production's file.**
- [ ] The preview lists exactly one service, `ownvero-social-staging`, and one database, `ownvero-social-staging-db`, both new and both in Frankfurt. If it shows `ownvero-social` or says that it updates something, stop.
- [ ] Render asks for no secrets. If it does, stop: this is the wrong file.
- [ ] After creation, switch the staging Blueprint's **Auto Sync** off.

## 3. First admin

- [ ] `https://<staging address>/api/v1/health/ready` answers 200.
- [ ] Open `/login`. It says "Set up this server".
- [ ] In Render, under **Environment**, reveal `SETUP_CODE`. Type it on that page with a new password that is used nowhere else. Do not send the code to anyone.
- [ ] Sign out, open `/login` again: it now says accounts are by invitation.
- [ ] Delete `SETUP_CODE` from the environment, or keep it: it does nothing once an account exists.
- [ ] Save staging's `MASTER_KEY` in a password manager, labelled as staging.

## 4. Check

- [ ] Every page shows the "Staging" banner.
- [ ] In a private window: no way to create an account.
- [ ] Invite a second person by link. They can sign in, and cannot create a workspace.
- [ ] **Channels** offers only practice channels. No platform can be connected.
- [ ] Upload a photo and a video of about 500 MB. **Media** shows the storage used.
- [ ] Copy the address of the photo into a private window: "File not found".
- [ ] Create an API key and upload a file with it. Its `public_url` opens in a private window, and an hour later it no longer does.
- [ ] Schedule a practice post five minutes ahead. It is published once.
- [ ] `/api/v1/health/worker` answers 200. Point an alert at it.
- [ ] Press **Manual Deploy** once. Sign-in, posts and media are still there.
- [ ] Take a backup with `scripts/backup.sh` and restore it into an empty local installation. The media disk is only visible in the service's **Shell**, so run it there. If `pg_dump --version` finds no version 16 in that shell, use the database page's own export and copy the media folder separately. This step was not tried on Render.

## 5. Not part of this approval

Each of these needs its own yes: setting `LIVE_PLATFORMS=on`, adding developer apps and test accounts ([TEST-ACCOUNT-CHECKLIST.md](TEST-ACCOUNT-CHECKLIST.md)), adding Resend, copying any real data, and anything in production.

## Rollback

Decide before deploying who may do this. Roll back if sign-in, uploads or practice posts fail, if one team sees something of another, or if `/api/v1/health/ready` stays at 503 for ten minutes. A version that never becomes ready does not replace the running one.

**To an earlier staging version**

- [ ] Take a backup, or write down the time. Render can restore a paid database to an earlier moment, but not to one in the last ten minutes ([Render's guide](https://render.com/docs/postgresql-backups)).
- [ ] Render, **Events**, the earlier deploy, **Rollback**. This also switches automatic deploys off. It does not bring back the disk, the database or the environment ([Render's guide](https://render.com/docs/rollbacks)).
- [ ] `/api/v1/health/ready` answers 200, and an old draft and an old photo open.
- [ ] Leave the database alone. Migration 006 only adds things.

**To `1117ae3` or older.** This works on the same database and files, and was rehearsed. But that version:

- makes every media address public again,
- has no storage limit, and ignores `SIGNUP_MODE` and `LIVE_PLATFORMS`: **anyone can sign up and platforms can be connected.** Suspend the service instead unless you need it running,
- shows broken pictures with S3 storage unless the bucket is public again,
- cannot read saved logins if `MASTER_KEY` was changed. Put the old key back only if `npm run rotate-key` has not run.

**Everything**

- [ ] Suspend `ownvero-social-staging`. This stops the site and the posting at once.
- [ ] To remove it for good, disconnect the staging Blueprint, then delete `ownvero-social-staging` and `ownvero-social-staging-db`. Read the name twice. The data is gone, and by design none of it is real.

## The held-back production file

`render.staging.yaml` proves the start command, readiness check and clean stop that the held-back `render.yaml` (commit `117e398`) also uses. `render.yaml` on this branch is still the one on `main`. **Do not release the held-back file as it is:**

1. **The database would be in the wrong region.** The service is in Frankfurt, but the database names no region, and Render then uses Oregon. The internal address only works within one region, so a new installation could not reach its database. The region cannot be changed later ([Render's reference](https://render.com/docs/blueprint-spec)). This is also true of the file on `main`. If production exists, look up where its database is before changing anything; the file must state that region.
2. **The database accepts connections from any address**, protected by its password only. Add `ipAllowList: []`.
3. **A push can deploy.** Set `autoDeployTrigger: "off"`, or accept that every push to `main` goes live.
4. **It has no `SETUP_CODE`.** With this branch's code, a production without accounts could not get its first one. A production with accounts is not affected.
5. **It sets no `SIGNUP_MODE` or `WORKSPACE_STORAGE_QUOTA_MB`**, so anyone could sign up and fill the 5 GB disk. Decide both first.
