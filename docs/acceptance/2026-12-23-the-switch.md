# The switch to the new web, 2026-12-23

Tickets #169 and #170 (`docs/plans/lab-web.md`, 5.2 and 5.3). The owner ended the side-by-side days early and asked for the switch the same day. Times are Brisbane's.

## Before

```
17:27  zone-settings.sh --apply:  set the cache rules; every edge setting of omarchy-mac.org is as the spec has it
17:27  /, /matrix, /reports, /terms, /data, each asked twice:  DYNAMIC
17:29  #270 merged as 03454ad2; v0.2.100 runs on the mini, and no version is held
```

## The switch

```
17:48     v0.2.101 published
17:53:58  the Lab and Docs addresses answer 502, then 1033 while the tunnel restarts
17:54:04  both answer from the web: about 6 seconds in all
```

## After (v0.2.101)

```
edge-facts origin:  tunnel_origin=socket tunnel_socket=ok web_socket=ok labd_routes=2 web_next_routes=0 web_routes=2 beyond_loopback=0
check services:     every service is up
signed out:         /, /sign-in, /status, /results and its pages, /performance, /lend, /terms and the Docs home answer 200, none kept at the edge
old links:          /next/fleet?x=1 goes to /fleet?x=1; /matrix goes to the web's page
labd's own:         /healthz ok; /install, /install/lab and the matrix export 200; /api/devices without a token 401
a made-up labd session cookie:  /api/me says signed_in false
report deletion:    a link without its secret 404; a post from another site 403
lab:                version, status and builder list work with the token from before; lab_status answers over MCP
the Macs:           the states of the 22 Macs are as before, but for one job that ended
signed in (Admin):  Fleet says Live; Fleet, a Mac, Jobs, a job, Results, Performance, Builds, Releases, People, Status and the account page answer 200
```

## What went wrong

The web's callback address was not in the GitHub OAuth app, so GitHub refused every sign-in from 17:54 until the owner added it; the first sign-in went through at 18:20. The check made before the switch showed only that the web sends the right address, which says nothing of whether GitHub takes it. Lab tokens, the Macs and running jobs were not affected.

## Not shown on the live lab

- Deleting a report through its real link: no throwaway report was published for it. The release's smoke test uploads and deletes one against a labd on its own.
- The Alias is not provisioned. Its 421 and 308 are under test.
- The way back was rehearsed on the made-up machine only (`TestDeploySwitchAndRollback`).
