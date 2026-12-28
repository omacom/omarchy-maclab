# Fleet globe

**Omarchy Mac Lab.** The Lab address opens the 2D map at `/fleet?view=map` for signed-in members with Fleet access. Home still has the install instructions. Open `/fleet` for the table or `/fleet?view=globe` for 3D. Select a portrait to see hosted and leased Macs.

[Interactive design](../design/fleet-globe/index.html) · [Phone view](../design/fleet-globe/phone.png) · [Design system](../design/DESIGN.md)

![Fleet globe focused on a fictional host in Brisbane, with the next tour stop in Tokyo](../design/fleet-globe/desktop.png)

The design study uses 16 fictional Macs, ten city locations and one Mac with no shared location. It starts on Globe, with a condensed header and sample table. The implementation in [Fleet](../../web/app/%28lab%29/fleet/page.tsx) reads the team’s filtered Macs from labd. The sample data stays in the design study.

### Implementation notes

- Each enrollment starts unplaced. In either map, select **Unplaced**, then **Lab-owned**, and use **Set location** on the Mac. Pick an existing location or search for a city or US state. Confirm **I host this Mac** only for your own machines. **Save sharing** updates both maps. Use **Edit sharing** to move or remove a pin. A Volunteer manages each enrollment from **My Macs**.
- The team map reads active sharing choices from labd on each refresh. A Lease, a report handle or a public profile never supplies a new pin. A new enrollment needs a new choice, even when it reuses a name. Nightly and pre-Deploy copies omit shares. Before starting labd on any manual restore, including a Litestream replica, follow the [restore procedure](../spec/spec.md). Source `scripts/mini/lib.sh` and run `clear_snapshot_pins` as the lab account on the offline database. Stop if this fails. After recovery, check **Unplaced** with the hosts.
- **My pin** adds your location even if you host no Macs. The green ring shows hosted Macs. Select a person to read model and chip labels on their ring. These come from the board catalogue. Hover over an icon for the Mac’s name. Active Leases appear on the outer cyan ring with a pulsing border. A Mac that you host and lease appears once on the outer ring. Reduced motion keeps the indicator steady.
- A cyan arc connects the holder to the host when both locations are known and different. World tour replaces the Lease arcs with its itinerary until you stop it.
- The web retrieves GitHub thumbnails server-side by account ID and caches them for one minute. The browser gets an inline picture only when the current team response permits it. A missing picture falls back to initials. There are no uploads.
- The [spec](../spec/spec.md) describes the implemented rules. The design targets and rollout checklist below are the original proposal. The team can open the view directly in this build. No production rollout or data backfill is part of this change.

## The first minute

1. **Meet the people.** The globe opens still, framed around a group of shared cities. In the example, Australia and Japan fit in one view. A portrait rises from Brisbane on a fine line, and a small 2 tells you two Macs are there. Both machines and their states are visible immediately.
2. **Take the world tour.** Press play to fly to Tokyo. The next leg lights up in chartreuse and a point travels along it. The photo, city, local clock and Macs change together at each stop, about five seconds apart. Dotted arcs trace the rest of the itinerary. They have no network or job meaning. Pause, step either way or drag to take over. Expand the globe for a wall display.
3. **Find a particular Mac.** Search the directory for a Mac, chip, host or city. Typing narrows the directory. Choosing a result turns the globe the short way, even across the date line. Choosing **Needs hands** in Fleet filters both views. Opening a Mac and returning should keep that filter and selection.
4. **Keep every Mac reachable.** An unplaced count opens Macs without a city. A Lab-owned Mac uses the lab computer symbol. A missing picture uses initials. A missing Volunteer name on a lent Mac says “Volunteer unknown”. A temporary Lease never moves a pin or changes its portrait.

## How it should look and feel

- Keep the lab’s Geist typography, graphite surfaces, fine rules, machine illustrations and labelled state colours. Use the existing chartreuse for the selected portrait, next route and primary action. Give the planet one cool rim, warm city lights and a faint graticule. The night imagery is a fixed backdrop. Local clocks come from the cities’ time zones.
- Fit the globe to the available space, with the selected host and searchable directory on the right. Keep search and camera controls stationary during flights. On phones put the globe first, then the selected host, then the directory. Keep buttons easy to tap and leave the page scrollable outside the globe.
- Anchor each pin to its city's centre. A host with Macs in two cities gets two stops. Two hosts in one city share a pin with overlapping portraits and a total. Selecting it opens the hosts at that city. For nearby cities that overlap on screen, keep the selected pin, then collapse nearby ones into a count that zooms or opens a list. Never move a city to make room for a label.
- Hide back-facing pins, clip routes behind the sphere and keep labels clear of the header and controls. Always offer the same places through the keyboard-accessible directory. Announce the selected host, city and Mac count once. Keep the clock out of live announcements.
- No automatic spin. With reduced motion, change the view immediately and suppress the travelling light. Stop the tour when the tab is hidden, the user takes control or a filter removes the selection. If fewer than two mapped stops remain, hide the itinerary and disable play.

## Where the information comes from

Use the existing Fleet access rules in [the spec, sections 3, 5 and 14](../spec/spec.md), [ADR 0001](../adr/0001-scope-what-each-caller-sees.md) and [ADR 0007](../adr/0007-the-lab-web-in-nextjs.md). The [API contract](../../api/openapi.yaml) makes `GET /api/macs` available to M team members, Maintainers and Admins. [Fleet’s loader](../../web/app/%28lab%29/fleet/data.ts) can also return a Volunteer’s own cards. Offer Globe only for the team response. Keep My Macs and the public pages as they are.

| What the screen needs | Source and rule |
| --- | --- |
| Host | [`macRow`](../../internal/server/page_macs.go) already sets `kind` and `volunteer` from enrollment. `holder` is the Lease holder. The public [Mac handle](../adr/0006-every-mac-has-a-public-handle.md) identifies the account associated with reports. Neither establishes who hosts a Mac. |
| Computer | Reuse the Fleet row’s name, chip, configuration, machine picture and state. `picture` is an illustration of hardware. Use [FleetState](../../web/components/fleet/state.tsx) and [MacPicture](../../web/components/fleet/picture.tsx). |
| Location | New, optional per enrollment. Choose a nearby city from a small local catalogue with city ID, display name, country, time zone and city-centre coordinates. Only the ID is stored against the enrollment. No IP lookup, browser location, street address or coordinates supplied by a person. |
| Portrait | New, optional and separate from location. Use a picture the Volunteer picks for Fleet. Show initials by default. The illustrative portraits in this study belong only to the sample data. |

### Sharing controls

On **My Macs**, let a Volunteer preview how a specific Mac will appear to the M team, choose a city and separately turn on a portrait. Use plain copy such as “The M team will see this city beside your handle and this Mac. You can remove it at any time.” Show **Remove from globe** next to the setting. A Maintainer can set a city for a Lab-owned Mac. Nobody can choose a city on another Volunteer’s behalf.

Keep new data in labd, out of sign-in, reports, exports, public handles, logs and event bodies. Validate the enrollment at save time so a reused name cannot inherit a location. Serve only a small, re-encoded, metadata-free thumbnail through the signed-in web. Use initials when absent or unavailable. No external profile or map requests from the browser.

Remove the association on withdrawal, Leave, retirement, Block or forgetting. Drop unreferenced thumbnails. A fresh enrollment starts unplaced. Invalidate the visible selection and image on the next refresh. Account for the existing backup lifetime and ensure a restore does not silently re-enable sharing. Confirm these additions in the spec before collecting anything. A change to the lab’s terms would put jobs and Leases on hold for Volunteers pending acceptance, so review that decision separately.

## Delivery sequence

| Step | Changes | Check before moving on |
| --- | --- | --- |
| 1. Prove the view | Add `view=globe` to [Fleet query parsing](../../web/lib/fleet/list.ts) and a Table / Globe control in [Fleet](../../web/app/%28lab%29/fleet/page.tsx). Build against fictional fixtures first. Use the same filtered Macs for both views. Keep `show=mine` on the existing cards. | Direct links, Back, state and Lease filters work. Table still loads without downloading the globe, portraits or texture. |
| 2. Add sharing | In labd, store an optional city ID per active enrollment. Link an optional portrait to the Volunteer with an explicit choice for each enrollment. Add the owner controls in [My Macs](../../web/components/my-macs/mac-card.tsx) and a Lab-owned city control on the Mac page. Add read, save and clear operations to [OpenAPI](../../api/openapi.yaml) and regenerate the web contract. | Test each role, a revoked share, a retired and re-enrolled name, and a stale save. Nonparticipation changes no Lease, job, Availability window or report. |
| 3. Connect the data | Extend the team-only `GET /api/macs` response for a globe request. Attach an optional city ID and a scoped thumbnail reference to each eligible row. Resolve each ID once against the same versioned city catalogue used in the picker. Return no addresses, account IDs or device keys. Recheck access on image reads. | A direct request by an External volunteer returns no fleet locations, thumbnails or aggregate counts. A missing or obsolete city ID puts the Mac under **Unplaced**. The same person’s new handle follows the enrollment. |
| 4. Render and connect | Load the WebGL renderer only when Globe opens. Reuse [Fleet data](../../web/app/%28lab%29/fleet/data.ts), machine states, the **Needs hands** notice and [LiveRefresh](../../web/components/live-refresh.tsx). Project HTML buttons over a textured sphere. Keep the selected Mac and camera in client state. Link names to the existing Mac pages. | A job or Lease update changes the machine row without moving its location or restarting the tour. Losing access removes the record and its selection. Losing WebGL leaves the table usable. |
| 5. Try it with the team | Ship behind a switch that starts off. Try the Lab-owned Macs first, then invite a small group of Volunteers to opt in. Enable the view for the team after the checks below. | Turning off the switch restores the existing Fleet screen. Keep removal controls available to anyone already sharing. |

### Release checks

- Test the projection separately at both sides of the date line, near the poles and on the hidden hemisphere. A pin and its anchor must stay together through rotation, zoom and resize.
- Exercise zero cities, one city, two hosts in a city, one host in multiple cities, missing pictures, long handles and a dense cluster. Every filtered Mac counts exactly once. Show an explanation and the directory when no locations are shared.
- Extend [Fleet page tests](../../web/test/pages/fleet.test.tsx) and [labd integration tests](../../web/test/pages/fleet-labd.test.tsx) across all six viewer types. Check the actual response bodies for data leakage. Test removal while the page is open and after a refresh.
- Check keyboard and touch operation, readable state labels, reduced motion, browser zoom, context loss and a slow texture load. Try Chrome and Safari and an Omarchy browser. Target smooth dragging at 60 fps on a representative Mac, with no continuing animation loop while idle. Measure with 100 Macs before widening rollout.
- Keep the [existing content security policy](../../web/lib/csp.ts). Serve all imagery and fonts locally. Run the contract checks, web tests, production build and `scripts/ci-local` before a pull request.

## Review the study

Run `python3 docs/design/fleet-globe/preview.py` from the repository root and open `dist/fleet-globe.html`. The bundle includes every asset and works offline. To view the unbundled source, serve the repository locally over HTTP and open `/docs/design/fleet-globe/`. Loading the source file directly can block the WebGL texture.

Try **World tour**, **Pause tour**, the arrow buttons and the expanded view. Search for `m3-max` to fly to São Paulo. Select **1 unplaced** to see the initials fallback. Filter by **Needs hands** to see the Lab-owned example. In the sample table, selecting a mapped Mac returns to its pin.

The study demonstrates camera motion, portrait pins, the tour, filters, search and the table fallback. Shared-city grouping, real enrollment settings, live updates, authorisation and links to real Mac pages are implementation work. The study’s fixed examples are local to this directory. Production code should render typed data through React.

The Earth texture is the [2016 Black Marble colour map](https://science.nasa.gov/earth/earth-observatory/earth-at-night/maps/) from NASA Earth Observatory, with local shading and a drawn atmosphere. Portraits are original illustrations of fictional people. Fonts and Mac artwork come from this repository’s web app.
